use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use yrs::{Any, GetString, Map, MapRef, OffsetKind, Out, ReadTxn, Text, Transact};

use super::{McpWriteError, map_mutation_error, update_article_timestamp};
use crate::{
    local_file_sync::sha256_hex,
    mcp::{ARTICLE_INDEX_ID, DEFAULT_ARTICLE_TITLE, reader::Premise},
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
            let has_changes = ranges
                .iter()
                .any(|(_, _, replacement)| replacement.before != replacement.after);
            if has_changes {
                let mut transaction = article_doc.transact_mut();
                for (start, end, replacement) in ranges.iter().rev() {
                    if replacement.before == replacement.after {
                        continue;
                    }
                    if start != end {
                        body_ref.remove_range(&mut transaction, *start, *end - *start);
                    }
                    body_ref.insert(&mut transaction, *start, &replacement.after);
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
    if params.title.is_none()
        && params.premise.as_ref().is_none_or(|premise| {
            premise.audience.is_none() && premise.purpose.is_none() && premise.claim.is_none()
        })
    {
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
            let current_title = map_string(&article_entry, &index.transact(), "title")
                .unwrap_or_else(|| DEFAULT_ARTICLE_TITLE.to_owned());
            let current_premise = read_premise(article_doc);

            if let Some(change) = &title_change
                && current_title != change.before
            {
                return Err(McpWriteError::Conflict(
                    "article title changed; call get_article and retry with its current values",
                ));
            }
            validate_premise_change(
                premise_changes.as_ref(),
                "audience",
                current_premise.audience.as_deref(),
            )?;
            validate_premise_change(
                premise_changes.as_ref(),
                "purpose",
                current_premise.purpose.as_deref(),
            )?;
            validate_premise_change(
                premise_changes.as_ref(),
                "claim",
                current_premise.claim.as_deref(),
            )?;

            let title_changed = title_change
                .as_ref()
                .is_some_and(|change| change.before != change.after);
            let premise_changed = premise_changes.as_ref().is_some_and(|changes| {
                premise_field_changes(changes).any(|change| change.before != change.after)
            });
            if let Some(change) = title_change
                .as_ref()
                .filter(|change| change.before != change.after)
            {
                article_entry.insert(&mut index.transact_mut(), "title", change.after.as_str());
            }
            if premise_changed {
                let premise_map = article_doc.get_or_insert_map("premise");
                if let Some(changes) = &premise_changes {
                    apply_premise_change(
                        &premise_map,
                        article_doc,
                        "audience",
                        changes.audience.as_ref(),
                    );
                    apply_premise_change(
                        &premise_map,
                        article_doc,
                        "purpose",
                        changes.purpose.as_ref(),
                    );
                    apply_premise_change(
                        &premise_map,
                        article_doc,
                        "claim",
                        changes.claim.as_ref(),
                    );
                }
            }
            if title_changed || premise_changed {
                update_article_timestamp(index, &article_entry);
            }

            let title = map_string(&article_entry, &index.transact(), "title")
                .unwrap_or_else(|| DEFAULT_ARTICLE_TITLE.to_owned());
            Ok(UpdateArticleOutput {
                id: article_id,
                title,
                premise: read_premise(article_doc),
            })
        },
    )
    .await
    .map_err(map_mutation_error)
    .map_err(|error| log_write_error("update_article", &log_article_id, error))
}

#[derive(Debug)]
struct ResolvedReplacement {
    before: String,
    after: String,
}

fn resolve_replacements(
    body: &str,
    replacements: &[BodyReplacement],
) -> Result<Vec<(u32, u32, ResolvedReplacement)>, McpWriteError> {
    let mut ranges = Vec::with_capacity(replacements.len());
    for replacement in replacements {
        if replacement.before.is_empty() {
            if body.is_empty() && replacements.len() == 1 {
                ranges.push((
                    0,
                    0,
                    ResolvedReplacement {
                        before: String::new(),
                        after: replacement.after.clone(),
                    },
                ));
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
        let byte_start = matches[0];
        let byte_end = byte_start + replacement.before.len();
        let start = u32::try_from(body[..byte_start].encode_utf16().count())
            .map_err(|_| McpWriteError::InvalidInput("replacement position is too large"))?;
        let end = u32::try_from(body[..byte_end].encode_utf16().count())
            .map_err(|_| McpWriteError::InvalidInput("replacement position is too large"))?;
        ranges.push((
            start,
            end,
            ResolvedReplacement {
                before: replacement.before.clone(),
                after: replacement.after.clone(),
            },
        ));
    }
    ranges.sort_by_key(|(start, _, _)| *start);
    if ranges.windows(2).any(|pair| pair[0].1 > pair[1].0) {
        return Err(McpWriteError::InvalidInput(
            "replacement ranges must not overlap",
        ));
    }
    Ok(ranges)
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

fn find_document<'a>(
    documents: &'a [(String, yrs::Doc)],
    document_id: &str,
) -> Result<&'a yrs::Doc, McpWriteError> {
    documents
        .iter()
        .find(|(id, _)| id == document_id)
        .map(|(_, document)| document)
        .ok_or(McpWriteError::NotFound)
}

fn require_live_article(index: &yrs::Doc, article_id: &str) -> Result<MapRef, McpWriteError> {
    let transaction = index.transact();
    transaction
        .get_map("articles")
        .and_then(|articles| articles.get(&transaction, article_id))
        .and_then(|entry| MapRef::try_from(entry).ok())
        .filter(|entry| entry.get(&transaction, "trashedAt").is_none())
        .ok_or(McpWriteError::NotFound)
}

fn map_string<T: ReadTxn>(map: &MapRef, transaction: &T, key: &str) -> Option<String> {
    match map.get(transaction, key)? {
        Out::Any(Any::String(value)) => Some(value.to_string()),
        _ => None,
    }
}

fn read_premise(article_doc: &yrs::Doc) -> Premise {
    let transaction = article_doc.transact();
    let Some(map) = transaction.get_map("premise") else {
        return Premise {
            audience: None,
            purpose: None,
            claim: None,
        };
    };
    Premise {
        audience: map_string(&map, &transaction, "audience"),
        purpose: map_string(&map, &transaction, "purpose"),
        claim: map_string(&map, &transaction, "claim"),
    }
}

fn premise_field_changes(
    changes: &PremiseChanges,
) -> impl Iterator<Item = &FieldChange<NullableString>> {
    [
        changes.audience.as_ref(),
        changes.purpose.as_ref(),
        changes.claim.as_ref(),
    ]
    .into_iter()
    .flatten()
}

fn validate_premise_change(
    changes: Option<&PremiseChanges>,
    field: &str,
    current: Option<&str>,
) -> Result<(), McpWriteError> {
    let change = changes.and_then(|changes| match field {
        "audience" => changes.audience.as_ref(),
        "purpose" => changes.purpose.as_ref(),
        "claim" => changes.claim.as_ref(),
        _ => None,
    });
    if change.is_some_and(|change| change.before.as_deref() != current) {
        return Err(McpWriteError::Conflict(
            "article premise changed; call get_article and retry with its current values",
        ));
    }
    Ok(())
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

fn log_write_error(tool: &'static str, article_id: &str, error: McpWriteError) -> McpWriteError {
    if !matches!(
        &error,
        McpWriteError::InvalidInput(_) | McpWriteError::NotFound | McpWriteError::Conflict(_)
    ) {
        tracing::error!(tool, article_id = %article_id, %error, "MCP article write failed");
    }
    error
}
