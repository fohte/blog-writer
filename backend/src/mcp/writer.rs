use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use yrs::{Any, Map, MapRef, Number, OffsetKind, Out, ReadTxn, TextPrelim, Transact};

use crate::{
    local_file_sync::sha256_hex,
    memo_text::split_title_and_content,
    sync::{DocumentMutationError, SyncError, SyncService},
};

use super::{ARTICLE_INDEX_ID, DEFAULT_ARTICLE_TITLE};

mod proposal;

pub(super) use proposal::{
    ProposeEditsOutput, ProposeEditsParams, ProposeTitleOutput, ProposeTitleParams, propose_edits,
    propose_title,
};
#[derive(Debug, Error)]
pub(super) enum McpWriteError {
    #[error("{0}")]
    InvalidInput(&'static str),
    #[error("article not found")]
    NotFound,
    #[error(transparent)]
    Sync(#[from] SyncError),
    #[error("stored MCP request record is invalid")]
    InvalidRequestRecord,
    #[error(
        "edit {indexes} original text was not found; reread the article body and retry with the current text"
    )]
    OriginalTextNotFound { indexes: String },
    #[error(
        "edit {indexes} original text occurs more than once; reread the article body and make the text unique"
    )]
    OriginalTextAmbiguous { indexes: String },
    #[error("failed to encode proposal relative position: {0}")]
    ProposalRangeEncoding(#[source] serde_json::Error),
    #[error("source body storage is not configured")]
    SourceBodyStorageUnavailable,
    #[error("source body storage failed")]
    SourceBodyStorage(#[source] sqlx::Error),
    #[error("source content extraction task failed")]
    SourceExtractionFailed(#[source] tokio::task::JoinError),
}

#[derive(Debug, Deserialize, JsonSchema)]
pub(super) struct CreateArticleParams {
    #[schemars(description = "Article title.")]
    title: String,
    #[schemars(description = "Stable request ID used to make retries idempotent.")]
    request_id: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub(super) struct AddMemosParams {
    #[schemars(description = "Article ID.")]
    id: String,
    #[schemars(
        description = "Memo texts to append. A nonblank first line of at most 60 characters becomes the title; leading blank lines after it are skipped. If the first line is blank or longer than 60 characters, the full text becomes the Markdown body with an empty title."
    )]
    texts: Vec<String>,
    #[schemars(description = "Stable request ID used to make retries idempotent.")]
    request_id: String,
}

#[derive(Debug, Serialize, JsonSchema)]
pub(super) struct CreateArticleOutput {
    pub id: String,
}

#[derive(Debug, Serialize, JsonSchema)]
pub(super) struct AddMemosOutput {
    pub ids: Vec<String>,
}

pub(super) async fn create_article(
    sync: &SyncService,
    params: CreateArticleParams,
) -> Result<CreateArticleOutput, McpWriteError> {
    validate_request_id(&params.request_id)?;
    let request_key = request_key("create-article", &params.request_id);
    let article_id = format!("mcp-article-{request_key}");
    let title = if params.title.trim().is_empty() {
        DEFAULT_ARTICLE_TITLE.to_owned()
    } else {
        params.title
    };
    let id = article_id.clone();

    sync.mutate_documents(
        vec![(ARTICLE_INDEX_ID.to_owned(), OffsetKind::Bytes)],
        move |documents| {
            let index = &documents[0].1;
            let articles = index.get_or_insert_map("articles");
            let transaction = index.transact();
            if articles.get(&transaction, &id).is_some() {
                return Ok(id);
            }
            drop(transaction);

            let created_at = now_millis();
            let article = articles.insert(
                &mut index.transact_mut(),
                id.as_str(),
                yrs::MapPrelim::default(),
            );
            article.insert(&mut index.transact_mut(), "createdAt", created_at as f64);
            article.insert(&mut index.transact_mut(), "title", title.as_str());
            Ok(id)
        },
    )
    .await
    .map(|id| CreateArticleOutput { id })
    .map_err(map_mutation_error)
    .map_err(|error| log_write_error("create_article", &article_id, error))
}

pub(super) async fn add_memos(
    sync: &SyncService,
    params: AddMemosParams,
) -> Result<AddMemosOutput, McpWriteError> {
    if params.id.trim().is_empty() {
        return Err(McpWriteError::InvalidInput("article id must not be empty"));
    }
    validate_request_id(&params.request_id)?;
    if params.texts.is_empty() || params.texts.iter().any(|text| text.trim().is_empty()) {
        return Err(McpWriteError::InvalidInput(
            "memos must contain at least one non-empty text",
        ));
    }

    let request_key = request_key("add-memos", &params.request_id);
    let article_id = params.id;
    let memo_texts = params
        .texts
        .iter()
        .map(|text| split_title_and_content(text))
        .collect::<Vec<_>>();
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
            let existing = {
                let transaction = article_doc.transact();
                existing_request_ids(&request_records, &transaction, &request_key)?
            };
            if let Some(ids) = existing {
                return Ok(ids);
            }

            let memos = article_doc.get_or_insert_map("memos");
            let order = {
                let transaction = article_doc.transact();
                memos
                    .iter(&transaction)
                    .filter_map(|(_, value)| MapRef::try_from(value).ok())
                    .filter_map(|memo| match memo.get(&transaction, "order")? {
                        Out::Any(Any::Number(Number::Int(order))) => Some(order as f64),
                        Out::Any(Any::Number(Number::Float(order))) if order.is_finite() => {
                            Some(order)
                        }
                        _ => None,
                    })
                    .fold(memos.iter(&transaction).count() as f64, |next, order| {
                        next.max(order + 1.0)
                    })
            };
            let ids = memo_texts
                .iter()
                .enumerate()
                .map(|(index, _)| format!("mcp-memo-{request_key}-{index}"))
                .collect::<Vec<_>>();
            for (index, (id, (title, content))) in ids.iter().zip(&memo_texts).enumerate() {
                let memo = memos.insert(
                    &mut article_doc.transact_mut(),
                    id.as_str(),
                    yrs::MapPrelim::default(),
                );
                memo.insert(&mut article_doc.transact_mut(), "title", title.as_str());
                memo.insert(
                    &mut article_doc.transact_mut(),
                    "content",
                    TextPrelim::new(content.as_str()),
                );
                memo.insert(
                    &mut article_doc.transact_mut(),
                    "order",
                    order + index as f64,
                );
            }
            request_records.insert(
                &mut article_doc.transact_mut(),
                request_key.as_str(),
                Any::Array(ids.iter().cloned().map(Any::from).collect()),
            );

            update_article_timestamp(index, &article_entry);
            Ok(ids)
        },
    )
    .await
    .map(|ids| AddMemosOutput { ids })
    .map_err(map_mutation_error)
    .map_err(|error| log_write_error("add_memos", &log_article_id, error))
}

pub(super) fn existing_request_ids<T: ReadTxn>(
    request_records: &MapRef,
    transaction: &T,
    request_key: &str,
) -> Result<Option<Vec<String>>, McpWriteError> {
    match request_records.get(transaction, request_key) {
        Some(Out::Any(Any::Array(ids))) => ids
            .iter()
            .map(|id| match id {
                Any::String(id) => Ok(id.to_string()),
                _ => Err(McpWriteError::InvalidRequestRecord),
            })
            .collect::<Result<Vec<_>, _>>()
            .map(Some),
        Some(_) => Err(McpWriteError::InvalidRequestRecord),
        None => Ok(None),
    }
}

fn validate_request_id(request_id: &str) -> Result<(), McpWriteError> {
    if request_id.trim().is_empty() {
        Err(McpWriteError::InvalidInput("request_id must not be empty"))
    } else {
        Ok(())
    }
}

pub(super) fn request_key(operation: &str, request_id: &str) -> String {
    sha256_hex(format!("blog-writer:mcp:{operation}:{request_id}").as_bytes())
}

pub(super) fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duration| {
            duration.as_millis().min(i64::MAX as u128) as i64
        })
}

pub(super) fn update_article_timestamp(index: &yrs::Doc, article_entry: &MapRef) {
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
}

pub(super) fn find_document<'a>(
    documents: &'a [(String, yrs::Doc)],
    document_id: &str,
) -> Result<&'a yrs::Doc, McpWriteError> {
    documents
        .iter()
        .find(|(id, _)| id == document_id)
        .map(|(_, document)| document)
        .ok_or(McpWriteError::NotFound)
}

pub(super) fn require_live_article(
    index: &yrs::Doc,
    article_id: &str,
) -> Result<MapRef, McpWriteError> {
    let transaction = index.transact();
    transaction
        .get_map("articles")
        .and_then(|articles| articles.get(&transaction, article_id))
        .and_then(|entry| MapRef::try_from(entry).ok())
        .filter(|entry| entry.get(&transaction, "trashedAt").is_none())
        .ok_or(McpWriteError::NotFound)
}

fn log_write_error(tool: &'static str, article_id: &str, error: McpWriteError) -> McpWriteError {
    if !matches!(
        &error,
        McpWriteError::InvalidInput(_)
            | McpWriteError::NotFound
            | McpWriteError::OriginalTextNotFound { .. }
            | McpWriteError::OriginalTextAmbiguous { .. }
    ) {
        tracing::error!(tool, article_id = %article_id, %error, "MCP article write failed");
    }
    error
}

pub(super) fn map_mutation_error(error: DocumentMutationError<McpWriteError>) -> McpWriteError {
    match error {
        DocumentMutationError::Mutation(error) => error,
        DocumentMutationError::Sync(error) => McpWriteError::Sync(error),
    }
}
