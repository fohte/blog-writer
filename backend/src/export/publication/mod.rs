pub(super) mod frontmatter;
mod pacing;
mod runner;
pub(super) mod state;

use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex as StdMutex, Weak},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use thiserror::Error;
use tokio::sync::{Mutex, OwnedMutexGuard};

use crate::{
    config::ExportDestination,
    export::{ExportError, ExportService},
    sync::SyncService,
};

use self::state::{PublicationProgress, PublicationStage, PublicationStatus};

#[derive(Clone)]
pub(crate) struct PublicationService {
    pub(super) inner: Arc<PublicationServiceInner>,
}

pub(super) struct PublicationServiceInner {
    pub(super) export: ExportService,
    pub(super) sync: SyncService,
    article_locks: Mutex<HashMap<String, Weak<Mutex<()>>>>,
    active_articles: StdMutex<HashSet<String>>,
    pub(super) timing: PublicationTiming,
}

#[derive(Debug, Clone, Copy)]
pub(super) struct PublicationTiming {
    pub poll_interval: Duration,
    pub timeout: Duration,
    pub connection_grace: Duration,
}

impl Default for PublicationTiming {
    fn default() -> Self {
        Self {
            poll_interval: Duration::from_secs(10),
            timeout: Duration::from_secs(60 * 60),
            connection_grace: Duration::from_secs(5 * 60),
        }
    }
}

#[derive(Debug, Error)]
pub(crate) enum PublicationStartError {
    #[error("publication is already running")]
    Running,
    #[error("invalid publication request")]
    InvalidInput,
    #[error("article file changed")]
    RemoteConflict,
    #[error("article path is occupied")]
    ArticlePathOccupied,
    #[error("publication state could not be saved")]
    State,
    #[error("publication service failed: {0}")]
    GitHub(String),
}

impl PublicationService {
    pub(crate) fn new(export: ExportService, sync: SyncService) -> Self {
        Self::with_timing(export, sync, PublicationTiming::default())
    }

    fn with_timing(export: ExportService, sync: SyncService, timing: PublicationTiming) -> Self {
        Self {
            inner: Arc::new(PublicationServiceInner {
                export,
                sync,
                article_locks: Mutex::new(HashMap::new()),
                active_articles: StdMutex::new(HashSet::new()),
                timing,
            }),
        }
    }

    pub(crate) async fn article_guard(&self, article_id: &str) -> OwnedMutexGuard<()> {
        let lock = {
            let mut locks = self.inner.article_locks.lock().await;
            locks.retain(|_, lock| lock.strong_count() > 0);
            if let Some(lock) = locks.get(article_id).and_then(Weak::upgrade) {
                lock
            } else {
                let lock = Arc::new(Mutex::new(()));
                locks.insert(article_id.to_owned(), Arc::downgrade(&lock));
                lock
            }
        };
        lock.lock_owned().await
    }

    pub(crate) async fn is_running(
        &self,
        article_id: &str,
    ) -> Result<bool, state::PublicationStateError> {
        match state::get(&self.inner.sync, article_id).await {
            Ok(progress) => {
                Ok(progress.is_some_and(|progress| progress.status == PublicationStatus::Running))
            }
            Err(state::PublicationStateError::ArticleMissing) => Ok(false),
            Err(error) => Err(error),
        }
    }

    pub(crate) async fn start_publication(
        &self,
        destination: &ExportDestination,
        article_id: &str,
        slug: &str,
        published_at: &str,
        source_sha: &str,
    ) -> Result<(), PublicationStartError> {
        let _guard = self.article_guard(article_id).await;
        match state::get(&self.inner.sync, article_id).await {
            Ok(Some(progress)) if progress.status == PublicationStatus::Running => {
                return Err(PublicationStartError::Running);
            }
            Ok(Some(_)) => {}
            Ok(None) => {}
            Err(state::PublicationStateError::ArticleMissing) => {
                return Err(PublicationStartError::InvalidInput);
            }
            Err(_) => return Err(PublicationStartError::State),
        }

        let prepared = self
            .inner
            .export
            .prepare_publication(destination, article_id, slug, published_at, source_sha)
            .await
            .map_err(map_preflight_error)?;
        let progress = PublicationProgress {
            destination_id: destination.id.clone(),
            pull_number: prepared.pull_number,
            pull_url: prepared.pull_url,
            slug: prepared.slug,
            published_at: published_at.to_owned(),
            date_to_apply: prepared.date_to_apply,
            path: prepared.path,
            article_paths: prepared.article_paths,
            is_update: prepared.is_update,
            source_sha: prepared.source_sha,
            desired_content_sha256: prepared.desired_content_sha256,
            started_at: unix_seconds(),
            confirmed_commit: None,
            status: PublicationStatus::Running,
            stage: PublicationStage::Reflection,
            checks_done: 0,
            checks_total: 0,
            waiting_for_generated_commits: false,
            failure: None,
        };
        state::put(&self.inner.sync, article_id, &progress)
            .await
            .map_err(|_| PublicationStartError::State)?;
        self.spawn(article_id.to_owned(), progress);
        Ok(())
    }

    pub(crate) async fn start(&self) -> Result<(), state::PublicationStateError> {
        for (article_id, progress) in state::all_running(&self.inner.sync).await? {
            self.spawn(article_id, progress);
        }
        Ok(())
    }

    fn spawn(&self, article_id: String, progress: PublicationProgress) {
        let inserted = self
            .inner
            .active_articles
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(article_id.clone());
        if !inserted {
            return;
        }
        let service = self.clone();
        tokio::spawn(async move {
            runner::run(service.clone(), article_id.clone(), progress).await;
            service
                .inner
                .active_articles
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .remove(&article_id);
        });
    }
}

fn unix_seconds() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn map_preflight_error(error: ExportError) -> PublicationStartError {
    match error {
        ExportError::InvalidInput => PublicationStartError::InvalidInput,
        ExportError::RemoteConflict => PublicationStartError::RemoteConflict,
        ExportError::ArticlePathOccupied => PublicationStartError::ArticlePathOccupied,
        error => PublicationStartError::GitHub(error.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use std::{
        error::Error,
        fs,
        sync::{
            Arc,
            atomic::{AtomicBool, AtomicUsize, Ordering},
        },
        time::Duration,
    };

    use base64::{Engine, engine::general_purpose::STANDARD};
    use indoc::indoc;
    use rstest::rstest;
    use serde_json::json;
    use sha2::{Digest, Sha256};
    use tokio::time::{sleep, timeout};
    use wiremock::{
        Mock, MockServer, ResponseTemplate,
        matchers::{method, path, query_param},
    };
    use yrs::{Doc, Map, MapPrelim, ReadTxn, StateVector, Transact};

    use crate::{
        config::{ExportConfig, ExportDestination, ExportFormat},
        db,
        export::ExportService,
        sync::SyncService,
    };

    use super::{
        PublicationService, PublicationStage, PublicationStatus, PublicationTiming, state,
    };

    const ARTICLE_ID: &str = "article-example";
    const ARTICLE_PATH: &str = "posts/example-article.mdx";
    const ARTICLE_CONTENT: &str = indoc! {"
        ---
        title: Example
        ---

        Body
    "};

    type TestResult<T = ()> = Result<T, Box<dyn Error + Send + Sync>>;

    #[rstest]
    #[case::checks_complete(false, false)]
    #[case::rate_limit_after_connection_failure(true, false)]
    #[case::merge_rejected_after_the_pr_is_merged(false, true)]
    #[tokio::test]
    async fn waits_for_stable_checks_and_publishes_with_short_polling(
        #[case] rate_limit_after_connection_failure: bool,
        #[case] merge_rejected_after_the_pr_is_merged: bool,
    ) -> TestResult {
        let github = MockServer::start().await;
        let octo_sts = MockServer::start().await;
        let token_file = tempfile::NamedTempFile::new()?;
        fs::write(token_file.path(), "service-account-token\n")?;
        Mock::given(method("GET"))
            .and(path("/sts/exchange"))
            .and(query_param("scope", "writer/notes"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"token":"test-token"})))
            .mount(&octo_sts)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls"))
            .and(query_param("state", "closed"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([])))
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls"))
            .and(query_param("state", "open"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([{
                "html_url":"https://example.test/pull/7",
                "number":7,
                "state":"open",
                "head":{"sha":"head-sha"}
            }])))
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path(
                "/repos/writer/notes/git/ref/heads/blog-writer/article-example",
            ))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "object":{"sha":"head-sha"}
            })))
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/compare/main...head-sha"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"files":[]})))
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/compare/main...confirmed-sha"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "status":"ahead",
                "merge_base_commit":{"sha":"base-sha"},
                "files":[{"filename":ARTICLE_PATH,"status":"added"}]
            })))
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path(format!("/repos/writer/notes/contents/{ARTICLE_PATH}")))
            .and(query_param("ref", "head-sha"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "content":STANDARD.encode(ARTICLE_CONTENT),
                "sha":"article-sha",
                "encoding":"base64"
            })))
            .mount(&github)
            .await;

        let commit_created = Arc::new(AtomicBool::new(false));
        let merge_rejected_state = Arc::new(AtomicBool::new(false));
        let pull_merge_state = Arc::clone(&merge_rejected_state);
        let commit_state = Arc::clone(&commit_created);
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls/7"))
            .respond_with(move |_request: &wiremock::Request| {
                let head_sha = if commit_state.load(Ordering::SeqCst) {
                    "confirmed-sha"
                } else {
                    "head-sha"
                };
                let merged = pull_merge_state.load(Ordering::SeqCst);
                ResponseTemplate::new(200).set_body_json(json!({
                    "html_url":"https://example.test/pull/7",
                    "number":7,
                    "state":if merged {"closed"} else {"open"},
                    "merged_at":if merged {Some("2030-07-11T00:00:00Z")} else {None},
                    "head":{"sha":head_sha},
                    "mergeable":true,
                    "mergeable_state":"clean"
                }))
            })
            .mount(&github)
            .await;
        let commit_state = Arc::clone(&commit_created);
        Mock::given(method("POST"))
            .and(path("/graphql"))
            .respond_with(move |_request: &wiremock::Request| {
                commit_state.store(true, Ordering::SeqCst);
                ResponseTemplate::new(200).set_body_json(json!({
                    "data":{"createCommitOnBranch":{"commit":{"oid":"confirmed-sha"}}}
                }))
            })
            .mount(&github)
            .await;
        let check_request_count = Arc::new(AtomicUsize::new(0));
        let check_request_counter = Arc::clone(&check_request_count);
        let expected_check_requests = if rate_limit_after_connection_failure {
            4
        } else {
            2
        };
        Mock::given(method("GET"))
            .and(path(
                "/repos/writer/notes/commits/confirmed-sha/check-suites",
            ))
            .respond_with(move |_request: &wiremock::Request| {
                let request_index = check_request_counter.fetch_add(1, Ordering::SeqCst);
                if rate_limit_after_connection_failure && request_index == 0 {
                    return ResponseTemplate::new(500);
                }
                if rate_limit_after_connection_failure && request_index == 1 {
                    return ResponseTemplate::new(429).insert_header("retry-after", "1");
                }
                ResponseTemplate::new(200).set_body_json(json!({
                    "total_count":1,
                    "check_suites":[{
                        "id":11,
                        "latest_check_runs_count":1,
                        "status":"completed",
                        "conclusion":"success",
                        "app":{"slug":"github-actions"},
                        "url":"https://example.test/suite/11"
                    }]
                }))
            })
            .expect(expected_check_requests)
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/check-suites/11/check-runs"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "total_count":1,
                "check_runs":[{
                    "name":"verify",
                    "html_url":"https://example.test/check/11",
                    "status":"completed",
                    "conclusion":"success"
                }]
            })))
            .expect(2)
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/commits/confirmed-sha/status"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "state":"success",
                "total_count":0,
                "statuses":[]
            })))
            .expect(2)
            .mount(&github)
            .await;
        Mock::given(method("PUT"))
            .and(path("/repos/writer/notes/pulls/7/merge-async"))
            .respond_with({
                let merge_rejected_state = Arc::clone(&merge_rejected_state);
                move |_request: &wiremock::Request| {
                    if merge_rejected_after_the_pr_is_merged {
                        merge_rejected_state.store(true, Ordering::SeqCst);
                        ResponseTemplate::new(422).set_body_json(json!({
                            "message":"GitHub rejected the merge request"
                        }))
                    } else {
                        ResponseTemplate::new(202).set_body_json(json!({
                            "details":{"uuid":"merge-operation-id"}
                        }))
                    }
                }
            })
            .expect(1)
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path(
                "/repos/writer/notes/pulls/7/merge-async/merge-operation-id",
            ))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"status":"merged"})))
            .expect(if merge_rejected_after_the_pr_is_merged {
                0_u64
            } else {
                1
            })
            .mount(&github)
            .await;

        let destination = ExportDestination {
            id: "site-example".to_owned(),
            repository: "writer/notes".to_owned(),
            base_branch: "main".to_owned(),
            path_template: "posts/{slug}.mdx".to_owned(),
            article_url_template: None,
            format: ExportFormat::Mdx,
            frontmatter_template: String::new(),
            frontmatter_fields: Vec::new(),
            ogp_json_path: None,
            generated_paths: Vec::new(),
        };
        let export = ExportService::with_github_api_url(
            ExportConfig {
                destinations: vec![destination.clone()],
                octo_sts_url: octo_sts.uri(),
                octo_sts_identity: "writer-export".to_owned(),
                octo_sts_sa_token_path: token_file.path().to_path_buf(),
                images: None,
            },
            github.uri(),
        )?;
        let pool = db::initialize(Some("sqlite::memory:")).await?;
        let sync = SyncService::new(pool)?;
        seed_article_index(&sync).await?;
        let service = PublicationService::with_timing(
            export,
            sync.clone(),
            PublicationTiming {
                poll_interval: if rate_limit_after_connection_failure {
                    Duration::from_millis(250)
                } else {
                    Duration::from_millis(1)
                },
                timeout: Duration::from_secs(5),
                connection_grace: if rate_limit_after_connection_failure {
                    Duration::from_millis(200)
                } else {
                    Duration::from_secs(1)
                },
            },
        );

        service
            .start_publication(
                &destination,
                ARTICLE_ID,
                "example-article",
                "2030-07-11T09:30:00+09:00",
                "article-sha",
            )
            .await?;
        let completed = timeout(Duration::from_secs(4), async {
            loop {
                if let Some(progress) = state::get(&sync, ARTICLE_ID).await?
                    && progress.status == PublicationStatus::Published
                {
                    break Ok::<_, state::PublicationStateError>(progress);
                }
                sleep(Duration::from_millis(1)).await;
            }
        })
        .await??;

        let expected_content =
            super::frontmatter::set_frontmatter_date(ARTICLE_CONTENT, "2030-07-11T09:30:00+09:00")
                .ok_or("article frontmatter was not updated")?;
        let mut actual = completed;
        actual.started_at = 0;

        assert_eq!(
            (actual, commit_created.load(Ordering::SeqCst)),
            (
                super::state::PublicationProgress {
                    destination_id: "site-example".to_owned(),
                    pull_number: 7,
                    pull_url: "https://example.test/pull/7".to_owned(),
                    slug: "example-article".to_owned(),
                    published_at: "2030-07-11T09:30:00+09:00".to_owned(),
                    date_to_apply: Some("2030-07-11T09:30:00+09:00".to_owned()),
                    path: ARTICLE_PATH.to_owned(),
                    article_paths: vec![ARTICLE_PATH.to_owned()],
                    is_update: false,
                    source_sha: "article-sha".to_owned(),
                    desired_content_sha256: content_sha256(&expected_content),
                    started_at: 0,
                    confirmed_commit: Some("confirmed-sha".to_owned()),
                    status: PublicationStatus::Published,
                    stage: PublicationStage::Merge,
                    checks_done: 1,
                    checks_total: 1,
                    waiting_for_generated_commits: false,
                    failure: None,
                },
                true,
            )
        );
        github.verify().await;
        Ok(())
    }

    async fn seed_article_index(sync: &SyncService) -> TestResult {
        let doc = Doc::new();
        let articles = doc.get_or_insert_map("articles");
        let article = articles.insert(&mut doc.transact_mut(), ARTICLE_ID, MapPrelim::default());
        article.insert(&mut doc.transact_mut(), "createdAt", 1_i64);
        let update = doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default());
        sync.open_document("article-index")
            .await?
            .apply_update(&update)
            .await?;
        Ok(())
    }

    fn content_sha256(content: &str) -> String {
        Sha256::digest(content.as_bytes())
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    }
}
