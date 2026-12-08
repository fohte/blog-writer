use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use yrs::{GetString, Map, OffsetKind, Text, Transact};

use super::{
    McpWriteError, find_document, log_write_error, map_mutation_error, require_live_article,
    update_article_timestamp,
};
use crate::{
    local_file_sync::sha256_hex,
    mcp::{
        ARTICLE_INDEX_ID, DEFAULT_ARTICLE_TITLE,
        reader::{Premise, map_string, read_premise},
    },
    sync::SyncService,
};

#[derive(Debug, Deserialize, JsonSchema)]
pub(in crate::mcp) struct EditBodyParams {
    #[schemars(description = "Article ID.")]
    id: String,
    #[schemars(description = "SHA-256 revision returned by get_body.")]
    revision: String,
    #[schemars(
        description = "One or more unique exact-text replacements. Use one empty before value only to start an empty body."
    )]
    replacements: Vec<BodyReplacement>,
}

#[derive(Debug, Deserialize, JsonSchema)]
struct BodyReplacement {
    before: String,
    after: String,
}

#[derive(Debug, Serialize, JsonSchema)]
pub(in crate::mcp) struct EditBodyOutput {
    body: String,
    revision: String,
}

#[derive(Debug, Deserialize, JsonSchema, PartialEq)]
pub(super) struct FieldChange<T> {
    before: T,
    after: T,
}

#[derive(Debug, Deserialize, JsonSchema, PartialEq)]
#[serde(untagged)]
enum NullableString {
    Value(String),
    Null,
}

impl NullableString {
    fn as_deref(&self) -> Option<&str> {
        match self {
            Self::Value(value) => Some(value),
            Self::Null => None,
        }
    }
}

#[derive(Debug, Deserialize, JsonSchema)]
struct PremiseChanges {
    audience: Option<FieldChange<NullableString>>,
    purpose: Option<FieldChange<NullableString>>,
    claim: Option<FieldChange<NullableString>>,
}

impl PremiseChanges {
    fn is_empty(&self) -> bool {
        self.field_changes()
            .into_iter()
            .all(|change| change.is_none())
    }

    fn field_changes(&self) -> [Option<&FieldChange<NullableString>>; 3] {
        [
            self.audience.as_ref(),
            self.purpose.as_ref(),
            self.claim.as_ref(),
        ]
    }
}

#[derive(Debug, Deserialize, JsonSchema)]
pub(in crate::mcp) struct UpdateArticleParams {
    #[schemars(description = "Article ID.")]
    id: String,
    #[schemars(description = "Optional title change. before must match the current title.")]
    title: Option<FieldChange<String>>,
    #[schemars(description = "Optional premise field changes. Null means the field is unset.")]
    premise: Option<PremiseChanges>,
}

#[derive(Debug, Serialize, JsonSchema)]
pub(in crate::mcp) struct UpdateArticleOutput {
    id: String,
    title: String,
    premise: Premise,
}

pub(in crate::mcp) async fn edit_body(
    sync: &SyncService,
    params: EditBodyParams,
) -> Result<EditBodyOutput, McpWriteError> {
    validate_article_id(&params.id)?;
    if params.revision.len() != 64 || !params.revision.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err(McpWriteError::InvalidInput(
            "revision must be a 64-character SHA-256 hex digest",
        ));
    }
    if params.replacements.is_empty() {
        return Err(McpWriteError::InvalidInput(
            "replacements must contain at least one item",
        ));
    }

    let article_id = params.id;
    let expected_revision = params.revision;
    let replacements = params.replacements;
    let log_article_id = article_id.clone();

    sync.mutate_documents(
        vec![
            (ARTICLE_INDEX_ID.to_owned(), OffsetKind::Bytes),
            (article_id.clone(), OffsetKind::Utf16),
        ],
        move |documents| {
            let index = find_document(documents, ARTICLE_INDEX_ID)?;
            let article_doc = find_document(documents, &article_id)?;
            require_live_article(index, &article_id)?;

            let body_ref = article_doc.get_or_insert_text("body");
            let body = body_ref.get_string(&article_doc.transact());
            let revision = sha256_hex(body.as_bytes());
            if !revision.eq_ignore_ascii_case(&expected_revision) {
                return Err(McpWriteError::Conflict(
                    "article body changed; call get_body and retry with its current revision",
                ));
            }

            let ranges = resolve_replacements(&body, &replacements)?;
            let has_changes = ranges.iter().any(|replacement| {
                replacement.start != replacement.end || !replacement.after.is_empty()
            });
            if has_changes {
                let mut transaction = article_doc.transact_mut();
                for replacement in ranges.iter().rev() {
                    if replacement.start != replacement.end {
                        body_ref.remove_range(
                            &mut transaction,
                            replacement.start,
                            replacement.end - replacement.start,
                        );
                    }
                    if !replacement.after.is_empty() {
                        body_ref.insert(&mut transaction, replacement.start, replacement.after);
                    }
                }
                drop(transaction);
                let article_entry = require_live_article(index, &article_id)?;
                update_article_timestamp(index, &article_entry);
            }

            let body = body_ref.get_string(&article_doc.transact());
            Ok(EditBodyOutput {
                revision: sha256_hex(body.as_bytes()),
                body,
            })
        },
    )
    .await
    .map_err(map_mutation_error)
    .map_err(|error| log_write_error("edit_body", &log_article_id, error))
}

pub(in crate::mcp) async fn update_article(
    sync: &SyncService,
    params: UpdateArticleParams,
) -> Result<UpdateArticleOutput, McpWriteError> {
    validate_article_id(&params.id)?;
    if params.title.is_none() && params.premise.as_ref().is_none_or(PremiseChanges::is_empty) {
        return Err(McpWriteError::InvalidInput(
            "provide at least one title or premise change",
        ));
    }

    let article_id = params.id;
    let title_change = params.title;
    let premise_changes = params.premise;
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
            let current_title = {
                let transaction = index.transact();
                map_string(&article_entry, &transaction, "title")
                    .unwrap_or_else(|| DEFAULT_ARTICLE_TITLE.to_owned())
            };
            let current_premise = read_premise(&article_doc.transact());

            if let Some(change) = &title_change
                && current_title != change.before
            {
                return Err(McpWriteError::Conflict(
                    "article title changed; call get_article and retry with its current values",
                ));
            }
            let premise_fields = premise_fields(premise_changes.as_ref(), &current_premise);
            for field in &premise_fields {
                if field
                    .change
                    .is_some_and(|change| change.before.as_deref() != field.current)
                {
                    return Err(McpWriteError::Conflict(
                        "article premise changed; call get_article and retry with its current values",
                    ));
                }
            }

            let title_changed = title_change
                .as_ref()
                .is_some_and(|change| change.before != change.after);
            let premise_changed = premise_fields
                .iter()
                .any(|field| field.change.is_some_and(|change| change.before != change.after));
            if let Some(change) = title_change
                .as_ref()
                .filter(|change| change.before != change.after)
            {
                article_entry.insert(&mut index.transact_mut(), "title", change.after.as_str());
            }
            if premise_changed {
                let premise_map = article_doc.get_or_insert_map("premise");
                for field in &premise_fields {
                    apply_premise_change(
                        &premise_map,
                        article_doc,
                        field.name,
                        field.change,
                    );
                }
            }
            if title_changed || premise_changed {
                update_article_timestamp(index, &article_entry);
            }

            let title = {
                let transaction = index.transact();
                map_string(&article_entry, &transaction, "title")
                    .unwrap_or_else(|| DEFAULT_ARTICLE_TITLE.to_owned())
            };
            Ok(UpdateArticleOutput {
                id: article_id,
                title,
                premise: read_premise(&article_doc.transact()),
            })
        },
    )
    .await
    .map_err(map_mutation_error)
    .map_err(|error| log_write_error("update_article", &log_article_id, error))
}

struct ResolvedReplacement<'a> {
    match_start: usize,
    match_end: usize,
    start: u32,
    end: u32,
    after: &'a str,
}

fn resolve_replacements<'a>(
    body: &str,
    replacements: &'a [BodyReplacement],
) -> Result<Vec<ResolvedReplacement<'a>>, McpWriteError> {
    let mut ranges = Vec::with_capacity(replacements.len());
    for replacement in replacements {
        if replacement.before.is_empty() {
            if body.is_empty() && replacements.len() == 1 {
                ranges.push(ResolvedReplacement {
                    match_start: 0,
                    match_end: 0,
                    start: 0,
                    end: 0,
                    after: &replacement.after,
                });
                continue;
            }
            return Err(McpWriteError::InvalidInput(
                "before must not be empty except for starting an empty body",
            ));
        }
        let mut matches = Vec::new();
        let mut search_from = 0;
        while search_from <= body.len() {
            let Some(relative) = body[search_from..].find(&replacement.before) else {
                break;
            };
            let byte_start = search_from + relative;
            matches.push(byte_start);
            let Some(next_char) = body[byte_start..].chars().next() else {
                break;
            };
            search_from = byte_start + next_char.len_utf8();
        }
        if matches.len() != 1 {
            return Err(McpWriteError::Conflict(
                "replacement text is missing or ambiguous; call get_body and retry with unique current text",
            ));
        }
        let match_start = matches[0];
        let match_end = match_start + replacement.before.len();
        let (prefix_bytes, suffix_bytes) =
            common_edge_lengths(&replacement.before, &replacement.after);
        let before_changed =
            &replacement.before[prefix_bytes..replacement.before.len() - suffix_bytes];
        let after_changed =
            &replacement.after[prefix_bytes..replacement.after.len() - suffix_bytes];
        let start = utf16_offset(&body[..match_start])?
            .checked_add(utf16_offset(&replacement.before[..prefix_bytes])?)
            .ok_or(McpWriteError::InvalidInput(
                "replacement position is too large",
            ))?;
        let end =
            start
                .checked_add(utf16_offset(before_changed)?)
                .ok_or(McpWriteError::InvalidInput(
                    "replacement position is too large",
                ))?;
        ranges.push(ResolvedReplacement {
            match_start,
            match_end,
            start,
            end,
            after: after_changed,
        });
    }
    ranges.sort_by_key(|range| range.match_start);
    if ranges
        .windows(2)
        .any(|pair| pair[0].match_end > pair[1].match_start)
    {
        return Err(McpWriteError::InvalidInput(
            "replacement ranges must not overlap",
        ));
    }
    ranges.sort_by_key(|range| range.start);
    Ok(ranges)
}

fn common_edge_lengths(before: &str, after: &str) -> (usize, usize) {
    let prefix_bytes = before
        .char_indices()
        .zip(after.char_indices())
        .take_while(|((_, before), (_, after))| before == after)
        .last()
        .map_or(0, |((index, character), _)| index + character.len_utf8());
    let suffix_bytes = before[prefix_bytes..]
        .chars()
        .rev()
        .zip(after[prefix_bytes..].chars().rev())
        .take_while(|(before, after)| before == after)
        .map(|(character, _)| character.len_utf8())
        .sum();
    (prefix_bytes, suffix_bytes)
}

fn utf16_offset(value: &str) -> Result<u32, McpWriteError> {
    u32::try_from(value.encode_utf16().count())
        .map_err(|_| McpWriteError::InvalidInput("replacement position is too large"))
}

fn validate_article_id(article_id: &str) -> Result<(), McpWriteError> {
    if article_id.trim().is_empty() {
        Err(McpWriteError::InvalidInput("article id must not be empty"))
    } else if article_id == ARTICLE_INDEX_ID {
        Err(McpWriteError::NotFound)
    } else {
        Ok(())
    }
}

struct PremiseFieldChange<'a> {
    name: &'static str,
    change: Option<&'a FieldChange<NullableString>>,
    current: Option<&'a str>,
}

fn premise_fields<'a>(
    changes: Option<&'a PremiseChanges>,
    current: &'a Premise,
) -> [PremiseFieldChange<'a>; 3] {
    let changes = changes.map_or([None; 3], PremiseChanges::field_changes);
    [
        PremiseFieldChange {
            name: "audience",
            change: changes[0],
            current: current.audience.as_deref(),
        },
        PremiseFieldChange {
            name: "purpose",
            change: changes[1],
            current: current.purpose.as_deref(),
        },
        PremiseFieldChange {
            name: "claim",
            change: changes[2],
            current: current.claim.as_deref(),
        },
    ]
}

fn apply_premise_change(
    premise: &yrs::MapRef,
    article_doc: &yrs::Doc,
    field: &str,
    change: Option<&FieldChange<NullableString>>,
) {
    let Some(change) = change.filter(|change| change.before != change.after) else {
        return;
    };
    match &change.after {
        NullableString::Value(value) => {
            premise.insert(&mut article_doc.transact_mut(), field, value.as_str());
        }
        NullableString::Null => {
            premise.remove(&mut article_doc.transact_mut(), field);
        }
    }
}
