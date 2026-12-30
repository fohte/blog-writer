use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use yrs::{Any, Map, MapRef, Number, OffsetKind, Out, ReadTxn, Transact};

use crate::{
    local_file_sync::sha256_hex,
    sync::{DocumentMutationError, SyncError, SyncService},
};

use super::{ARTICLE_INDEX_ID, DEFAULT_ARTICLE_TITLE};

mod memos;
mod proposal;

pub(super) use memos::{
    CreateMemoOutput, CreateMemoParams, UpdateMemoOutput, UpdateMemoParams, create_memo,
    update_memo,
};
pub(super) use proposal::{
    ProposeArticleMetadataOutput, ProposeArticleMetadataParams, ProposeEditsOutput,
    ProposeEditsParams, propose_article_metadata, propose_edits,
};
#[derive(Debug, Error)]
pub(super) enum McpWriteError {
    #[error("{0}")]
    InvalidInput(&'static str),
    #[error("article not found")]
    NotFound,
    #[error("memo not found")]
    MemoNotFound,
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
    #[error("memo replacement text was not found; reread the memo and retry with its current text")]
    MemoOriginalTextNotFound,
    #[error("memo replacement text occurs more than once; reread the memo and choose unique text")]
    MemoOriginalTextAmbiguous,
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

#[derive(Debug, Serialize, JsonSchema)]
pub(super) struct CreateArticleOutput {
    pub id: String,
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

/// Counts overlapping matches so a repeated span cannot be accepted as unique.
pub(super) fn find_occurrences(body: &str, needle: &str) -> Vec<usize> {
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
            | McpWriteError::MemoNotFound
            | McpWriteError::OriginalTextNotFound { .. }
            | McpWriteError::OriginalTextAmbiguous { .. }
            | McpWriteError::MemoOriginalTextNotFound
            | McpWriteError::MemoOriginalTextAmbiguous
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
