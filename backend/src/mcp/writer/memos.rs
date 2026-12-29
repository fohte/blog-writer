use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use yrs::{
    Any, GetString, Map, MapRef, OffsetKind, Out, ReadTxn, Text, TextPrelim, TextRef, Transact,
};

use crate::sync::SyncService;

use super::super::ARTICLE_INDEX_ID;
use super::{
    McpWriteError, existing_request_ids, find_document, find_occurrences, log_write_error,
    map_mutation_error, request_key, require_live_article, update_article_timestamp,
    validate_request_id,
};

#[derive(Debug, Deserialize, JsonSchema)]
pub struct CreateMemoParams {
    #[schemars(description = "Article ID.")]
    id: String,
    #[schemars(description = "Memo title. Preserve the supplied text; an empty title is allowed.")]
    title: String,
    #[schemars(
        description = "Full Markdown content. Preserve the supplied text; an empty body is allowed."
    )]
    content: String,
    #[schemars(description = "Stable request ID used to make retries idempotent.")]
    request_id: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct MemoReplacement {
    #[schemars(
        description = "Exact non-empty text to replace. It must occur exactly once in the current memo content."
    )]
    original: String,
    #[schemars(description = "Replacement text. An empty string deletes the matching text.")]
    replacement: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct UpdateMemoParams {
    #[schemars(description = "Article ID.")]
    id: String,
    #[schemars(description = "Memo ID from get_article.")]
    memo_id: String,
    #[schemars(description = "Stable request ID used to make retries idempotent.")]
    request_id: String,
    #[schemars(
        description = "Replacement memo title. An empty title is allowed; newline characters are not."
    )]
    title: Option<String>,
    #[schemars(description = "Replace one exact occurrence in the memo content.")]
    replace: Option<MemoReplacement>,
    #[schemars(description = "Append Markdown to the end of the memo content.")]
    append: Option<String>,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct CreateMemoOutput {
    pub id: String,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct UpdateMemoOutput {
    pub id: String,
}

pub async fn create_memo(
    sync: &SyncService,
    params: CreateMemoParams,
) -> Result<CreateMemoOutput, McpWriteError> {
    validate_article_id(&params.id)?;
    validate_request_id(&params.request_id)?;

    let request_key = request_key("create-memo", &params.request_id);
    let memo_id = format!("mcp-memo-{request_key}");
    let article_id = params.id;
    let title = params.title;
    let content = params.content;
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
            let request_records = article_doc.get_or_insert_map("mcpMemoRequests");
            if let Some(existing_id) =
                existing_memo_request_id(&request_records, article_doc, &request_key)?
            {
                return Ok(existing_id);
            }

            validate_title(&title)?;
            if title.trim().is_empty() && content.trim().is_empty() {
                return Err(McpWriteError::InvalidInput(
                    "memo title and content must not both be blank",
                ));
            }

            let memos = article_doc.get_or_insert_map("memos");
            let order = {
                let transaction = article_doc.transact();
                memos
                    .iter(&transaction)
                    .filter_map(|(_, value)| MapRef::try_from(value).ok())
                    .filter_map(|memo| match memo.get(&transaction, "order")? {
                        Out::Any(Any::Number(yrs::Number::Int(order))) => Some(order as f64),
                        Out::Any(Any::Number(yrs::Number::Float(order))) if order.is_finite() => {
                            Some(order)
                        }
                        _ => None,
                    })
                    .fold(memos.iter(&transaction).count() as f64, |next, order| {
                        next.max(order + 1.0)
                    })
            };
            let memo = memos.insert(
                &mut article_doc.transact_mut(),
                memo_id.as_str(),
                yrs::MapPrelim::default(),
            );
            memo.insert(&mut article_doc.transact_mut(), "title", title.as_str());
            memo.insert(
                &mut article_doc.transact_mut(),
                "content",
                TextPrelim::new(content.as_str()),
            );
            memo.insert(&mut article_doc.transact_mut(), "order", order);
            request_records.insert(
                &mut article_doc.transact_mut(),
                request_key.as_str(),
                Any::Array(vec![Any::from(memo_id.clone())].into()),
            );

            update_article_timestamp(index, &article_entry);
            Ok(memo_id)
        },
    )
    .await
    .map(|id| CreateMemoOutput { id })
    .map_err(map_mutation_error)
    .map_err(|error| log_write_error("create_memo", &log_article_id, error))
}

pub async fn update_memo(
    sync: &SyncService,
    params: UpdateMemoParams,
) -> Result<UpdateMemoOutput, McpWriteError> {
    validate_article_id(&params.id)?;
    validate_request_id(&params.request_id)?;

    let request_key = request_key("update-memo", &params.request_id);
    let article_id = params.id;
    let memo_id = params.memo_id;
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
            let request_records = article_doc.get_or_insert_map("mcpMemoRequests");
            if let Some(existing_id) =
                existing_memo_request_id(&request_records, article_doc, &request_key)?
            {
                return Ok(existing_id);
            }

            let transaction = article_doc.transact();
            let memo = transaction
                .get_map("memos")
                .and_then(|memos| memos.get(&transaction, &memo_id))
                .and_then(|value| MapRef::try_from(value).ok())
                .filter(|memo| !memo_is_dismissed(memo, &transaction))
                .ok_or(McpWriteError::MemoNotFound)?;
            let previous_title = memo
                .get(&transaction, "title")
                .and_then(|value| match value {
                    Out::Any(Any::String(title)) => Some(title.to_string()),
                    _ => None,
                })
                .unwrap_or_default();
            let content = memo
                .get(&transaction, "content")
                .and_then(|value| TextRef::try_from(value).ok());
            let previous_content = content
                .as_ref()
                .map(|content| content.get_string(&transaction))
                .unwrap_or_default();
            drop(transaction);

            if params.title.is_none() && params.replace.is_none() && params.append.is_none() {
                return Err(McpWriteError::InvalidInput(
                    "at least one memo change must be provided",
                ));
            }
            if params.title.as_deref().is_some_and(title_has_newline) {
                return Err(McpWriteError::InvalidInput(
                    "memo title must not contain newline characters",
                ));
            }
            if params
                .replace
                .as_ref()
                .is_some_and(|replacement| replacement.original.is_empty())
            {
                return Err(McpWriteError::InvalidInput(
                    "memo replacement original must not be empty",
                ));
            }
            if params
                .append
                .as_deref()
                .is_some_and(|append| append.trim().is_empty())
            {
                return Err(McpWriteError::InvalidInput("memo append must not be blank"));
            }

            let replacement_range = if let Some(replacement) = &params.replace {
                let occurrences = find_occurrences(&previous_content, &replacement.original);
                match occurrences.as_slice() {
                    [] => return Err(McpWriteError::MemoOriginalTextNotFound),
                    [byte_offset] => Some((
                        previous_content[..*byte_offset].encode_utf16().count(),
                        replacement.original.encode_utf16().count(),
                        *byte_offset,
                    )),
                    _ => return Err(McpWriteError::MemoOriginalTextAmbiguous),
                }
            } else {
                None
            };

            let mut content_after_replacement = previous_content.clone();
            if let (Some(replacement), Some((_, _, byte_offset))) =
                (&params.replace, replacement_range)
            {
                let end = byte_offset + replacement.original.len();
                content_after_replacement
                    .replace_range(byte_offset..end, replacement.replacement.as_str());
            }
            let append_text = params.append.as_ref().map(|append| {
                format!(
                    "{}{}",
                    append_separator(&content_after_replacement, append),
                    append
                )
            });

            if previous_title != params.title.as_deref().unwrap_or(&previous_title)
                && let Some(title) = params.title.as_deref()
            {
                memo.insert(&mut article_doc.transact_mut(), "title", title);
            }

            if replacement_range.is_some() || append_text.is_some() {
                let content = match content {
                    Some(content) => content,
                    None => memo.insert(
                        &mut article_doc.transact_mut(),
                        "content",
                        TextPrelim::new(""),
                    ),
                };
                if let (Some(replacement), Some((start, length, _))) =
                    (&params.replace, replacement_range)
                    && replacement.original != replacement.replacement
                {
                    let start = u32::try_from(start).map_err(|_| {
                        McpWriteError::InvalidInput("memo replacement range is too large")
                    })?;
                    let length = u32::try_from(length).map_err(|_| {
                        McpWriteError::InvalidInput("memo replacement range is too large")
                    })?;
                    content.remove_range(&mut article_doc.transact_mut(), start, length);
                    if !replacement.replacement.is_empty() {
                        content.insert(
                            &mut article_doc.transact_mut(),
                            start,
                            replacement.replacement.as_str(),
                        );
                    }
                }
                if let Some(append) = append_text {
                    let end = content.len(&article_doc.transact());
                    content.insert(&mut article_doc.transact_mut(), end, append.as_str());
                }
            }

            request_records.insert(
                &mut article_doc.transact_mut(),
                request_key.as_str(),
                Any::Array(vec![Any::from(memo_id.clone())].into()),
            );
            update_article_timestamp(index, &article_entry);
            Ok(memo_id)
        },
    )
    .await
    .map(|id| UpdateMemoOutput { id })
    .map_err(map_mutation_error)
    .map_err(|error| log_write_error("update_memo", &log_article_id, error))
}

fn existing_memo_request_id(
    request_records: &MapRef,
    article_doc: &yrs::Doc,
    request_key: &str,
) -> Result<Option<String>, McpWriteError> {
    let transaction = article_doc.transact();
    let Some(ids) = existing_request_ids(request_records, &transaction, request_key)? else {
        return Ok(None);
    };
    match ids.as_slice() {
        [id] => Ok(Some(id.clone())),
        _ => Err(McpWriteError::InvalidRequestRecord),
    }
}

fn validate_article_id(article_id: &str) -> Result<(), McpWriteError> {
    if article_id.trim().is_empty() {
        Err(McpWriteError::InvalidInput("article id must not be empty"))
    } else {
        Ok(())
    }
}

fn validate_title(title: &str) -> Result<(), McpWriteError> {
    if title_has_newline(title) {
        Err(McpWriteError::InvalidInput(
            "memo title must not contain newline characters",
        ))
    } else {
        Ok(())
    }
}

fn title_has_newline(title: &str) -> bool {
    title.contains(['\n', '\r', '\u{0085}', '\u{2028}', '\u{2029}'])
}

fn memo_is_dismissed<T: yrs::ReadTxn>(memo: &MapRef, transaction: &T) -> bool {
    matches!(
        memo.get(transaction, "dismissed"),
        Some(Out::Any(Any::Bool(true)))
    )
}

fn append_separator(current: &str, append: &str) -> String {
    if current.is_empty() {
        return String::new();
    }
    let current_newlines = current.chars().rev().take_while(|ch| *ch == '\n').count();
    let append_newlines = append.chars().take_while(|ch| *ch == '\n').count();
    match current_newlines + append_newlines {
        0 => "\n".repeat(2),
        1 => "\n".to_owned(),
        _ => String::new(),
    }
}
