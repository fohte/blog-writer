use std::collections::HashMap;

use axum::{
    Json,
    extract::{Query, State},
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::sync::MutexGuard;
use utoipa::{IntoParams, ToSchema};
use utoipa_axum::{router::OpenApiRouter, routes};
use yrs::{Any, Doc, Map, MapRef, Number, Out, ReadTxn, Transact};

use crate::{
    app::AppState,
    error::{AppError, ErrorResponse},
    sync::{SyncError, SyncService},
};

mod summary;
#[cfg(test)]
mod tests;

use summary::{ArticleContent, ArticleCounts};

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
pub(crate) fn sorted_summaries(mut entries: Vec<ArticleIndexEntry>) -> Vec<ArticleSummary> {
    sort_entries(&mut entries);
    entries.into_iter().map(|entry| entry.summary).collect()
}

fn sort_entries(entries: &mut [ArticleIndexEntry]) {
    entries.sort_by(|left, right| {
        let (left, right) = (&left.summary, &right.summary);
        left.created_at
            .cmp(&right.created_at)
            .then_with(|| left.id.cmp(&right.id))
    });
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
    index: Cached<Vec<ArticleIndexEntry>>,
    /// Keyed by article ID.
    contents: HashMap<String, Cached<ArticleContent>>,
}

impl ArticleCache {
    /// The listed articles in index order, with what was read from their documents.
    fn articles(&self) -> impl Iterator<Item = (&ArticleIndexEntry, &ArticleContent)> {
        self.index
            .1
            .iter()
            .filter_map(|entry| Some((entry, &self.contents.get(&entry.summary.id)?.1)))
    }
}

#[derive(Debug, Error)]
#[error("failed to read document {doc_id}: {source}")]
pub(crate) struct ArticleReadError {
    pub doc_id: String,
    pub source: SyncError,
}

/// Returns the locked cache, with the index and every listed article brought up to date.
async fn refreshed_cache(
    sync: &SyncService,
) -> Result<MutexGuard<'_, ArticleCache>, ArticleReadError> {
    let mut cache = sync.article_cache().lock().await;
    let ArticleCache { index, contents } = &mut *cache;
    let latest = sync
        .latest_update_ids()
        .await
        .map_err(|source| ArticleReadError {
            doc_id: ARTICLE_INDEX_ID.to_owned(),
            source,
        })?;
    refresh(sync, ARTICLE_INDEX_ID, &latest, index, |doc| {
        let mut entries = index_entries(doc);
        sort_entries(&mut entries);
        entries
    })
    .await?;
    for entry in &index.1 {
        let id = &entry.summary.id;
        let content = contents.entry(id.clone()).or_default();
        refresh(sync, id, &latest, content, ArticleContent::read).await?;
    }
    Ok(cache)
}

/// Returns the articles whose title or body contains `query`, ignoring case.
pub(crate) async fn search(
    sync: &SyncService,
    query: &str,
) -> Result<Vec<ArticleSummary>, ArticleReadError> {
    let query = query.to_lowercase();
    Ok(refreshed_cache(sync)
        .await?
        .articles()
        .filter(|(entry, content)| {
            entry.summary.title.to_lowercase().contains(&query)
                || content.lowercased_body.contains(&query)
        })
        .map(|(entry, _)| entry.summary.clone())
        .collect())
}

/// Returns the counts shown in the article list, for every listed article.
async fn summarize(sync: &SyncService) -> Result<Vec<ArticleCounts>, ArticleReadError> {
    Ok(refreshed_cache(sync)
        .await?
        .articles()
        .map(|(entry, content)| {
            content.counts(
                &entry.summary.id,
                &entry.summary.title,
                entry.export_slug.as_deref().unwrap_or_default(),
            )
        })
        .collect())
}

/// Reads the document again only when it has changed since it was cached.
async fn refresh<T>(
    sync: &SyncService,
    doc_id: &str,
    latest: &HashMap<String, i64>,
    cached: &mut Cached<T>,
    extract: impl FnOnce(&Doc) -> T,
) -> Result<(), ArticleReadError> {
    if latest
        .get(doc_id)
        .is_some_and(|&update_id| update_id != cached.0)
    {
        let (doc, update_id) =
            sync.read_document(doc_id)
                .await
                .map_err(|source| ArticleReadError {
                    doc_id: doc_id.to_owned(),
                    source,
                })?;
        *cached = (update_id, extract(&doc));
    }
    Ok(())
}

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(search_articles))
        .routes(routes!(summarize_articles))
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

#[derive(Debug, Serialize, ToSchema)]
struct ArticleSummariesResponse {
    articles: Vec<ArticleCounts>,
}

#[utoipa::path(
    get,
    path = "/articles/summaries",
    responses(
        (status = 200, description = "Counts for each article, oldest first", body = ArticleSummariesResponse),
        (status = 500, description = "Reading articles failed", body = ErrorResponse),
        (status = 503, description = "Synchronization is not configured", body = ErrorResponse)
    )
)]
async fn summarize_articles(
    State(state): State<AppState>,
) -> Result<Json<ArticleSummariesResponse>, AppError> {
    let sync = state.sync.ok_or(AppError::SyncUnavailable)?;
    let articles = summarize(&sync)
        .await
        .map_err(|error| AppError::Internal(error.to_string()))?;
    Ok(Json(ArticleSummariesResponse { articles }))
}
