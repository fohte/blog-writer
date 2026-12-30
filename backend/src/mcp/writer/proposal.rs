use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use yrs::{
    Any, Assoc, GetString, IndexedSequence, Map, MapRef, OffsetKind, Out, ReadTxn, Transact,
};

use crate::{export::valid_slug, sync::SyncService};

use super::super::{ARTICLE_INDEX_ID, DEFAULT_ARTICLE_TITLE};
use super::{
    McpWriteError, existing_request_ids, find_document, find_occurrences, log_write_error,
    map_mutation_error, now_millis, request_key, require_live_article, update_article_timestamp,
    validate_request_id,
};

#[derive(Debug, Deserialize, JsonSchema)]
pub struct ProposeEditsParams {
    #[schemars(description = "Article ID.")]
    id: String,
    #[schemars(
        description = "One or more text replacements to propose without changing the article body. A single edit may use an empty original to propose an insertion when the article body is empty."
    )]
    edits: Vec<ProposedEdit>,
    #[schemars(description = "Stable request ID used to make retries idempotent.")]
    request_id: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
struct ProposedEdit {
    #[schemars(
        description = "Exact text to replace. It must occur exactly once in the current body. Use an empty string only for a single insertion into an empty article body."
    )]
    original: String,
    #[schemars(
        description = "Replacement text. Use an empty string to propose deleting the original text."
    )]
    replacement: String,
    #[schemars(description = "Reason for the proposed edit.")]
    note: String,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct ProposeEditsOutput {
    pub ids: Vec<String>,
}

pub async fn propose_edits(
    sync: &SyncService,
    params: ProposeEditsParams,
) -> Result<ProposeEditsOutput, McpWriteError> {
    if params.id.trim().is_empty() {
        return Err(McpWriteError::InvalidInput("article id must not be empty"));
    }
    validate_request_id(&params.request_id)?;
    if params.edits.is_empty() || params.edits.iter().any(|edit| edit.note.trim().is_empty()) {
        return Err(McpWriteError::InvalidInput(
            "edits must contain at least one edit and every edit must include a non-empty reason",
        ));
    }

    let request_key = request_key("propose-edits", &params.request_id);
    let article_id = params.id;
    let log_article_id = article_id.clone();

    sync.mutate_documents(
        vec![
            (ARTICLE_INDEX_ID.to_owned(), OffsetKind::Bytes),
            (article_id.clone(), OffsetKind::Utf16),
        ],
        move |documents| {
            let index = find_document(documents, ARTICLE_INDEX_ID)?;
            let article_doc = find_document(documents, &article_id)?;
            let article_entry = require_live_article(index, &article_id)?;

            let request_records = article_doc.get_or_insert_map("mcpProposalRequests");
            let existing = {
                let transaction = article_doc.transact();
                existing_request_ids(&request_records, &transaction, &request_key)?
            };
            if let Some(ids) = existing {
                return Ok(ids);
            }

            let body = article_doc.get_or_insert_text("body");
            let body_text = body.get_string(&article_doc.transact());
            if params
                .edits
                .iter()
                .any(|edit| edit.original.trim().is_empty())
                && (params.edits.len() != 1
                    || !params.edits[0].original.is_empty()
                    || !body_text.is_empty())
            {
                return Err(McpWriteError::InvalidInput(
                    "an empty original is only allowed for one edit on an empty article body",
                ));
            }

            let mut resolved = Vec::with_capacity(params.edits.len());
            let mut missing = Vec::new();
            let mut ambiguous = Vec::new();
            for (index, edit) in params.edits.iter().enumerate() {
                if edit.original.is_empty() {
                    resolved.push((index, 0, 0));
                    continue;
                }
                let matches = find_occurrences(&body_text, &edit.original);
                match matches.as_slice() {
                    [] => missing.push(index + 1),
                    [byte_offset] => {
                        // Yjs offsets count UTF-16 code units; Rust string matches return byte offsets.
                        let start = body_text[..*byte_offset].encode_utf16().count();
                        let end = start + edit.original.encode_utf16().count();
                        resolved.push((index, start, end));
                    }
                    _ => ambiguous.push(index + 1),
                }
            }
            if !missing.is_empty() {
                return Err(McpWriteError::OriginalTextNotFound {
                    indexes: format_edit_indexes(&missing),
                });
            }
            if !ambiguous.is_empty() {
                return Err(McpWriteError::OriginalTextAmbiguous {
                    indexes: format_edit_indexes(&ambiguous),
                });
            }
            resolved.sort_by_key(|(_, start, end)| (*start, *end));
            if resolved.windows(2).any(|pair| pair[0].2 > pair[1].1) {
                return Err(McpWriteError::InvalidInput(
                    "edit original texts must not overlap",
                ));
            }

            let proposal_ids = params
                .edits
                .iter()
                .enumerate()
                .map(|(index, _)| format!("mcp-proposal-{request_key}-{index}"))
                .collect::<Vec<_>>();
            let proposals = article_doc.get_or_insert_map("proposals");
            for (index, start, end) in resolved {
                let edit = &params.edits[index];
                let start = u32::try_from(start)
                    .map_err(|_| McpWriteError::InvalidInput("edit range is too large"))?;
                let end = u32::try_from(end)
                    .map_err(|_| McpWriteError::InvalidInput("edit range is too large"))?;
                let from_association = if edit.original.is_empty() {
                    Assoc::Before
                } else {
                    Assoc::After
                };
                let from = body
                    .sticky_index(&article_doc.transact(), start, from_association)
                    .ok_or(McpWriteError::InvalidInput(
                        "edit range is outside the article body",
                    ))?;
                let to = body
                    .sticky_index(&article_doc.transact(), end, Assoc::Before)
                    .ok_or(McpWriteError::InvalidInput(
                        "edit range is outside the article body",
                    ))?;
                let from = encode_sticky_index(from)?;
                let to = encode_sticky_index(to)?;
                let proposal = insert_proposal(
                    article_doc,
                    &proposals,
                    &proposal_ids[index],
                    &edit.original,
                    &edit.replacement,
                    &edit.note,
                );
                proposal.insert(&mut article_doc.transact_mut(), "from", from);
                proposal.insert(&mut article_doc.transact_mut(), "to", to);
            }
            request_records.insert(
                &mut article_doc.transact_mut(),
                request_key.as_str(),
                Any::Array(proposal_ids.iter().cloned().map(Any::from).collect()),
            );

            update_article_timestamp(index, &article_entry);
            Ok(proposal_ids)
        },
    )
    .await
    .map(|ids| ProposeEditsOutput { ids })
    .map_err(map_mutation_error)
    .map_err(|error| log_write_error("propose_edits", &log_article_id, error))
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct ProposeArticleMetadataParams {
    #[schemars(description = "Article ID.")]
    id: String,
    #[schemars(
        description = "Proposed title, as a single line. Optional when proposing only a slug."
    )]
    title: Option<String>,
    #[schemars(
        description = "Proposed slug using ASCII letters, digits, dots, underscores, or hyphens, starting with a letter or digit. Do not include a publication date. Optional when proposing only a title."
    )]
    slug: Option<String>,
    #[schemars(description = "Reason for the proposed title and/or slug.")]
    note: String,
    #[schemars(description = "Stable request ID used to make retries idempotent.")]
    request_id: String,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct ProposeArticleMetadataOutput {
    pub id: String,
}

pub async fn propose_article_metadata(
    sync: &SyncService,
    params: ProposeArticleMetadataParams,
) -> Result<ProposeArticleMetadataOutput, McpWriteError> {
    if params.id.trim().is_empty() {
        return Err(McpWriteError::InvalidInput("article id must not be empty"));
    }
    validate_request_id(&params.request_id)?;
    if params.title.is_none() && params.slug.is_none() {
        return Err(McpWriteError::InvalidInput(
            "title or slug must be provided",
        ));
    }
    if params
        .title
        .as_ref()
        .is_some_and(|title| title.trim().is_empty() || title.contains(['\n', '\r']))
    {
        return Err(McpWriteError::InvalidInput(
            "title must be a non-empty single line",
        ));
    }
    if params.slug.as_ref().is_some_and(|slug| !valid_slug(slug)) {
        return Err(McpWriteError::InvalidInput(
            "slug must start with a letter or digit and contain only ASCII letters, digits, dots, underscores, or hyphens",
        ));
    }
    if params.note.trim().is_empty() {
        return Err(McpWriteError::InvalidInput("note must not be empty"));
    }

    let request_key = request_key("propose-article-metadata", &params.request_id);
    let article_id = params.id;
    let log_article_id = article_id.clone();

    sync.mutate_documents(
        vec![
            (ARTICLE_INDEX_ID.to_owned(), OffsetKind::Bytes),
            (article_id.clone(), OffsetKind::Utf16),
        ],
        move |documents| {
            let index = find_document(documents, ARTICLE_INDEX_ID)?;
            let article_doc = find_document(documents, &article_id)?;
            let article_entry = require_live_article(index, &article_id)?;

            let existing = {
                let transaction = article_doc.transact();
                match transaction.get_map("mcpProposalRequests") {
                    Some(request_records) => {
                        existing_request_ids(&request_records, &transaction, &request_key)?
                    }
                    None => None,
                }
            };
            // Must precede current-value checks so retries remain idempotent after acceptance.
            if let Some(ids) = existing {
                return ids
                    .into_iter()
                    .next()
                    .ok_or(McpWriteError::InvalidRequestRecord);
            }

            // Same fallback as the reader and the editor, so a missing title is not seen as rewritten.
            let current_title = match article_entry.get(&index.transact(), "title") {
                Some(Out::Any(Any::String(title))) => title.to_string(),
                _ => DEFAULT_ARTICLE_TITLE.to_owned(),
            };
            if params.title.as_deref() == Some(current_title.as_str()) {
                return Err(McpWriteError::InvalidInput(
                    "title must differ from the current title",
                ));
            }
            let current_slug = match article_entry.get(&index.transact(), "exportSlug") {
                Some(Out::Any(Any::String(slug))) => slug.to_string(),
                _ => String::new(),
            };
            if params.slug.as_deref() == Some(current_slug.as_str()) {
                return Err(McpWriteError::InvalidInput(
                    "slug must differ from the current slug",
                ));
            }

            let proposal_id = format!("mcp-metadata-proposal-{request_key}");
            if let Some(title) = params.title.as_deref() {
                let proposals = article_doc.get_or_insert_map("titleProposals");
                insert_proposal(
                    article_doc,
                    &proposals,
                    &proposal_id,
                    &current_title,
                    title,
                    &params.note,
                );
            }
            if let Some(slug) = params.slug.as_deref() {
                let proposals = article_doc.get_or_insert_map("slugProposals");
                insert_proposal(
                    article_doc,
                    &proposals,
                    &proposal_id,
                    &current_slug,
                    slug,
                    &params.note,
                );
            }
            let request_records = article_doc.get_or_insert_map("mcpProposalRequests");
            request_records.insert(
                &mut article_doc.transact_mut(),
                request_key.as_str(),
                Any::Array([Any::from(proposal_id.clone())].into()),
            );

            update_article_timestamp(index, &article_entry);
            Ok(proposal_id)
        },
    )
    .await
    .map(|id| ProposeArticleMetadataOutput { id })
    .map_err(map_mutation_error)
    .map_err(|error| log_write_error("propose_article_metadata", &log_article_id, error))
}

/// Writes the fields shared by all proposal types.
fn insert_proposal(
    article_doc: &yrs::Doc,
    proposals: &MapRef,
    id: &str,
    original: &str,
    replacement: &str,
    note: &str,
) -> MapRef {
    let proposal = proposals.insert(
        &mut article_doc.transact_mut(),
        id,
        yrs::MapPrelim::default(),
    );
    proposal.insert(&mut article_doc.transact_mut(), "original", original);
    proposal.insert(&mut article_doc.transact_mut(), "replacement", replacement);
    proposal.insert(&mut article_doc.transact_mut(), "note", note);
    proposal.insert(&mut article_doc.transact_mut(), "status", "pending");
    proposal.insert(&mut article_doc.transact_mut(), "createdAt", now_iso8601());
    proposal
}

fn encode_sticky_index(index: yrs::StickyIndex) -> Result<Any, McpWriteError> {
    let value = serde_json::to_value(index).map_err(McpWriteError::ProposalRangeEncoding)?;
    serde_json::from_value(value).map_err(McpWriteError::ProposalRangeEncoding)
}

fn format_edit_indexes(indexes: &[usize]) -> String {
    indexes
        .iter()
        .map(usize::to_string)
        .collect::<Vec<_>>()
        .join(", ")
}

fn now_iso8601() -> String {
    unix_millis_to_iso8601(now_millis())
}

fn unix_millis_to_iso8601(millis: i64) -> String {
    let days = millis / 86_400_000;
    let day_millis = millis % 86_400_000;
    let shifted_days = days + 719_468;
    let era = shifted_days.div_euclid(146_097);
    let day_of_era = shifted_days - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_part = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_part + 2) / 5 + 1;
    let month = month_part + if month_part < 10 { 3 } else { -9 };
    let year = year + i64::from(month <= 2);
    let hour = day_millis / 3_600_000;
    let minute = day_millis / 60_000 % 60;
    let second = day_millis / 1_000 % 60;
    let subsecond_millis = day_millis % 1_000;
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        year, month, day, hour, minute, second, subsecond_millis,
    )
}

#[cfg(test)]
mod tests {
    use rstest::rstest;

    use super::unix_millis_to_iso8601;

    #[rstest]
    #[case::unix_epoch(0, "1970-01-01T00:00:00.000Z")]
    #[case::leap_day(1_709_210_096_789, "2024-02-29T12:34:56.789Z")]
    fn formats_unix_milliseconds_as_iso8601(#[case] millis: i64, #[case] expected: &str) {
        assert_eq!(unix_millis_to_iso8601(millis), expected);
    }
}
