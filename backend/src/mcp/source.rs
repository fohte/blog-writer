use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use sqlx::AnyPool;
use yrs::{Any, Map, OffsetKind, Out, ReadTxn, Transact};

use crate::{
    safe_fetch::SafeFetchService,
    source_bodies::{self, SourceBodyFetchError},
    source_quote::{normalize_body, quote_exists_in_normalized_body},
    sync::SyncService,
};

use super::{
    ARTICLE_INDEX_ID,
    article::{active_article, bump_updated_at},
    timestamp,
    writer::{self, McpWriteError},
};

#[derive(Debug, Deserialize, JsonSchema)]
pub(super) struct AddSourceParams {
    #[schemars(description = "Article ID.")]
    id: String,
    #[schemars(description = "HTTP or HTTPS URL of the source.")]
    url: String,
    #[schemars(description = "Source title.")]
    title: String,
    #[schemars(description = "Short summary of the source.")]
    summary: String,
    #[schemars(description = "Key points and verbatim quotes that support them.")]
    key_points: Vec<KeyPoint>,
    #[schemars(description = "Stable request ID used to make retries idempotent.")]
    pub(super) request_id: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
struct KeyPoint {
    text: String,
    quote: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
pub(super) struct SkippedFinding {
    index: usize,
    text: String,
    quote: String,
    reason: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
pub(super) struct AddSourceOutput {
    pub source_id: String,
    pub skipped_findings: Vec<SkippedFinding>,
}

pub(super) async fn add_source(
    sync: &SyncService,
    safe_fetch: &dyn SafeFetchService,
    pool: Option<&AnyPool>,
    params: AddSourceParams,
) -> Result<AddSourceOutput, McpWriteError> {
    let article_id = params.id.clone();
    let result = add_source_inner(sync, safe_fetch, pool, params).await;
    if let Err(error) = &result
        && !matches!(
            error,
            McpWriteError::InvalidInput(_)
                | McpWriteError::NotFound
                | McpWriteError::SourceExtractionFailed(_)
        )
    {
        tracing::error!(article_id, error = ?error, "MCP source write failed");
    }
    result
}

async fn add_source_inner(
    sync: &SyncService,
    safe_fetch: &dyn SafeFetchService,
    pool: Option<&AnyPool>,
    params: AddSourceParams,
) -> Result<AddSourceOutput, McpWriteError> {
    validate_input(&params)?;

    let request_key = writer::request_key("add-source", &params.request_id);
    let source_id = format!("mcp-source-{request_key}");
    let preflight = check_article_and_retry(sync, &params.id, &request_key).await?;
    if let Some(output) = preflight {
        return Ok(output);
    }

    let fetched = match source_bodies::fetch_source_body(safe_fetch, &params.url).await {
        Err(SourceBodyFetchError::ExtractionTask(error)) => {
            tracing::error!(error = %error, "MCP source content extraction task failed");
            if let Some(pool) = pool
                && let Err(storage_error) =
                    source_bodies::remove_body(pool, &source_id, &params.id).await
            {
                tracing::error!(error = %storage_error, "failed to remove orphaned MCP source body");
            }
            return Err(McpWriteError::SourceExtractionFailed(error));
        }
        fetched => fetched,
    };
    if let Err(error) = &fetched {
        log_fetch_error(error);
    }
    let source_status = SourceStatus::from_fetch(&fetched);
    let body = fetched.as_ref().ok().map(|result| result.body.as_str());
    let pool = pool.ok_or(McpWriteError::SourceBodyStorageUnavailable)?;
    let body_written = if let Some(body) = body {
        source_bodies::replace_body(pool, &source_id, &params.id, body)
            .await
            .map_err(McpWriteError::SourceBodyStorage)?;
        true
    } else {
        source_bodies::remove_body(pool, &source_id, &params.id)
            .await
            .map_err(McpWriteError::SourceBodyStorage)?;
        false
    };
    let published_at = fetched
        .as_ref()
        .ok()
        .and_then(|result| result.published_at.clone());
    let quote_matches = match body {
        Some(body) => {
            let normalized_body = normalize_body(body);
            params
                .key_points
                .iter()
                .map(|key_point| {
                    quote_exists_in_normalized_body(&normalized_body, &key_point.quote)
                })
                .collect::<Vec<_>>()
        }
        None => vec![false; params.key_points.len()],
    };

    let article_id = params.id.clone();
    let input_url = params.url.clone();
    let title = params.title.clone();
    let summary = params.summary.clone();
    let key_points = params.key_points;
    let output_source_id = source_id.clone();
    let request_record_key = request_key.clone();
    let mutation = sync
        .mutate_documents(
            vec![
                (ARTICLE_INDEX_ID.to_owned(), OffsetKind::Bytes),
                (article_id.clone(), OffsetKind::Utf16),
            ],
            move |documents| {
                let index = document(documents, ARTICLE_INDEX_ID)?;
                let article_doc = document(documents, &article_id)?;
                let article_entry = active_article(index, &article_id)?;
                if let Some(output) = read_request_record(article_doc, &request_record_key)? {
                    return Ok(output);
                }

                insert_source(
                    article_doc,
                    &output_source_id,
                    &input_url,
                    &title,
                    published_at.as_deref(),
                    &summary,
                    source_status,
                );
                let skipped_findings = insert_findings(
                    article_doc,
                    &output_source_id,
                    &request_record_key,
                    &key_points,
                    &quote_matches,
                    source_status,
                );
                let output = AddSourceOutput {
                    source_id: output_source_id.clone(),
                    skipped_findings,
                };
                let encoded_output = serde_json::to_string(&output)
                    .map_err(|_| McpWriteError::InvalidRequestRecord)?;
                let request_records = article_doc.get_or_insert_map("mcpSourceRequests");
                request_records.insert(
                    &mut article_doc.transact_mut(),
                    request_record_key.as_str(),
                    Any::from(encoded_output),
                );
                bump_updated_at(index, &article_entry);
                Ok(output)
            },
        )
        .await;

    match mutation.map_err(writer::map_mutation_error) {
        Ok(output) => Ok(output),
        Err(error) => {
            if body_written
                && let Err(storage_error) =
                    source_bodies::remove_body(pool, &source_id, &params.id).await
            {
                tracing::error!(error = %storage_error, "failed to roll back uncommitted MCP source body");
            }
            Err(error)
        }
    }
}

fn validate_input(params: &AddSourceParams) -> Result<(), McpWriteError> {
    if params.id.trim().is_empty() {
        return Err(McpWriteError::InvalidInput("article id must not be empty"));
    }
    if params.title.trim().is_empty() {
        return Err(McpWriteError::InvalidInput(
            "source title must not be empty",
        ));
    }
    if params.request_id.trim().is_empty() {
        return Err(McpWriteError::InvalidInput("request_id must not be empty"));
    }
    let url = reqwest::Url::parse(&params.url)
        .map_err(|_| McpWriteError::InvalidInput("source URL must be a valid HTTP or HTTPS URL"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(McpWriteError::InvalidInput(
            "source URL must be a valid HTTP or HTTPS URL",
        ));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(McpWriteError::InvalidInput(
            "source URL must be a valid HTTP or HTTPS URL without credentials",
        ));
    }
    if params
        .key_points
        .iter()
        .any(|point| point.text.trim().is_empty() || point.quote.trim().is_empty())
    {
        return Err(McpWriteError::InvalidInput(
            "key points must contain non-empty text and quote values",
        ));
    }
    Ok(())
}

async fn check_article_and_retry(
    sync: &SyncService,
    article_id: &str,
    request_key: &str,
) -> Result<Option<AddSourceOutput>, McpWriteError> {
    sync.mutate_documents(
        vec![
            (ARTICLE_INDEX_ID.to_owned(), OffsetKind::Bytes),
            (article_id.to_owned(), OffsetKind::Utf16),
        ],
        |documents| {
            let index = document(documents, ARTICLE_INDEX_ID)?;
            let article_doc = document(documents, article_id)?;
            active_article(index, article_id)?;
            read_request_record(article_doc, request_key)
        },
    )
    .await
    .map_err(writer::map_mutation_error)
}

fn document<'a>(
    documents: &'a [(String, yrs::Doc)],
    id: &str,
) -> Result<&'a yrs::Doc, McpWriteError> {
    documents
        .iter()
        .find(|(document_id, _)| document_id == id)
        .map(|(_, doc)| doc)
        .ok_or(McpWriteError::NotFound)
}

fn read_request_record(
    article_doc: &yrs::Doc,
    request_key: &str,
) -> Result<Option<AddSourceOutput>, McpWriteError> {
    let transaction = article_doc.transact();
    let Some(record) = transaction
        .get_map("mcpSourceRequests")
        .and_then(|records| records.get(&transaction, request_key))
    else {
        return Ok(None);
    };
    let Out::Any(Any::String(record)) = record else {
        return Err(McpWriteError::InvalidRequestRecord);
    };
    serde_json::from_str(record.as_ref())
        .map(Some)
        .map_err(|_| McpWriteError::InvalidRequestRecord)
}

#[derive(Clone, Copy)]
enum SourceStatus {
    Ready,
    LoginRequired,
    Unavailable,
}

impl SourceStatus {
    fn from_fetch(
        fetched: &Result<source_bodies::FetchedSourceBody, SourceBodyFetchError>,
    ) -> Self {
        match fetched {
            Ok(_) => Self::Ready,
            Err(error) if error.requires_login() => Self::LoginRequired,
            Err(_) => Self::Unavailable,
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Ready => "ready",
            Self::LoginRequired => "loginRequired",
            Self::Unavailable => "unavailable",
        }
    }

    fn skipped_reason(self) -> &'static str {
        match self {
            Self::Ready => "quote_not_found",
            Self::LoginRequired => "login_required",
            Self::Unavailable => "source_body_unavailable",
        }
    }
}

fn insert_source(
    article_doc: &yrs::Doc,
    source_id: &str,
    url: &str,
    title: &str,
    published_at: Option<&str>,
    summary: &str,
    status: SourceStatus,
) {
    let added_at = timestamp::format_iso_8601(writer::now_millis());
    let sources = article_doc.get_or_insert_map("sources");
    let source = sources.insert(
        &mut article_doc.transact_mut(),
        source_id,
        yrs::MapPrelim::default(),
    );
    source.insert(&mut article_doc.transact_mut(), "kind", "url");
    source.insert(&mut article_doc.transact_mut(), "title", title);
    source.insert(&mut article_doc.transact_mut(), "url", url);
    if let Some(published_at) = published_at {
        source.insert(&mut article_doc.transact_mut(), "publishedAt", published_at);
    }
    source.insert(&mut article_doc.transact_mut(), "status", status.as_str());
    source.insert(&mut article_doc.transact_mut(), "summary", summary);
    source.insert(
        &mut article_doc.transact_mut(),
        "addedAt",
        added_at.as_str(),
    );
    if matches!(status, SourceStatus::Ready) {
        source.insert(
            &mut article_doc.transact_mut(),
            "checkedAt",
            added_at.as_str(),
        );
    }
}

fn insert_findings(
    article_doc: &yrs::Doc,
    source_id: &str,
    request_key: &str,
    key_points: &[KeyPoint],
    quote_matches: &[bool],
    status: SourceStatus,
) -> Vec<SkippedFinding> {
    let findings = article_doc.get_or_insert_map("findings");
    let mut skipped = Vec::new();
    for (index, key_point) in key_points.iter().enumerate() {
        if quote_matches.get(index).copied().unwrap_or(false) {
            let finding_id = format!("mcp-finding-{request_key}-{index}");
            let finding = findings.insert(
                &mut article_doc.transact_mut(),
                finding_id.as_str(),
                yrs::MapPrelim::default(),
            );
            finding.insert(&mut article_doc.transact_mut(), "sourceId", source_id);
            finding.insert(
                &mut article_doc.transact_mut(),
                "text",
                key_point.text.as_str(),
            );
            finding.insert(
                &mut article_doc.transact_mut(),
                "quote",
                key_point.quote.as_str(),
            );
        } else {
            skipped.push(SkippedFinding {
                index,
                text: key_point.text.clone(),
                quote: key_point.quote.clone(),
                reason: status.skipped_reason().to_owned(),
            });
        }
    }
    skipped
}

fn log_fetch_error(error: &SourceBodyFetchError) {
    match error {
        SourceBodyFetchError::Fetch(error) => {
            tracing::warn!(reason = error.code(), "MCP source URL fetch failed");
        }
        SourceBodyFetchError::NotHtml => {
            tracing::warn!(reason = "not_html", "MCP source URL fetch failed");
        }
        SourceBodyFetchError::Unreadable => {
            tracing::warn!(reason = "unreadable", "MCP source URL fetch failed");
        }
        SourceBodyFetchError::ExtractionTask(_) => {}
    }
}
