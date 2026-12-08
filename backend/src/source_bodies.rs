pub(crate) mod extractor;
mod file_handler;
mod file_import;
mod handler;
mod router;
mod storage;

pub use router::router;

use crate::safe_fetch::{SafeFetchError, SafeFetchService};

pub(crate) struct FetchedSourceBody {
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

    let final_url = response.final_url.to_string();
    let html = crate::html::decode_html(&response.body, response.content_type.as_deref());
    let extracted = tokio::task::spawn_blocking(move || extractor::extract(&html, &final_url))
        .await
        .map_err(|_| SourceBodyFetchError::ExtractionTask)?
        .map_err(|_| SourceBodyFetchError::Unreadable)?;

    Ok(FetchedSourceBody {
        body: extracted.body,
    })
}

#[derive(Debug)]
pub(crate) enum SourceBodyFetchError {
    Fetch(SafeFetchError),
    NotHtml,
    Unreadable,
    ExtractionTask,
}

impl SourceBodyFetchError {
    pub(crate) fn requires_login(&self) -> bool {
        matches!(self, Self::Fetch(error) if error.requires_login())
    }
}

pub(crate) async fn store_body_if_absent(
    pool: &sqlx::AnyPool,
    source_id: &str,
    article_id: &str,
    body: &str,
) -> Result<bool, sqlx::Error> {
    storage::upsert_if_unchanged(pool, source_id, article_id, None, body).await
}

pub(crate) async fn delete_body_if_unchanged(
    pool: &sqlx::AnyPool,
    source_id: &str,
    article_id: &str,
    body: &str,
) -> Result<bool, sqlx::Error> {
    storage::restore_if_unchanged(pool, source_id, article_id, body, None).await
}

const MAX_LLM_BODY_CHARACTERS: usize = 10_000;

pub(crate) fn limit_body_for_llm(body: &str) -> String {
    body.chars().take(MAX_LLM_BODY_CHARACTERS).collect()
}
