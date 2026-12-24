use schemars::JsonSchema;
use serde::Serialize;
use std::cmp::Ordering;
use thiserror::Error;
use yrs::{
    Any, Doc, GetString, Map, MapRef, Number, OffsetKind, Options, Out, ReadTxn, StickyIndex,
    Transact, Update, updates::decoder::Decode,
};

use super::headings::{Heading, derive_headings, find_heading};
use super::{ARTICLE_INDEX_ID, DEFAULT_ARTICLE_TITLE};
use crate::{
    local_file_sync::sha256_hex,
    sync::{SyncError, SyncService},
};

#[derive(Debug, Error)]
pub(super) enum McpReadError {
    #[error("input must not be empty")]
    InvalidInput(&'static str),
    #[error("article not found")]
    NotFound,
    #[error(transparent)]
    Sync(#[from] SyncError),
    #[error(transparent)]
    Decode(#[from] yrs::encoding::read::Error),
    #[error(transparent)]
    Update(#[from] yrs::error::UpdateError),
    #[error("failed to read article {article_id}: {source}")]
    ArticleRead {
        article_id: String,
        #[source]
        source: Box<McpReadError>,
    },
}

impl McpReadError {
    fn with_article_id(self, article_id: impl Into<String>) -> Self {
        match self {
            error @ (Self::Sync(_) | Self::Decode(_) | Self::Update(_)) => Self::ArticleRead {
                article_id: article_id.into(),
                source: Box::new(error),
            },
            other => other,
        }
    }
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(super) struct ArticleSummary {
    pub id: String,
    pub title: String,
    pub created_at: i64,
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(super) struct BodyContent {
    pub body: String,
    pub revision: String,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(super) struct ArticleDetail {
    pub id: String,
    pub title: String,
    pub premise: Premise,
    pub headings: Vec<Heading>,
    pub memos: Vec<Memo>,
    pub sources: Vec<Source>,
    pub findings: Vec<Finding>,
    pub proposals: Vec<Proposal>,
    pub title_proposals: Vec<Proposal>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(super) struct Proposal {
    pub id: String,
    pub original: String,
    pub replacement: String,
    pub note: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(super) struct Premise {
    pub audience: Option<String>,
    pub purpose: Option<String>,
    pub claim: Option<String>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(super) struct Memo {
    pub id: String,
    pub text: String,
    pub order: f64,
    pub state: String,
    pub heading: Option<String>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(super) struct Source {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub url: Option<String>,
    pub file_name: Option<String>,
    pub checked_at: Option<String>,
    pub published_at: Option<String>,
    pub status: String,
    pub summary: String,
    pub added_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(super) struct Finding {
    pub id: String,
    pub source_id: String,
    pub researched_heading: Option<String>,
    pub text: String,
    pub quote: String,
}

pub(super) async fn list_articles(
    sync: &SyncService,
    query: Option<&str>,
) -> Result<Vec<ArticleSummary>, McpReadError> {
    let mut summaries = read_index(sync).await?;
    summaries.sort_by(|left, right| {
        left.created_at
            .cmp(&right.created_at)
            .then_with(|| left.id.cmp(&right.id))
    });

    let Some(query) = query.filter(|query| !query.is_empty()) else {
        return Ok(summaries);
    };
    let query = query.to_lowercase();
    let mut matches = Vec::new();
    for article in summaries {
        let body = read_body_text(sync, &article.id).await?;
        if article.title.to_lowercase().contains(&query) || body.to_lowercase().contains(&query) {
            matches.push(article);
        }
    }
    Ok(matches)
}

pub(super) async fn get_body(
    sync: &SyncService,
    article_id: &str,
) -> Result<BodyContent, McpReadError> {
    let article_id = validate_article_id(article_id)?;
    let _ = read_article_index_entry(sync, article_id).await?;
    let body = read_body_text(sync, article_id).await?;
    Ok(BodyContent {
        revision: sha256_hex(body.as_bytes()),
        body,
    })
}

pub(super) async fn get_article(
    sync: &SyncService,
    article_id: &str,
) -> Result<ArticleDetail, McpReadError> {
    let article_id = validate_article_id(article_id)?;
    let summary = read_article_index_entry(sync, article_id).await?;
    let document = sync
        .open_document(article_id.to_owned())
        .await
        .map_err(|error| McpReadError::Sync(error).with_article_id(article_id))?;
    let doc = decode_document(&document.encode_state().await, OffsetKind::Utf16)
        .map_err(|error| error.with_article_id(article_id))?;
    let transaction = doc.transact();
    let body = read_body_text_from(&transaction);
    let headings = derive_headings(&body);

    Ok(ArticleDetail {
        id: summary.id,
        title: summary.title,
        premise: read_premise(&transaction),
        memos: read_memos(&transaction, &headings),
        sources: read_sources(&transaction),
        findings: read_findings(&transaction),
        proposals: read_proposals(&transaction, "proposals"),
        title_proposals: read_proposals(&transaction, "titleProposals"),
        headings,
    })
}

async fn read_index(sync: &SyncService) -> Result<Vec<ArticleSummary>, McpReadError> {
    let document = sync
        .open_document(ARTICLE_INDEX_ID.to_owned())
        .await
        .map_err(|error| McpReadError::Sync(error).with_article_id(ARTICLE_INDEX_ID))?;
    let doc = decode_document(&document.encode_state().await, OffsetKind::Bytes)
        .map_err(|error| error.with_article_id(ARTICLE_INDEX_ID))?;
    let transaction = doc.transact();
    let Some(articles) = transaction.get_map("articles") else {
        return Ok(Vec::new());
    };
    Ok(articles
        .iter(&transaction)
        .filter_map(|(id, value)| {
            let entry = MapRef::try_from(value).ok()?;
            if entry.get(&transaction, "trashedAt").is_some() {
                return None;
            }
            Some(ArticleSummary {
                id: id.to_string(),
                title: map_string(&entry, &transaction, "title")
                    .unwrap_or_else(|| DEFAULT_ARTICLE_TITLE.to_owned()),
                created_at: map_number(&entry, &transaction, "createdAt").unwrap_or_default(),
                updated_at: map_number(&entry, &transaction, "updatedAt"),
            })
        })
        .collect())
}

async fn read_article_index_entry(
    sync: &SyncService,
    article_id: &str,
) -> Result<ArticleSummary, McpReadError> {
    read_index(sync)
        .await?
        .into_iter()
        .find(|article| article.id == article_id)
        .ok_or(McpReadError::NotFound)
}

async fn read_body_text(sync: &SyncService, article_id: &str) -> Result<String, McpReadError> {
    let document = sync
        .open_document(article_id.to_owned())
        .await
        .map_err(|error| McpReadError::Sync(error).with_article_id(article_id))?;
    let doc = decode_document(&document.encode_state().await, OffsetKind::Utf16)
        .map_err(|error| error.with_article_id(article_id))?;
    let transaction = doc.transact();
    Ok(read_body_text_from(&transaction))
}

fn read_body_text_from<T: ReadTxn>(transaction: &T) -> String {
    transaction
        .get_text("body")
        .map(|text| text.get_string(transaction))
        .unwrap_or_default()
}

fn validate_article_id(article_id: &str) -> Result<&str, McpReadError> {
    if article_id.trim().is_empty() {
        Err(McpReadError::InvalidInput("article id must not be empty"))
    } else {
        Ok(article_id)
    }
}

fn decode_document(bytes: &[u8], offset_kind: OffsetKind) -> Result<Doc, McpReadError> {
    let doc = Doc::with_options(Options {
        offset_kind,
        ..Options::default()
    });
    doc.transact_mut().apply_update(Update::decode_v1(bytes)?)?;
    Ok(doc)
}

fn read_premise<T: ReadTxn>(transaction: &T) -> Premise {
    let Some(premise) = transaction.get_map("premise") else {
        return Premise {
            audience: None,
            purpose: None,
            claim: None,
        };
    };
    Premise {
        audience: map_string(&premise, transaction, "audience"),
        purpose: map_string(&premise, transaction, "purpose"),
        claim: map_string(&premise, transaction, "claim"),
    }
}

fn read_memos<T: ReadTxn>(transaction: &T, headings: &[Heading]) -> Vec<Memo> {
    let Some(memos) = transaction.get_map("memos") else {
        return Vec::new();
    };
    let body = transaction.get_text("body");
    let snapshot = transaction.snapshot();
    let mut result = memos
        .iter(transaction)
        .filter_map(|(id, value)| {
            let memo = MapRef::try_from(value).ok()?;
            let adopted = body
                .as_ref()
                .and_then(|body| adopted_heading(&memo, transaction, body, headings, &snapshot));
            Some((id.to_string(), memo, adopted))
        })
        .map(|(id, memo, adopted)| read_memo(id, memo, transaction, adopted))
        .collect::<Vec<_>>();
    result.sort_by(|left, right| {
        left.order
            .partial_cmp(&right.order)
            .unwrap_or(Ordering::Equal)
            .then_with(|| left.id.cmp(&right.id))
    });
    result
}

fn read_memo<T: ReadTxn>(
    id: String,
    memo: MapRef,
    transaction: &T,
    adopted_heading: Option<String>,
) -> Memo {
    let dismissed = map_bool(&memo, transaction, "dismissed").unwrap_or(false);
    let (state, heading) = if dismissed {
        ("dismissed".to_owned(), None)
    } else if let Some(heading) = adopted_heading {
        ("adopted".to_owned(), Some(heading))
    } else {
        ("unorganized".to_owned(), None)
    };
    Memo {
        id,
        text: map_string(&memo, transaction, "text").unwrap_or_default(),
        order: map_float(&memo, transaction, "order").unwrap_or_default(),
        state,
        heading,
    }
}

fn adopted_heading<T: ReadTxn>(
    memo: &MapRef,
    transaction: &T,
    body: &yrs::TextRef,
    headings: &[Heading],
    snapshot: &yrs::Snapshot,
) -> Option<String> {
    let relative = match memo.get(transaction, "adoptedTo")? {
        Out::Any(value @ Any::Map(_)) => serde_json::to_value(value).ok()?,
        _ => return None,
    };
    let index: StickyIndex = serde_json::from_value(relative).ok()?;
    if index
        .id()
        .is_some_and(|id| snapshot.delete_set.contains(id))
    {
        return None;
    }
    let offset = index.get_offset(transaction)?;
    let body_branch: &yrs::branch::Branch = body.as_ref();
    if offset.branch != yrs::branch::BranchPtr::from(body_branch) {
        return None;
    }
    let marker = offset.index.checked_sub(1)?;
    find_heading(headings, marker).map(|heading| heading.text.clone())
}

fn read_sources<T: ReadTxn>(transaction: &T) -> Vec<Source> {
    let Some(sources) = transaction.get_map("sources") else {
        return Vec::new();
    };
    let mut result = sources
        .iter(transaction)
        .filter_map(|(id, value)| {
            let source = MapRef::try_from(value).ok()?;
            let kind = match map_string(&source, transaction, "kind").as_deref() {
                Some("file") => "file",
                Some("pasted") => "pasted",
                _ => "url",
            };
            let status = match map_string(&source, transaction, "status").as_deref() {
                Some("unavailable") => "unavailable",
                Some("loginRequired") => "loginRequired",
                Some("analysisFailed") => "analysisFailed",
                _ => "ready",
            };
            Some(Source {
                id: id.to_string(),
                kind: kind.to_owned(),
                title: map_string(&source, transaction, "title").unwrap_or_default(),
                url: map_string(&source, transaction, "url"),
                file_name: map_string(&source, transaction, "fileName"),
                checked_at: map_string(&source, transaction, "checkedAt"),
                published_at: map_string(&source, transaction, "publishedAt"),
                status: status.to_owned(),
                summary: map_string(&source, transaction, "summary").unwrap_or_default(),
                added_at: map_string(&source, transaction, "addedAt"),
            })
        })
        .collect::<Vec<_>>();
    result.sort_by(|left, right| left.title.cmp(&right.title));
    result
}

fn read_findings<T: ReadTxn>(transaction: &T) -> Vec<Finding> {
    let Some(findings) = transaction.get_map("findings") else {
        return Vec::new();
    };
    findings
        .iter(transaction)
        .filter_map(|(id, value)| {
            let finding = MapRef::try_from(value).ok()?;
            Some(Finding {
                id: id.to_string(),
                source_id: map_string(&finding, transaction, "sourceId").unwrap_or_default(),
                researched_heading: map_string(&finding, transaction, "researchedHeading"),
                text: map_string(&finding, transaction, "text").unwrap_or_default(),
                quote: map_string(&finding, transaction, "quote").unwrap_or_default(),
            })
        })
        .collect()
}

fn read_proposals<T: ReadTxn>(transaction: &T, map_name: &str) -> Vec<Proposal> {
    let Some(proposals) = transaction.get_map(map_name) else {
        return Vec::new();
    };
    let mut result = proposals
        .iter(transaction)
        .filter_map(|(id, value)| {
            let proposal = MapRef::try_from(value).ok()?;
            let status = map_string(&proposal, transaction, "status")?;
            if !matches!(status.as_str(), "pending" | "accepted" | "rejected") {
                return None;
            }
            Some(Proposal {
                id: id.to_string(),
                original: map_string(&proposal, transaction, "original")?,
                replacement: map_string(&proposal, transaction, "replacement")?,
                note: map_string(&proposal, transaction, "note")?,
                status,
            })
        })
        .collect::<Vec<_>>();
    result.sort_by(|left, right| left.id.cmp(&right.id));
    result
}

fn map_string<T: ReadTxn>(map: &MapRef, transaction: &T, key: &str) -> Option<String> {
    match map.get(transaction, key)? {
        Out::Any(Any::String(value)) => Some(value.to_string()),
        _ => None,
    }
}

fn map_bool<T: ReadTxn>(map: &MapRef, transaction: &T, key: &str) -> Option<bool> {
    match map.get(transaction, key)? {
        Out::Any(Any::Bool(value)) => Some(value),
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

fn map_float<T: ReadTxn>(map: &MapRef, transaction: &T, key: &str) -> Option<f64> {
    match map.get(transaction, key)? {
        Out::Any(Any::Number(Number::Int(value))) => Some(value as f64),
        Out::Any(Any::Number(Number::Float(value))) if value.is_finite() => Some(value),
        _ => None,
    }
}
