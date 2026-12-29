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
    #[schemars(
        description = "Memo title. Preserve the supplied text; an empty title is allowed; newline characters are not."
    )]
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
    let title = params.title;
    let replace = params.replace;
    let append = params.append;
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

            let changes = validate_changes(
                title.as_deref(),
                replace.as_ref(),
                append.as_deref(),
                &previous_content,
            )?;

            if let Some(title) = changes
                .title
                .as_deref()
                .filter(|title| *title != previous_title)
            {
                memo.insert(&mut article_doc.transact_mut(), "title", title);
            }

            if changes.replacement.is_some() || changes.append_text.is_some() {
                let content = match content {
                    Some(content) => content,
                    None => memo.insert(
                        &mut article_doc.transact_mut(),
                        "content",
                        TextPrelim::new(""),
                    ),
                };
                if let Some(replacement) = &changes.replacement {
                    if !replacement.original.is_empty() {
                        content.remove_range(
                            &mut article_doc.transact_mut(),
                            replacement.utf16_start,
                            replacement.utf16_length,
                        );
                    }
                    if !replacement.replacement.is_empty() {
                        content.insert(
                            &mut article_doc.transact_mut(),
                            replacement.utf16_start,
                            replacement.replacement.as_str(),
                        );
                    }
                }
                if let Some(append) = &changes.append_text {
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

struct MemoChanges {
    title: Option<String>,
    replacement: Option<MemoReplacementPlan>,
    append_text: Option<String>,
}

struct MemoReplacementPlan {
    original: String,
    replacement: String,
    byte_range: std::ops::Range<usize>,
    utf16_start: u32,
    utf16_length: u32,
}

fn validate_changes(
    title: Option<&str>,
    replace: Option<&MemoReplacement>,
    append: Option<&str>,
    previous_content: &str,
) -> Result<MemoChanges, McpWriteError> {
    if title.is_none() && replace.is_none() && append.is_none() {
        return Err(McpWriteError::InvalidInput(
            "at least one memo change must be provided",
        ));
    }
    if let Some(title) = title {
        validate_title(title)?;
    }

    let replacement = replace
        .map(|replacement| plan_replacement(previous_content, replacement))
        .transpose()?;
    let mut content_after_replacement = previous_content.to_owned();
    if let Some(replacement) = &replacement {
        content_after_replacement.replace_range(
            replacement.byte_range.clone(),
            replacement.replacement.as_str(),
        );
    }

    let append_text = append
        .map(|append| {
            if append.trim().is_empty() {
                return Err(McpWriteError::InvalidInput("memo append must not be blank"));
            }
            Ok(format!(
                "{}{}",
                append_separator(&content_after_replacement, append),
                append
            ))
        })
        .transpose()?;

    Ok(MemoChanges {
        title: title.map(str::to_owned),
        replacement,
        append_text,
    })
}

fn plan_replacement(
    previous_content: &str,
    replacement: &MemoReplacement,
) -> Result<MemoReplacementPlan, McpWriteError> {
    if replacement.original.is_empty() {
        return Err(McpWriteError::InvalidInput(
            "memo replacement original must not be empty",
        ));
    }
    let byte_offset = match find_occurrences(previous_content, &replacement.original).as_slice() {
        [] => return Err(McpWriteError::MemoOriginalTextNotFound),
        [byte_offset] => *byte_offset,
        _ => return Err(McpWriteError::MemoOriginalTextAmbiguous),
    };
    let original_chars: Vec<char> = replacement.original.chars().collect();
    let replacement_chars: Vec<char> = replacement.replacement.chars().collect();
    let common_prefix_length = original_chars
        .iter()
        .zip(&replacement_chars)
        .take_while(|(original, replacement)| original == replacement)
        .count();
    let common_suffix_length = original_chars[common_prefix_length..]
        .iter()
        .rev()
        .zip(replacement_chars[common_prefix_length..].iter().rev())
        .take_while(|(original, replacement)| original == replacement)
        .count();
    let original_middle =
        &original_chars[common_prefix_length..original_chars.len() - common_suffix_length];
    let replacement_middle =
        &replacement_chars[common_prefix_length..replacement_chars.len() - common_suffix_length];
    let prefix_byte_length = original_chars[..common_prefix_length]
        .iter()
        .map(|character| character.len_utf8())
        .sum::<usize>();
    let original_middle_byte_length = original_middle
        .iter()
        .map(|character| character.len_utf8())
        .sum::<usize>();
    let prefix_utf16_length = original_chars[..common_prefix_length]
        .iter()
        .map(|character| character.len_utf16())
        .sum::<usize>();
    let original_middle_utf16_length = original_middle
        .iter()
        .map(|character| character.len_utf16())
        .sum::<usize>();
    let utf16_start =
        u32::try_from(previous_content[..byte_offset].encode_utf16().count() + prefix_utf16_length)
            .map_err(|_| McpWriteError::InvalidInput("memo replacement range is too large"))?;
    let utf16_length = u32::try_from(original_middle_utf16_length)
        .map_err(|_| McpWriteError::InvalidInput("memo replacement range is too large"))?;

    Ok(MemoReplacementPlan {
        original: original_middle.iter().collect(),
        replacement: replacement_middle.iter().collect(),
        byte_range: byte_offset + prefix_byte_length
            ..byte_offset + prefix_byte_length + original_middle_byte_length,
        utf16_start,
        utf16_length,
    })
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
    let existing_line_breaks = trailing_line_breaks(current) + leading_line_breaks(append);
    "\n".repeat(2usize.saturating_sub(existing_line_breaks))
}

fn trailing_line_breaks(text: &str) -> usize {
    let mut characters = text.chars().rev().peekable();
    let mut count = 0;
    while let Some(character) = characters.next() {
        match character {
            '\n' => {
                count += 1;
                if characters.peek() == Some(&'\r') {
                    characters.next();
                }
            }
            '\r' => count += 1,
            character if character.is_whitespace() => {}
            _ => break,
        }
    }
    count
}

fn leading_line_breaks(text: &str) -> usize {
    let mut characters = text.chars().peekable();
    let mut count = 0;
    while let Some(character) = characters.next() {
        match character {
            '\r' => {
                count += 1;
                if characters.peek() == Some(&'\n') {
                    characters.next();
                }
            }
            '\n' => count += 1,
            character if character.is_whitespace() => {}
            _ => break,
        }
    }
    count
}
