use std::{collections::HashMap, sync::Arc};

use serde::{Deserialize, Serialize};
use thiserror::Error;
use yrs::{
    Any, Doc, Map, MapRef, Number, Out, ReadTxn, Transact, Update, updates::decoder::Decode,
};

use crate::sync::{DocumentMutationError, SyncService};

const ARTICLE_INDEX_ID: &str = "article-index";
const ARTICLES_MAP: &str = "articles";
const PUBLICATION_KEY: &str = "publication";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct PublicationProgress {
    pub destination_id: String,
    pub pull_number: u64,
    pub pull_url: String,
    pub slug: String,
    pub date_to_apply: Option<String>,
    pub path: String,
    pub article_paths: Vec<String>,
    pub is_update: bool,
    pub source_sha: String,
    pub desired_content_sha256: String,
    pub started_at: i64,
    pub confirmed_commit: Option<String>,
    pub status: PublicationStatus,
    pub stage: PublicationStage,
    pub checks_done: usize,
    pub checks_total: usize,
    pub waiting_for_generated_commits: bool,
    pub failure: Option<PublicationFailure>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum PublicationStatus {
    Running,
    Failed,
    Published,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum PublicationStage {
    Reflection,
    CiWait,
    Merge,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct PublicationFailure {
    pub kind: PublicationFailureKind,
    pub details: String,
    pub paths: Vec<String>,
    pub checks: Vec<FailedCheck>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum PublicationFailureKind {
    CheckFailure,
    UnexpectedChanges,
    ArticleChanged,
    Conflict,
    PullClosed,
    MergeRejected,
    Timeout,
    GitHubConnection,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct FailedCheck {
    pub name: String,
    pub url: String,
}

#[derive(Debug, Error)]
pub(crate) enum PublicationStateError {
    #[error(transparent)]
    Sync(#[from] crate::sync::SyncError),
    #[error("invalid publication state in article-index")]
    InvalidState,
    #[error("article is missing from article-index")]
    ArticleMissing,
}

pub(super) async fn get(
    sync: &SyncService,
    article_id: &str,
) -> Result<Option<PublicationProgress>, PublicationStateError> {
    let document = sync.open_document(ARTICLE_INDEX_ID).await?;
    let doc = match decode_document(&document.encode_state().await) {
        Ok(doc) => doc,
        Err(PublicationStateError::InvalidState) => {
            tracing::warn!(article_id, "skipping invalid publication state");
            return Ok(None);
        }
        Err(error) => return Err(error),
    };
    let transaction = doc.transact();
    let Some(article) = article_map(&transaction, article_id) else {
        return Err(PublicationStateError::ArticleMissing);
    };
    let Some(value) = article.get(&transaction, PUBLICATION_KEY) else {
        return Ok(None);
    };
    let Out::Any(Any::Map(value)) = value else {
        tracing::warn!(
            article_id,
            "skipping publication state with an invalid shape"
        );
        return Ok(None);
    };
    Ok(parse_progress(article_id, Any::Map(value)))
}

pub(super) async fn all_running(
    sync: &SyncService,
) -> Result<Vec<(String, PublicationProgress)>, PublicationStateError> {
    let document = sync.open_document(ARTICLE_INDEX_ID).await?;
    let doc = match decode_document(&document.encode_state().await) {
        Ok(doc) => doc,
        Err(PublicationStateError::InvalidState) => {
            tracing::warn!("skipping publication recovery because article-index is invalid");
            return Ok(Vec::new());
        }
        Err(error) => return Err(error),
    };
    let transaction = doc.transact();
    let Some(articles) = transaction.get_map(ARTICLES_MAP) else {
        return Ok(Vec::new());
    };
    let mut running = Vec::new();
    for (article_id, entry) in articles.iter(&transaction) {
        let Ok(article) = MapRef::try_from(entry) else {
            continue;
        };
        let Some(value) = article.get(&transaction, PUBLICATION_KEY) else {
            continue;
        };
        let Out::Any(Any::Map(value)) = value else {
            tracing::warn!(
                article_id,
                "skipping publication state with an invalid shape"
            );
            continue;
        };
        let Some(progress) = parse_progress(article_id, Any::Map(value)) else {
            continue;
        };
        if progress.status == PublicationStatus::Running {
            running.push((article_id.to_owned(), progress));
        }
    }
    Ok(running)
}

fn parse_progress(article_id: &str, value: Any) -> Option<PublicationProgress> {
    let value = match serde_json::to_value(value) {
        Ok(value) => value,
        Err(error) => {
            tracing::warn!(article_id, %error, "skipping invalid publication state");
            return None;
        }
    };
    match serde_json::from_value(value) {
        Ok(progress) => Some(progress),
        Err(error) => {
            tracing::warn!(article_id, %error, "skipping invalid publication state");
            None
        }
    }
}

pub(super) async fn put(
    sync: &SyncService,
    article_id: &str,
    progress: &PublicationProgress,
) -> Result<(), PublicationStateError> {
    let article_id = article_id.to_owned();
    let publication = to_any(progress)?;
    sync.mutate_documents(
        vec![(ARTICLE_INDEX_ID.to_owned(), yrs::OffsetKind::Bytes)],
        move |documents| {
            let doc = &documents[0].1;
            let transaction = doc.transact();
            let Some(article) = article_map(&transaction, &article_id) else {
                return Err(PublicationStateError::ArticleMissing);
            };
            drop(transaction);
            article.try_update(&mut doc.transact_mut(), PUBLICATION_KEY, publication);
            Ok(())
        },
    )
    .await
    .map_err(|error| match error {
        DocumentMutationError::Mutation(error) => error,
        DocumentMutationError::Sync(error) => PublicationStateError::Sync(error),
    })
}

fn article_map<T: ReadTxn>(transaction: &T, article_id: &str) -> Option<MapRef> {
    transaction
        .get_map(ARTICLES_MAP)
        .and_then(|articles| articles.get(transaction, article_id))
        .and_then(|entry| MapRef::try_from(entry).ok())
}

fn decode_document(update: &[u8]) -> Result<Doc, PublicationStateError> {
    let doc = Doc::new();
    if !update.is_empty() {
        doc.transact_mut()
            .apply_update(
                Update::decode_v1(update).map_err(|_| PublicationStateError::InvalidState)?,
            )
            .map_err(|_| PublicationStateError::InvalidState)?;
    }
    Ok(doc)
}

fn to_any(progress: &PublicationProgress) -> Result<Any, PublicationStateError> {
    let value = serde_json::to_value(progress).map_err(|_| PublicationStateError::InvalidState)?;
    json_to_any(value)
}

fn json_to_any(value: serde_json::Value) -> Result<Any, PublicationStateError> {
    match value {
        serde_json::Value::Null => Ok(Any::Null),
        serde_json::Value::Bool(value) => Ok(Any::Bool(value)),
        serde_json::Value::Number(value) => {
            if let Some(value) = value.as_i64() {
                Ok(Any::Number(Number::Int(value)))
            } else if let Some(value) = value.as_u64() {
                Ok(Any::Number(match i64::try_from(value) {
                    Ok(value) => Number::Int(value),
                    Err(_) => Number::Float(value as f64),
                }))
            } else if let Some(value) = value.as_f64() {
                Ok(Any::Number(Number::Float(value)))
            } else {
                Err(PublicationStateError::InvalidState)
            }
        }
        serde_json::Value::String(value) => Ok(Any::from(value)),
        serde_json::Value::Array(values) => values
            .into_iter()
            .map(json_to_any)
            .collect::<Result<Vec<_>, _>>()
            .map(|values| Any::Array(Arc::from(values))),
        serde_json::Value::Object(values) => values
            .into_iter()
            .map(|(key, value)| Ok((key, json_to_any(value)?)))
            .collect::<Result<HashMap<_, _>, PublicationStateError>>()
            .map(|values| Any::Map(Arc::new(values))),
    }
}

#[cfg(test)]
mod tests {
    use std::error::Error;

    use yrs::{Any, Doc, Map, MapPrelim, ReadTxn, StateVector, Transact};

    use crate::{db, sync::SyncService};

    use super::{
        FailedCheck, PublicationFailure, PublicationFailureKind, PublicationProgress,
        PublicationStage, PublicationStatus, all_running, get, put,
    };

    type TestResult<T = ()> = Result<T, Box<dyn Error + Send + Sync>>;

    #[tokio::test]
    async fn saves_progress_as_a_nested_article_value_without_rewriting_equal_state() -> TestResult
    {
        let pool = db::initialize(Some("sqlite::memory:")).await?;
        let sync = SyncService::new(pool)?;
        let doc = Doc::new();
        let articles = doc.get_or_insert_map("articles");
        let article = articles.insert(
            &mut doc.transact_mut(),
            "article-example",
            MapPrelim::default(),
        );
        article.insert(&mut doc.transact_mut(), "createdAt", 1_i64);
        let update = doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default());
        sync.open_document("article-index")
            .await?
            .apply_update(&update)
            .await?;

        let progress = PublicationProgress {
            destination_id: "site-example".to_owned(),
            pull_number: 7,
            pull_url: "https://example.test/pull/7".to_owned(),
            slug: "example-article".to_owned(),
            date_to_apply: Some("2030-07-11T09:30:00+09:00".to_owned()),
            path: "posts/example-article.mdx".to_owned(),
            article_paths: vec!["posts/example-article.mdx".to_owned()],
            is_update: false,
            source_sha: "source-sha".to_owned(),
            desired_content_sha256: "content-hash".to_owned(),
            started_at: 1_900_000_000,
            confirmed_commit: None,
            status: PublicationStatus::Failed,
            stage: PublicationStage::CiWait,
            checks_done: 4,
            checks_total: 5,
            waiting_for_generated_commits: false,
            failure: Some(PublicationFailure {
                kind: PublicationFailureKind::CheckFailure,
                details: "a check failed".to_owned(),
                paths: Vec::new(),
                checks: vec![FailedCheck {
                    name: "verify".to_owned(),
                    url: "https://example.test/check/1".to_owned(),
                }],
            }),
        };

        put(&sync, "article-example", &progress).await?;
        let stored = get(&sync, "article-example").await?;
        assert_eq!(stored, Some(progress.clone()));

        let document = sync.open_document("article-index").await?;
        let before = document.encode_state().await;
        put(&sync, "article-example", &progress).await?;
        assert_eq!(document.encode_state().await, before);
        Ok(())
    }

    #[tokio::test]
    async fn get_skips_invalid_progress() -> TestResult {
        let pool = db::initialize(Some("sqlite::memory:")).await?;
        let sync = SyncService::new(pool)?;
        seed_articles(&sync, &["article-example"], Some("article-example")).await?;

        assert_eq!(get(&sync, "article-example").await?, None);
        Ok(())
    }

    #[tokio::test]
    async fn all_running_skips_invalid_progress_and_keeps_valid_progress() -> TestResult {
        let pool = db::initialize(Some("sqlite::memory:")).await?;
        let sync = SyncService::new(pool)?;
        seed_articles(
            &sync,
            &["article-invalid", "article-running"],
            Some("article-invalid"),
        )
        .await?;
        let progress = running_progress();
        put(&sync, "article-running", &progress).await?;

        assert_eq!(
            all_running(&sync).await?,
            vec![("article-running".to_owned(), progress)]
        );
        Ok(())
    }

    async fn seed_articles(
        sync: &SyncService,
        article_ids: &[&str],
        invalid_article_id: Option<&str>,
    ) -> TestResult {
        let doc = Doc::new();
        let articles = doc.get_or_insert_map("articles");
        let mut transaction = doc.transact_mut();
        for article_id in article_ids {
            let article = articles.insert(&mut transaction, *article_id, MapPrelim::default());
            article.insert(&mut transaction, "createdAt", 1_i64);
            if invalid_article_id == Some(*article_id) {
                let mut publication = serde_json::to_value(running_progress())?;
                publication
                    .as_object_mut()
                    .expect("publication progress serializes as a JSON object")
                    .remove("waiting_for_generated_commits");
                let Any::Map(publication) = super::json_to_any(publication)? else {
                    unreachable!("publication progress serializes as a JSON object");
                };
                article.insert(&mut transaction, "publication", Any::Map(publication));
            }
        }
        drop(transaction);
        let update = doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default());
        sync.open_document("article-index")
            .await?
            .apply_update(&update)
            .await?;
        Ok(())
    }

    fn running_progress() -> PublicationProgress {
        PublicationProgress {
            destination_id: "site-example".to_owned(),
            pull_number: 7,
            pull_url: "https://example.test/pull/7".to_owned(),
            slug: "example-article".to_owned(),
            date_to_apply: Some("2030-07-11T09:30:00+09:00".to_owned()),
            path: "posts/example-article.mdx".to_owned(),
            article_paths: vec!["posts/example-article.mdx".to_owned()],
            is_update: false,
            source_sha: "source-sha".to_owned(),
            desired_content_sha256: "content-hash".to_owned(),
            started_at: 1_900_000_000,
            confirmed_commit: None,
            status: PublicationStatus::Running,
            stage: PublicationStage::Reflection,
            checks_done: 0,
            checks_total: 0,
            waiting_for_generated_commits: false,
            failure: None,
        }
    }
}
