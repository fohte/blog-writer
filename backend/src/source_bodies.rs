pub(crate) mod extractor;
mod file_handler;
mod file_import;
mod handler;
mod router;
mod storage;

pub use router::router;

use crate::safe_fetch::{SafeFetchError, SafeFetchService};

pub(crate) struct FetchedSourceBody {
    pub title: String,
    pub published_at: Option<String>,
    pub final_url: reqwest::Url,
    pub body: String,
}

pub(crate) async fn fetch_source_body(
    safe_fetch: &dyn SafeFetchService,
    url: &str,
) -> Result<FetchedSourceBody, SourceBodyFetchError> {
    let response = safe_fetch
        .fetch(url)
        .await
        .map_err(SourceBodyFetchError::Fetch)?;
    if !crate::html::is_html_content_type(response.content_type.as_deref()) {
        return Err(SourceBodyFetchError::NotHtml);
    }

    let final_url = response.final_url;
    let document_url = final_url.to_string();
    let html = crate::html::decode_html(&response.body, response.content_type.as_deref());
    let extracted = tokio::task::spawn_blocking(move || extractor::extract(&html, &document_url))
        .await
        .map_err(SourceBodyFetchError::ExtractionTask)?
        .map_err(|_| SourceBodyFetchError::Unreadable)?;

    Ok(FetchedSourceBody {
        title: extracted.title,
        published_at: extracted.published_at,
        final_url,
        body: extracted.body,
    })
}

#[derive(Debug)]
pub(crate) enum SourceBodyFetchError {
    Fetch(SafeFetchError),
    NotHtml,
    Unreadable,
    ExtractionTask(tokio::task::JoinError),
}

impl SourceBodyFetchError {
    pub(crate) fn requires_login(&self) -> bool {
        matches!(self, Self::Fetch(error) if error.requires_login())
    }
}

pub(crate) async fn replace_body(
    pool: &sqlx::AnyPool,
    source_id: &str,
    article_id: &str,
    body: &str,
) -> Result<(), sqlx::Error> {
    storage::upsert(pool, source_id, article_id, body).await
}

pub(crate) async fn remove_body(
    pool: &sqlx::AnyPool,
    source_id: &str,
    article_id: &str,
) -> Result<bool, sqlx::Error> {
    storage::delete(pool, source_id, article_id).await
}

const MAX_LLM_BODY_CHARACTERS: usize = 10_000;

pub(crate) fn limit_body_for_llm(body: &str) -> String {
    body.chars().take(MAX_LLM_BODY_CHARACTERS).collect()
}
