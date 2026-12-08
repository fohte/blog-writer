use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use sqlx::AnyPool;
use yrs::{Any, Map, MapRef, OffsetKind, Out, ReadTxn, Transact};

use crate::{
    local_file_sync::sha256_hex,
    safe_fetch::SafeFetchService,
    source_bodies::{self, SourceBodyFetchError},
    source_quote::quote_exists,
    sync::{DocumentMutationError, SyncService},
};

use super::{ARTICLE_INDEX_ID, writer};
use writer::McpWriteError;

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
    validate_input(&params)?;

    let request_key = request_key(&params.request_id);
    let source_id = format!("mcp-source-{request_key}");
    let preflight = check_article_and_retry(sync, &params.id, &request_key).await?;
    if let Some(output) = preflight {
        return Ok(output);
    }

    let fetched = source_bodies::fetch_source_body(safe_fetch, &params.url).await;
    if matches!(fetched, Err(SourceBodyFetchError::ExtractionTask)) {
        return Err(McpWriteError::SourceExtractionFailed);
    }
    let body = fetched.as_ref().ok().map(|result| result.body.clone());
    let mut body_inserted = false;
    if let Some(body) = &body {
        let pool = pool.ok_or(McpWriteError::SourceBodyStorageUnavailable)?;
        body_inserted = source_bodies::store_body_if_absent(pool, &source_id, &params.id, body)
            .await
            .map_err(McpWriteError::SourceBodyStorage)?;
    }

    let article_id = params.id.clone();
    let input_url = params.url.clone();
    let title = params.title.clone();
    let summary = params.summary.clone();
    let key_points = params.key_points;
    let output_source_id = source_id.clone();
    let request_record_key = request_key.clone();
    let body_for_mutation = body.clone();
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

                let added_at = now_iso_8601();
                let status = match &fetched {
                    Ok(_) => "ready",
                    Err(error) if error.requires_login() => "loginRequired",
                    Err(_) => "unavailable",
                };
                let sources = article_doc.get_or_insert_map("sources");
                let source = sources.insert(
                    &mut article_doc.transact_mut(),
                    output_source_id.as_str(),
                    yrs::MapPrelim::default(),
                );
                source.insert(&mut article_doc.transact_mut(), "kind", "url");
                source.insert(&mut article_doc.transact_mut(), "title", title.as_str());
                source.insert(&mut article_doc.transact_mut(), "url", input_url.as_str());
                source.insert(&mut article_doc.transact_mut(), "status", status);
                source.insert(&mut article_doc.transact_mut(), "summary", summary.as_str());
                source.insert(
                    &mut article_doc.transact_mut(),
                    "addedAt",
                    added_at.as_str(),
                );
                if status == "ready" {
                    source.insert(
                        &mut article_doc.transact_mut(),
                        "checkedAt",
                        added_at.as_str(),
                    );
                }

                let mut skipped_findings = Vec::new();
                let findings = article_doc.get_or_insert_map("findings");
                for (index, key_point) in key_points.iter().enumerate() {
                    let reason = match body_for_mutation.as_deref() {
                        Some(body) if quote_exists(body, &key_point.quote) => {
                            let finding_id = format!("mcp-finding-{request_record_key}-{index}");
                            let finding = findings.insert(
                                &mut article_doc.transact_mut(),
                                finding_id.as_str(),
                                yrs::MapPrelim::default(),
                            );
                            finding.insert(
                                &mut article_doc.transact_mut(),
                                "sourceId",
                                output_source_id.as_str(),
                            );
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
                            continue;
                        }
                        Some(_) => "quote_not_found",
                        None if fetched
                            .as_ref()
                            .is_err_and(SourceBodyFetchError::requires_login) =>
                        {
                            "login_required"
                        }
                        None => "source_body_unavailable",
                    };
                    skipped_findings.push(SkippedFinding {
                        index,
                        text: key_point.text.clone(),
                        quote: key_point.quote.clone(),
                        reason: reason.to_owned(),
                    });
                }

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

                let now = now_millis();
                let previous_updated_at = match article_entry.get(&index.transact(), "updatedAt") {
                    Some(Out::Any(Any::Number(yrs::Number::Int(value)))) => Some(value),
                    Some(Out::Any(Any::Number(yrs::Number::Float(value)))) if value.is_finite() => {
                        Some(value as i64)
                    }
                    _ => None,
                };
                let updated_at =
                    previous_updated_at.map_or(now, |previous| now.max(previous.saturating_add(1)));
                article_entry.insert(&mut index.transact_mut(), "updatedAt", updated_at as f64);
                Ok(output)
            },
        )
        .await;

    match mutation.map_err(map_mutation_error) {
        Ok(output) => Ok(output),
        Err(error) => {
            if body_inserted
                && let (Some(pool), Some(body)) = (pool, body.as_deref())
                && let Err(storage_error) =
                    source_bodies::delete_body_if_unchanged(pool, &source_id, &params.id, body)
                        .await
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
    .map_err(map_mutation_error)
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

fn active_article(index: &yrs::Doc, article_id: &str) -> Result<MapRef, McpWriteError> {
    let transaction = index.transact();
    transaction
        .get_map("articles")
        .and_then(|articles| articles.get(&transaction, article_id))
        .and_then(|value| MapRef::try_from(value).ok())
        .filter(|article| article.get(&transaction, "trashedAt").is_none())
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

fn request_key(request_id: &str) -> String {
    sha256_hex(format!("blog-writer:mcp:add-source:{request_id}").as_bytes())
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duration| {
            duration.as_millis().min(i64::MAX as u128) as i64
        })
}

fn now_iso_8601() -> String {
    let millis = now_millis();
    let seconds = millis.div_euclid(1000);
    let days = seconds.div_euclid(86_400);
    let day_seconds = seconds.rem_euclid(86_400);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 }.div_euclid(146_097);
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let mut year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = month_prime + if month_prime < 10 { 3 } else { -9 };
    year += i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        day_seconds / 3_600,
        day_seconds % 3_600 / 60,
        day_seconds % 60,
        millis.rem_euclid(1_000)
    )
}

fn map_mutation_error(error: DocumentMutationError<McpWriteError>) -> McpWriteError {
    match error {
        DocumentMutationError::Mutation(error) => error,
        DocumentMutationError::Sync(error) => McpWriteError::Sync(error),
    }
}
