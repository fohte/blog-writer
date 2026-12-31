pub(super) mod frontmatter;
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
        let guard = self.article_guard(article_id).await;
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
        let (saved_sender, saved_receiver) = tokio::sync::oneshot::channel();
        self.spawn_initial_state(article_id.to_owned(), progress, guard, saved_sender);
        saved_receiver
            .await
            .map_err(|_| PublicationStartError::State)?
            .then_some(())
            .ok_or(PublicationStartError::State)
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

    fn spawn_initial_state(
        &self,
        article_id: String,
        progress: PublicationProgress,
        guard: OwnedMutexGuard<()>,
        saved_sender: tokio::sync::oneshot::Sender<bool>,
    ) {
        let inserted = self
            .inner
            .active_articles
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(article_id.clone());
        if !inserted {
            let _ = saved_sender.send(false);
            return;
        }
        let service = self.clone();
        tokio::spawn(async move {
            let saved = match state::put(&service.inner.sync, &article_id, &progress).await {
                Ok(()) => true,
                Err(error) => {
                    tracing::error!(article_id, %error, "failed to save initial publication progress");
                    false
                }
            };
            let _ = saved_sender.send(saved);
            drop(guard);
            if saved {
                runner::run(service.clone(), article_id.clone(), progress).await;
            }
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
    const PUBLISHED_ARTICLE_CONTENT: &str = indoc! {"
        ---
        title: Published article
        date: '2030-01-02'
        ---

        Body
    "};
    const PUBLISHED_ARTICLE_WITHOUT_DATE: &str = indoc! {"
        ---
        title: Published article
        ---

        Body
    "};

    type TestResult<T = ()> = Result<T, Box<dyn Error + Send + Sync>>;

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum RunnerCase {
        ChecksComplete,
        RateLimitRecovery,
        MergeRejectedAfterMerged,
        ConnectionFailures,
        StartupFailure,
        PullClosed,
        PullConflict,
        PullAlreadyMerged,
        ArticleChanged,
        UnexpectedChanges,
        GeneratedOnlyChanges,
        RestartWithoutConfirmedCommit,
        RestartWithConfirmedCommit,
        MergeRequestConnectionFailures,
        PublishedArticleUpdate,
        PublishedArticleWithoutDate,
    }

    #[rstest]
    #[case::checks_complete(RunnerCase::ChecksComplete)]
    #[case::rate_limit_after_connection_failure(RunnerCase::RateLimitRecovery)]
    #[case::merge_rejected_after_the_pr_is_merged(RunnerCase::MergeRejectedAfterMerged)]
    #[case::github_connection_failures_exceed_the_grace_period(RunnerCase::ConnectionFailures)]
    #[case::failed_github_actions_suite_without_runs(RunnerCase::StartupFailure)]
    #[case::closed_pull_fails(RunnerCase::PullClosed)]
    #[case::conflicted_pull_fails(RunnerCase::PullConflict)]
    #[case::already_merged_pull_is_published(RunnerCase::PullAlreadyMerged)]
    #[case::article_change_after_confirmation_fails(RunnerCase::ArticleChanged)]
    #[case::other_change_after_confirmation_fails(RunnerCase::UnexpectedChanges)]
    #[case::generated_path_change_waits_and_merges(RunnerCase::GeneratedOnlyChanges)]
    #[case::restart_without_confirmed_commit_reflects_first(
        RunnerCase::RestartWithoutConfirmedCommit
    )]
    #[case::restart_with_confirmed_commit_skips_reflection(RunnerCase::RestartWithConfirmedCommit)]
    #[case::merge_request_connection_failures_exceed_the_grace_period(
        RunnerCase::MergeRequestConnectionFailures
    )]
    #[case::published_article_keeps_its_path_and_date(RunnerCase::PublishedArticleUpdate)]
    #[case::published_article_without_date_keeps_no_date(RunnerCase::PublishedArticleWithoutDate)]
    #[tokio::test]
    async fn runs_publication_with_short_polling(#[case] case: RunnerCase) -> TestResult {
        let rate_limit_after_connection_failure = case == RunnerCase::RateLimitRecovery;
        let merge_rejected_after_the_pr_is_merged = case == RunnerCase::MergeRejectedAfterMerged;
        let connection_failures_persist = case == RunnerCase::ConnectionFailures;
        let startup_failure = case == RunnerCase::StartupFailure;
        let pull_closed = case == RunnerCase::PullClosed;
        let pull_conflict = case == RunnerCase::PullConflict;
        let pull_already_merged = case == RunnerCase::PullAlreadyMerged;
        let article_changed = case == RunnerCase::ArticleChanged;
        let unexpected_changes = case == RunnerCase::UnexpectedChanges;
        let generated_only_changes = case == RunnerCase::GeneratedOnlyChanges;
        let restarting = matches!(
            case,
            RunnerCase::RestartWithoutConfirmedCommit | RunnerCase::RestartWithConfirmedCommit
        );
        let has_confirmed_commit = case == RunnerCase::RestartWithConfirmedCommit;
        let merge_request_connection_failures = case == RunnerCase::MergeRequestConnectionFailures;
        let published_article_update = matches!(
            case,
            RunnerCase::PublishedArticleUpdate | RunnerCase::PublishedArticleWithoutDate
        );
        let published_article_without_date = case == RunnerCase::PublishedArticleWithoutDate;
        let published_article_content = if published_article_without_date {
            PUBLISHED_ARTICLE_WITHOUT_DATE
        } else {
            PUBLISHED_ARTICLE_CONTENT
        };
        let terminal_on_first_poll = pull_closed || pull_conflict || pull_already_merged;
        let post_commit_head = if published_article_update {
            "head-sha"
        } else if article_changed || unexpected_changes || generated_only_changes {
            if generated_only_changes {
                "generated-sha"
            } else {
                "later-sha"
            }
        } else {
            "confirmed-sha"
        };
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
            .respond_with(move |_request: &wiremock::Request| {
                if published_article_update {
                    ResponseTemplate::new(200).set_body_json(json!([{
                        "number":6,
                        "merged_at":"2030-01-03T00:00:00Z"
                    }]))
                } else {
                    ResponseTemplate::new(200).set_body_json(json!([]))
                }
            })
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls/6/files"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([{
                "filename":"posts/original-article.mdx",
                "status":"added"
            }])))
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path(
                "/repos/writer/notes/contents/posts/original-article.mdx",
            ))
            .and(query_param("ref", "main"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "content":STANDARD.encode(published_article_content),
                "sha":"published-article-sha",
                "encoding":"base64"
            })))
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path(
                "/repos/writer/notes/contents/posts/original-article.mdx",
            ))
            .and(query_param("ref", "head-sha"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "content":STANDARD.encode(published_article_content),
                "sha":"article-sha",
                "encoding":"base64"
            })))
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
            .respond_with(move |_request: &wiremock::Request| {
                if published_article_update {
                    ResponseTemplate::new(200).set_body_json(json!({
                        "status":"ahead",
                        "merge_base_commit":{"sha":"base-sha"},
                        "files":[{"filename":"posts/original-article.mdx","status":"added"}]
                    }))
                } else {
                    ResponseTemplate::new(200).set_body_json(json!({
                        "status":"identical",
                        "merge_base_commit":{"sha":"head-sha"},
                        "files":[]
                    }))
                }
            })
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
            .and(path("/repos/writer/notes/compare/confirmed-sha...later-sha"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "status":"ahead",
                "merge_base_commit":{"sha":"confirmed-sha"},
                "files":[{"filename":if article_changed {ARTICLE_PATH} else {"notes/other.md"},"status":"modified"}]
            })))
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path(
                "/repos/writer/notes/compare/confirmed-sha...generated-sha",
            ))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "status":"ahead",
                "merge_base_commit":{"sha":"confirmed-sha"},
                "files":[{"filename":"generated/embeddings.json","status":"added"}]
            })))
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/compare/main...generated-sha"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "status":"ahead",
                "merge_base_commit":{"sha":"base-sha"},
                "files":[
                    {"filename":ARTICLE_PATH,"status":"added"},
                    {"filename":"generated/embeddings.json","status":"added"}
                ]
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

        let commit_created = Arc::new(AtomicBool::new(has_confirmed_commit));
        let commit_request_count = Arc::new(AtomicUsize::new(0));
        let merge_request_count = Arc::new(AtomicUsize::new(0));
        let merge_rejected_state = Arc::new(AtomicBool::new(false));
        let pull_merge_state = Arc::clone(&merge_rejected_state);
        let commit_state = Arc::clone(&commit_created);
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls/7"))
            .respond_with(move |_request: &wiremock::Request| {
                let head_sha = if commit_state.load(Ordering::SeqCst) {
                    post_commit_head
                } else {
                    "head-sha"
                };
                let merged = pull_merge_state.load(Ordering::SeqCst) || pull_already_merged;
                ResponseTemplate::new(200).set_body_json(json!({
                    "html_url":"https://example.test/pull/7",
                    "number":7,
                    "state":if merged || pull_closed {"closed"} else {"open"},
                    "merged_at":if merged {Some("2030-07-11T00:00:00Z")} else {None},
                    "head":{"sha":head_sha},
                    "mergeable":!pull_conflict,
                    "mergeable_state":if pull_conflict {"dirty"} else {"clean"}
                }))
            })
            .mount(&github)
            .await;
        let commit_state = Arc::clone(&commit_created);
        let commit_request_counter = Arc::clone(&commit_request_count);
        Mock::given(method("POST"))
            .and(path("/graphql"))
            .respond_with(move |_request: &wiremock::Request| {
                commit_request_counter.fetch_add(1, Ordering::SeqCst);
                commit_state.store(true, Ordering::SeqCst);
                ResponseTemplate::new(200).set_body_json(json!({
                    "data":{"createCommitOnBranch":{"commit":{"oid":"confirmed-sha"}}}
                }))
            })
            .mount(&github)
            .await;
        let check_request_count = Arc::new(AtomicUsize::new(0));
        let check_request_counter = Arc::clone(&check_request_count);
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/commits/{post_commit_head}/check-suites"
            )))
            .respond_with(move |_request: &wiremock::Request| {
                let request_index = check_request_counter.fetch_add(1, Ordering::SeqCst);
                if connection_failures_persist {
                    return ResponseTemplate::new(500);
                }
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
                        "latest_check_runs_count":if startup_failure {0} else {1},
                        "status":"completed",
                        "conclusion":if startup_failure {"startup_failure"} else {"success"},
                        "app":{"slug":"github-actions"},
                        "url":"https://example.test/suite/11"
                    }]
                }))
            })
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/commits/{post_commit_head}/check-runs"
            )))
            .respond_with(if startup_failure {
                ResponseTemplate::new(200).set_body_json(json!({
                    "total_count":0,
                    "check_runs":[]
                }))
            } else {
                ResponseTemplate::new(200).set_body_json(json!({
                    "total_count":1,
                    "check_runs":[{
                        "name":"verify",
                        "html_url":"https://example.test/check/11",
                        "status":"completed",
                        "conclusion":"success"
                    }]
                }))
            })
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/commits/{post_commit_head}/status"
            )))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "state":"success",
                "total_count":0,
                "statuses":[]
            })))
            .mount(&github)
            .await;
        Mock::given(method("PUT"))
            .and(path("/repos/writer/notes/pulls/7/merge-async"))
            .respond_with({
                let merge_rejected_state = Arc::clone(&merge_rejected_state);
                let merge_request_counter = Arc::clone(&merge_request_count);
                move |_request: &wiremock::Request| {
                    merge_request_counter.fetch_add(1, Ordering::SeqCst);
                    if merge_request_connection_failures {
                        ResponseTemplate::new(500)
                    } else if merge_rejected_after_the_pr_is_merged {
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
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path(
                "/repos/writer/notes/pulls/7/merge-async/merge-operation-id",
            ))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"status":"merged"})))
            .expect(
                if merge_rejected_after_the_pr_is_merged
                    || connection_failures_persist
                    || startup_failure
                    || merge_request_connection_failures
                    || terminal_on_first_poll
                    || article_changed
                    || unexpected_changes
                {
                    0_u64
                } else {
                    1
                },
            )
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
            generated_paths: if generated_only_changes {
                vec!["generated".to_owned()]
            } else {
                Vec::new()
            },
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
                connection_grace: if connection_failures_persist {
                    Duration::from_millis(10)
                } else {
                    Duration::from_secs(1)
                },
            },
        );
        let expected_date = if published_article_without_date {
            None
        } else if published_article_update {
            Some("2030-01-02")
        } else {
            Some("2030-07-11T09:30:00+09:00")
        };
        let source_content = if published_article_update {
            published_article_content
        } else {
            ARTICLE_CONTENT
        };
        let expected_content = match expected_date {
            Some(date) => super::frontmatter::set_frontmatter_date(source_content, date)
                .ok_or("article frontmatter was not updated")?,
            None => source_content.to_owned(),
        };
        if restarting {
            state::put(
                &sync,
                ARTICLE_ID,
                &super::state::PublicationProgress {
                    destination_id: "site-example".to_owned(),
                    pull_number: 7,
                    pull_url: "https://example.test/pull/7".to_owned(),
                    slug: "example-article".to_owned(),
                    date_to_apply: Some("2030-07-11T09:30:00+09:00".to_owned()),
                    path: ARTICLE_PATH.to_owned(),
                    article_paths: vec![ARTICLE_PATH.to_owned()],
                    is_update: false,
                    source_sha: "article-sha".to_owned(),
                    desired_content_sha256: content_sha256(&expected_content),
                    started_at: super::unix_seconds(),
                    confirmed_commit: has_confirmed_commit.then(|| "confirmed-sha".to_owned()),
                    status: PublicationStatus::Running,
                    stage: if has_confirmed_commit {
                        PublicationStage::CiWait
                    } else {
                        PublicationStage::Reflection
                    },
                    checks_done: 0,
                    checks_total: 0,
                    waiting_for_generated_commits: false,
                    failure: None,
                },
            )
            .await?;
            service.start().await?;
        } else {
            service
                .start_publication(
                    &destination,
                    ARTICLE_ID,
                    if published_article_update {
                        "requested-new-slug"
                    } else {
                        "example-article"
                    },
                    if published_article_update {
                        "2031-05-06T12:00:00-04:00"
                    } else {
                        "2030-07-11T09:30:00+09:00"
                    },
                    "article-sha",
                )
                .await?;
        }
        let expected_status = if connection_failures_persist
            || merge_request_connection_failures
            || startup_failure
            || pull_closed
            || pull_conflict
            || article_changed
            || unexpected_changes
        {
            PublicationStatus::Failed
        } else {
            PublicationStatus::Published
        };
        let completed = timeout(Duration::from_secs(4), async {
            loop {
                if let Some(progress) = state::get(&sync, ARTICLE_ID).await?
                    && progress.status != PublicationStatus::Running
                {
                    break Ok::<_, state::PublicationStateError>(progress);
                }
                sleep(Duration::from_millis(1)).await;
            }
        })
        .await??;

        let expected_slug = if published_article_update {
            "original-article"
        } else {
            "example-article"
        };
        let expected_path = if published_article_update {
            "posts/original-article.mdx"
        } else {
            ARTICLE_PATH
        };
        let mut actual = completed;
        actual.started_at = 0;
        let expected_failure = if connection_failures_persist || merge_request_connection_failures {
            Some(super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::GitHubConnection,
                details: "remote API returned HTTP status 500".to_owned(),
                paths: Vec::new(),
                checks: Vec::new(),
            })
        } else if pull_closed {
            Some(super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::PullClosed,
                details: "The pull request was closed before it was merged".to_owned(),
                paths: Vec::new(),
                checks: Vec::new(),
            })
        } else if pull_conflict {
            Some(super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::Conflict,
                details: "The pull request has merge conflicts".to_owned(),
                paths: Vec::new(),
                checks: Vec::new(),
            })
        } else if startup_failure {
            Some(super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::CheckFailure,
                details: "One or more check runs or commit statuses did not succeed".to_owned(),
                paths: Vec::new(),
                checks: vec![super::state::FailedCheck {
                    name: "github-actions".to_owned(),
                    url: "https://example.test/suite/11".to_owned(),
                }],
            })
        } else if article_changed {
            Some(super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::ArticleChanged,
                details: "The article file changed after the confirmed commit".to_owned(),
                paths: Vec::new(),
                checks: Vec::new(),
            })
        } else if unexpected_changes {
            Some(super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::UnexpectedChanges,
                details: String::new(),
                paths: vec!["notes/other.md".to_owned()],
                checks: Vec::new(),
            })
        } else {
            None
        };

        let expected_commit_requests =
            if !terminal_on_first_poll && !has_confirmed_commit && !published_article_update {
                1
            } else {
                0
            };
        let merge_request_retried = merge_request_count.load(Ordering::SeqCst) > 1;
        assert_eq!(
            (
                actual,
                commit_request_count.load(Ordering::SeqCst),
                merge_request_retried
            ),
            (
                super::state::PublicationProgress {
                    destination_id: "site-example".to_owned(),
                    pull_number: 7,
                    pull_url: "https://example.test/pull/7".to_owned(),
                    slug: expected_slug.to_owned(),
                    date_to_apply: expected_date.map(str::to_owned),
                    path: expected_path.to_owned(),
                    article_paths: vec![expected_path.to_owned()],
                    is_update: published_article_update,
                    source_sha: "article-sha".to_owned(),
                    desired_content_sha256: content_sha256(&expected_content),
                    started_at: 0,
                    confirmed_commit: (!terminal_on_first_poll).then(|| {
                        if published_article_update {
                            "head-sha".to_owned()
                        } else {
                            "confirmed-sha".to_owned()
                        }
                    }),
                    status: expected_status,
                    stage: if terminal_on_first_poll {
                        PublicationStage::Reflection
                    } else if connection_failures_persist
                        || startup_failure
                        || article_changed
                        || unexpected_changes
                    {
                        PublicationStage::CiWait
                    } else {
                        PublicationStage::Merge
                    },
                    checks_done: if connection_failures_persist
                        || startup_failure
                        || terminal_on_first_poll
                        || article_changed
                        || unexpected_changes
                    {
                        0
                    } else {
                        1
                    },
                    checks_total: if connection_failures_persist
                        || startup_failure
                        || terminal_on_first_poll
                        || article_changed
                        || unexpected_changes
                    {
                        0
                    } else {
                        1
                    },
                    waiting_for_generated_commits: generated_only_changes,
                    failure: expected_failure,
                },
                expected_commit_requests,
                merge_request_connection_failures,
            )
        );
        github.verify().await;
        Ok(())
    }

    #[rstest]
    #[case::open_pull(false, PublicationStatus::Failed)]
    #[case::merged_pull(true, PublicationStatus::Published)]
    #[tokio::test]
    async fn timeout_reconciles_the_pull_request_once(
        #[case] merged: bool,
        #[case] expected_status: PublicationStatus,
    ) -> TestResult {
        let github = MockServer::start().await;
        let octo_sts = MockServer::start().await;
        let token_file = tempfile::NamedTempFile::new()?;
        fs::write(token_file.path(), "service-account-token\n")?;
        Mock::given(method("GET"))
            .and(path("/sts/exchange"))
            .and(query_param("scope", "writer/notes"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"token":"test-token"})))
            .expect(1)
            .mount(&octo_sts)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls/7"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "html_url":"https://example.test/pull/7",
                "number":7,
                "state":if merged {"closed"} else {"open"},
                "merged_at":if merged {Some("2030-07-11T00:00:00Z")} else {None::<&str>},
                "head":{"sha":"head-sha"},
                "mergeable":true,
                "mergeable_state":"clean"
            })))
            .expect(1)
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
                destinations: vec![destination],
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
        let progress = super::state::PublicationProgress {
            destination_id: "site-example".to_owned(),
            pull_number: 7,
            pull_url: "https://example.test/pull/7".to_owned(),
            slug: "example-article".to_owned(),
            date_to_apply: None,
            path: ARTICLE_PATH.to_owned(),
            article_paths: vec![ARTICLE_PATH.to_owned()],
            is_update: false,
            source_sha: "article-sha".to_owned(),
            desired_content_sha256: "content-hash".to_owned(),
            started_at: 0,
            confirmed_commit: None,
            status: PublicationStatus::Running,
            stage: PublicationStage::Reflection,
            checks_done: 0,
            checks_total: 0,
            waiting_for_generated_commits: false,
            failure: None,
        };
        state::put(&sync, ARTICLE_ID, &progress).await?;
        let service = PublicationService::with_timing(
            export,
            sync.clone(),
            PublicationTiming {
                poll_interval: Duration::from_millis(1),
                timeout: Duration::ZERO,
                connection_grace: Duration::from_secs(1),
            },
        );
        service.start().await?;
        let completed = timeout(Duration::from_secs(2), async {
            loop {
                if let Some(progress) = state::get(&sync, ARTICLE_ID).await?
                    && progress.status != PublicationStatus::Running
                {
                    break Ok::<_, state::PublicationStateError>(progress);
                }
                sleep(Duration::from_millis(1)).await;
            }
        })
        .await??;
        let expected_failure = (expected_status == PublicationStatus::Failed).then_some(
            super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::Timeout,
                details: "Publication exceeded its 60 minute limit".to_owned(),
                paths: Vec::new(),
                checks: Vec::new(),
            },
        );

        assert_eq!(
            (completed.status, completed.failure),
            (expected_status, expected_failure)
        );
        github.verify().await;
        octo_sts.verify().await;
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
