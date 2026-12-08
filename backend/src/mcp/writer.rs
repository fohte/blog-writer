use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use yrs::{Any, Map, MapRef, Number, OffsetKind, Out, ReadTxn, Transact};

use crate::{
    local_file_sync::sha256_hex,
    sync::{DocumentMutationError, SyncError, SyncService},
};

const ARTICLE_INDEX_ID: &str = "article-index";
const DEFAULT_ARTICLE_TITLE: &str = "Untitled article";

#[derive(Debug, Error)]
pub(super) enum McpWriteError {
    #[error("{0}")]
    InvalidInput(&'static str),
    #[error("article not found")]
    NotFound,
    #[error(transparent)]
    Sync(#[from] SyncError),
    #[error(transparent)]
    Decode(#[from] yrs::encoding::read::Error),
    #[error(transparent)]
    Update(#[from] yrs::error::UpdateError),
    #[error("stored MCP request record is invalid")]
    InvalidRequestRecord,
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
    #[schemars(description = "One or more memo texts to append.")]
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
            article.insert(&mut index.transact_mut(), "createdAt", created_at);
            article.insert(&mut index.transact_mut(), "title", title.as_str());
            Ok(id)
        },
    )
    .await
    .map(|id| CreateArticleOutput { id })
    .map_err(map_mutation_error)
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
    let texts = params.texts;
    let article_id_for_check = article_id.clone();
    let index_id = ARTICLE_INDEX_ID.to_owned();

    sync.mutate_documents(
        vec![
            (index_id, OffsetKind::Bytes),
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
                .find(|(id, _)| id == &article_id_for_check)
                .map(|(_, doc)| doc)
                .ok_or(McpWriteError::NotFound)?;

            let index_transaction = index.transact();
            let article_entry = index_transaction
                .get_map("articles")
                .and_then(|articles| articles.get(&index_transaction, &article_id_for_check))
                .and_then(|entry| MapRef::try_from(entry).ok())
                .filter(|entry| entry.get(&index_transaction, "trashedAt").is_none())
                .ok_or(McpWriteError::NotFound)?;
            let _ = article_entry;
            drop(index_transaction);

            let request_records = article_doc.get_or_insert_map("mcpMemoRequests");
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
            let ids = texts
                .iter()
                .enumerate()
                .map(|(index, _)| format!("mcp-memo-{request_key}-{index}"))
                .collect::<Vec<_>>();
            for ((id, text), index) in ids.iter().zip(&texts).zip(0..) {
                let memo = memos.insert(
                    &mut article_doc.transact_mut(),
                    id.as_str(),
                    yrs::MapPrelim::default(),
                );
                memo.insert(&mut article_doc.transact_mut(), "text", text.as_str());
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

            let article_entry = index
                .get_or_insert_map("articles")
                .get(&index.transact(), &article_id_for_check)
                .and_then(|entry| MapRef::try_from(entry).ok())
                .ok_or(McpWriteError::NotFound)?;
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
            article_entry.insert(&mut index.transact_mut(), "updatedAt", updated_at);
            Ok(ids)
        },
    )
    .await
    .map(|ids| AddMemosOutput { ids })
    .map_err(map_mutation_error)
}

fn validate_request_id(request_id: &str) -> Result<(), McpWriteError> {
    if request_id.trim().is_empty() {
        Err(McpWriteError::InvalidInput("request_id must not be empty"))
    } else {
        Ok(())
    }
}

fn request_key(operation: &str, request_id: &str) -> String {
    sha256_hex(format!("blog-writer:mcp:{operation}:{request_id}").as_bytes())
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duration| {
            duration.as_millis().min(i64::MAX as u128) as i64
        })
}

fn map_mutation_error(error: DocumentMutationError<McpWriteError>) -> McpWriteError {
    match error {
        DocumentMutationError::Mutation(error) => error,
        DocumentMutationError::Sync(error) => McpWriteError::Sync(error),
    }
}
