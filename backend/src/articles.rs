use std::collections::HashMap;

use axum::{
    Json,
    extract::{Query, State},
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use utoipa::{IntoParams, ToSchema};
use utoipa_axum::{router::OpenApiRouter, routes};
use yrs::{Any, Doc, GetString, Map, MapRef, Number, Out, ReadTxn, Transact};

use crate::{
    app::AppState,
    error::{AppError, ErrorResponse},
    sync::{SyncError, SyncService},
};

#[cfg(test)]
mod tests;

pub(crate) const ARTICLE_INDEX_ID: &str = "article-index";
pub(crate) const DEFAULT_ARTICLE_TITLE: &str = "Untitled article";

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(crate) struct ArticleSummary {
    pub id: String,
    pub title: String,
    pub created_at: i64,
    pub updated_at: Option<i64>,
}

pub(crate) struct ArticleIndexEntry {
    pub summary: ArticleSummary,
    pub export_slug: Option<String>,
}

/// Returns the entries of the article index, excluding trashed articles.
pub(crate) fn index_entries(index: &Doc) -> Vec<ArticleIndexEntry> {
    let transaction = index.transact();
    let Some(articles) = transaction.get_map("articles") else {
        return Vec::new();
    };
    articles
        .iter(&transaction)
        .filter_map(|(id, value)| {
            let entry = MapRef::try_from(value).ok()?;
            if entry.get(&transaction, "trashedAt").is_some() {
                return None;
            }
            Some(ArticleIndexEntry {
                summary: ArticleSummary {
                    id: id.to_string(),
                    title: map_string(&entry, &transaction, "title")
                        .unwrap_or_else(|| DEFAULT_ARTICLE_TITLE.to_owned()),
                    created_at: map_number(&entry, &transaction, "createdAt").unwrap_or_default(),
                    updated_at: map_number(&entry, &transaction, "updatedAt"),
                },
                export_slug: map_string(&entry, &transaction, "exportSlug"),
            })
        })
        .collect()
}

/// Orders articles by creation time, then ID.
pub(crate) fn sorted_summaries(entries: Vec<ArticleIndexEntry>) -> Vec<ArticleSummary> {
    let mut summaries = entries
        .into_iter()
        .map(|entry| entry.summary)
        .collect::<Vec<_>>();
    summaries.sort_by(|left, right| {
        left.created_at
            .cmp(&right.created_at)
            .then_with(|| left.id.cmp(&right.id))
    });
    summaries
}

pub(crate) fn map_string<T: ReadTxn>(map: &MapRef, transaction: &T, key: &str) -> Option<String> {
    match map.get(transaction, key)? {
        Out::Any(Any::String(value)) => Some(value.to_string()),
        _ => None,
    }
}

fn map_number<T: ReadTxn>(map: &MapRef, transaction: &T, key: &str) -> Option<i64> {
    match map.get(transaction, key)? {
        Out::Any(Any::Number(Number::Int(value))) => Some(value),
        Out::Any(Any::Number(Number::Float(value))) if value.fract() == 0.0 => Some(value as i64),
        _ => None,
    }
}

/// The last `update_id` read (0 before the first read) and the value extracted from it.
type Cached<T> = (i64, T);

#[derive(Default)]
pub(crate) struct ArticleCache {
    index: Cached<Vec<ArticleSummary>>,
    /// Lowercased bodies keyed by article ID.
    bodies: HashMap<String, Cached<String>>,
}

#[derive(Debug, Error)]
#[error("failed to read document {doc_id}: {source}")]
pub(crate) struct SearchError {
    pub doc_id: String,
    pub source: SyncError,
}

/// Returns the articles whose title or body contains `query`, ignoring case.
pub(crate) async fn search(
    sync: &SyncService,
    query: &str,
) -> Result<Vec<ArticleSummary>, SearchError> {
    let query = query.to_lowercase();
    let mut cache = sync.article_cache().lock().await;
    let ArticleCache { index, bodies } = &mut *cache;
    let latest = sync
        .latest_update_ids()
        .await
        .map_err(|source| SearchError {
            doc_id: ARTICLE_INDEX_ID.to_owned(),
            source,
        })?;
    refresh(sync, ARTICLE_INDEX_ID, &latest, index, |doc| {
        sorted_summaries(index_entries(doc))
    })
    .await?;

    let mut matches = Vec::new();
    for article in &index.1 {
        let body = bodies.entry(article.id.clone()).or_default();
        refresh(sync, &article.id, &latest, body, |doc| {
            let transaction = doc.transact();
            transaction
                .get_text("body")
                .map(|text| text.get_string(&transaction).to_lowercase())
                .unwrap_or_default()
        })
        .await?;
        if article.title.to_lowercase().contains(&query) || body.1.contains(&query) {
            matches.push(article.clone());
        }
    }
    Ok(matches)
}

/// Reads the document again only when it has changed since it was cached.
async fn refresh<T>(
    sync: &SyncService,
    doc_id: &str,
    latest: &HashMap<String, i64>,
    cached: &mut Cached<T>,
    extract: impl FnOnce(&Doc) -> T,
) -> Result<(), SearchError> {
    if latest
        .get(doc_id)
        .is_some_and(|&update_id| update_id != cached.0)
    {
        let (doc, update_id) = sync
            .read_document(doc_id)
            .await
            .map_err(|source| SearchError {
                doc_id: doc_id.to_owned(),
                source,
            })?;
        *cached = (update_id, extract(&doc));
    }
    Ok(())
}

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(search_articles))
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
struct SearchArticlesQuery {
    /// Term matched against article titles and bodies, ignoring case.
    query: String,
}

#[derive(Debug, Serialize, ToSchema)]
struct SearchArticlesResponse {
    article_ids: Vec<String>,
}

#[utoipa::path(
    get,
    path = "/articles/search",
    params(SearchArticlesQuery),
    responses(
        (status = 200, description = "Matching articles, oldest first", body = SearchArticlesResponse),
        (status = 500, description = "Search failed", body = ErrorResponse),
        (status = 503, description = "Synchronization is not configured", body = ErrorResponse)
    )
)]
async fn search_articles(
    State(state): State<AppState>,
    Query(params): Query<SearchArticlesQuery>,
) -> Result<Json<SearchArticlesResponse>, AppError> {
    let sync = state.sync.ok_or(AppError::SyncUnavailable)?;
    let query = params.query.trim();
    let articles = if query.is_empty() {
        Vec::new()
    } else {
        search(&sync, query)
            .await
            .map_err(|error| AppError::Internal(error.to_string()))?
    };
    Ok(Json(SearchArticlesResponse {
        article_ids: articles.into_iter().map(|article| article.id).collect(),
    }))
}
