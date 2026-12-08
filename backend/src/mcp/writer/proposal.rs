use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use yrs::{
    Any, Assoc, GetString, IndexedSequence, Map, MapRef, Number, OffsetKind, Out, ReadTxn, Transact,
};

use crate::sync::SyncService;

use super::super::ARTICLE_INDEX_ID;
use super::{McpWriteError, map_mutation_error, now_millis, request_key, validate_request_id};

#[derive(Debug, Deserialize, JsonSchema)]
pub struct ProposeEditsParams {
    #[schemars(description = "Article ID.")]
    id: String,
    #[schemars(
        description = "One or more text replacements to propose without changing the article body."
    )]
    edits: Vec<ProposedEdit>,
    #[schemars(description = "Stable request ID used to make retries idempotent.")]
    request_id: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
struct ProposedEdit {
    #[schemars(
        description = "Exact non-empty text to replace. It must occur exactly once in the current body."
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
    if params.edits.is_empty()
        || params
            .edits
            .iter()
            .any(|edit| edit.original.trim().is_empty() || edit.note.trim().is_empty())
    {
        return Err(McpWriteError::InvalidInput(
            "edits must contain at least one non-empty original text and reason",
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
            let index = documents
                .iter()
                .find(|(id, _)| id == ARTICLE_INDEX_ID)
                .map(|(_, doc)| doc)
                .ok_or(McpWriteError::NotFound)?;
            let article_doc = documents
                .iter()
                .find(|(id, _)| id == &article_id)
                .map(|(_, doc)| doc)
                .ok_or(McpWriteError::NotFound)?;

            let article_entry = {
                let transaction = index.transact();
                let articles = transaction
                    .get_map("articles")
                    .ok_or(McpWriteError::NotFound)?;
                articles
                    .get(&transaction, &article_id)
                    .and_then(|entry| MapRef::try_from(entry).ok())
                    .filter(|entry| entry.get(&transaction, "trashedAt").is_none())
                    .ok_or(McpWriteError::NotFound)?
            };

            let request_records = article_doc.get_or_insert_map("mcpProposalRequests");
            let existing = {
                let transaction = article_doc.transact();
                request_records.get(&transaction, request_key.as_str())
            };
            match existing {
                Some(Out::Any(Any::Array(ids))) => {
                    return ids
                        .iter()
                        .map(|id| match id {
                            Any::String(id) => Ok(id.to_string()),
                            _ => Err(McpWriteError::InvalidRequestRecord),
                        })
                        .collect::<Result<Vec<_>, _>>();
                }
                Some(_) => return Err(McpWriteError::InvalidRequestRecord),
                None => {}
            }

            let body = article_doc.get_or_insert_text("body");
            let body_text = body.get_string(&article_doc.transact());
            let mut resolved = Vec::with_capacity(params.edits.len());
            let mut missing = Vec::new();
            let mut ambiguous = Vec::new();
            for (index, edit) in params.edits.iter().enumerate() {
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
                let from = body
                    .sticky_index(&article_doc.transact(), start, Assoc::After)
                    .ok_or(McpWriteError::InvalidInput(
                        "edit range is outside the article body",
                    ))?;
                let to = body
                    .sticky_index(&article_doc.transact(), end, Assoc::Before)
                    .ok_or(McpWriteError::InvalidInput(
                        "edit range is outside the article body",
                    ))?;
                let from: Any = serde_json::from_value(serde_json::to_value(from).map_err(|_| {
                    McpWriteError::InvalidInput("failed to encode proposal range")
                })?)
                .map_err(|_| McpWriteError::InvalidInput("failed to encode proposal range"))?;
                let to: Any = serde_json::from_value(serde_json::to_value(to).map_err(|_| {
                    McpWriteError::InvalidInput("failed to encode proposal range")
                })?)
                .map_err(|_| McpWriteError::InvalidInput("failed to encode proposal range"))?;
                let proposal = proposals.insert(
                    &mut article_doc.transact_mut(),
                    proposal_ids[index].as_str(),
                    yrs::MapPrelim::default(),
                );
                proposal.insert(&mut article_doc.transact_mut(), "from", from);
                proposal.insert(&mut article_doc.transact_mut(), "to", to);
                proposal.insert(
                    &mut article_doc.transact_mut(),
                    "original",
                    edit.original.as_str(),
                );
                proposal.insert(
                    &mut article_doc.transact_mut(),
                    "replacement",
                    edit.replacement.as_str(),
                );
                proposal.insert(&mut article_doc.transact_mut(), "note", edit.note.as_str());
                proposal.insert(&mut article_doc.transact_mut(), "status", "pending");
                proposal.insert(&mut article_doc.transact_mut(), "createdAt", now_iso8601());
            }
            request_records.insert(
                &mut article_doc.transact_mut(),
                request_key.as_str(),
                Any::Array(proposal_ids.iter().cloned().map(Any::from).collect()),
            );

            let previous_updated_at = match article_entry.get(&index.transact(), "updatedAt") {
                Some(Out::Any(Any::Number(Number::Int(value)))) => Some(value),
                Some(Out::Any(Any::Number(Number::Float(value)))) if value.is_finite() => {
                    Some(value as i64)
                }
                _ => None,
            };
            let now = now_millis();
            let updated_at =
                previous_updated_at.map_or(now, |previous| now.max(previous.saturating_add(1)));
            article_entry.insert(&mut index.transact_mut(), "updatedAt", updated_at as f64);
            Ok(proposal_ids)
        },
    )
    .await
    .map(|ids| ProposeEditsOutput { ids })
    .map_err(map_mutation_error)
    .map_err(|error| {
        if !matches!(
            error,
            McpWriteError::InvalidInput(_)
                | McpWriteError::NotFound
                | McpWriteError::OriginalTextNotFound { .. }
                | McpWriteError::OriginalTextAmbiguous { .. }
        ) {
            tracing::error!(tool = "propose_edits", article_id = %log_article_id, %error, "MCP article write failed");
        }
        error
    })
}

fn find_occurrences(body: &str, needle: &str) -> Vec<usize> {
    let mut matches = Vec::new();
    let mut search_from = 0;
    while search_from < body.len() {
        let Some(relative_offset) = body[search_from..].find(needle) else {
            break;
        };
        let offset = search_from + relative_offset;
        matches.push(offset);
        search_from = offset + body[offset..].chars().next().map_or(1, char::len_utf8);
    }
    matches
}

fn format_edit_indexes(indexes: &[usize]) -> String {
    indexes
        .iter()
        .map(usize::to_string)
        .collect::<Vec<_>>()
        .join(", ")
}

fn now_iso8601() -> String {
    let millis = now_millis();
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
