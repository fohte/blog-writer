pub(super) mod frontmatter;
mod runner;
pub(super) mod state;

use std::{
    collections::{HashMap, HashSet},
    future::Future,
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
        let _ = self.spawn_tracked(article_id, move |service, article_id| async move {
            runner::run(service, article_id, progress).await;
        });
    }

    fn spawn_initial_state(
        &self,
        article_id: String,
        progress: PublicationProgress,
        guard: OwnedMutexGuard<()>,
        saved_sender: tokio::sync::oneshot::Sender<bool>,
    ) {
        let _ = self.spawn_tracked(article_id, move |service, article_id| async move {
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
                runner::run(service, article_id, progress).await;
            }
        });
    }

    fn spawn_tracked<F, Fut>(&self, article_id: String, task: F) -> bool
    where
        F: FnOnce(PublicationService, String) -> Fut + Send + 'static,
        Fut: Future<Output = ()> + Send + 'static,
    {
        let inserted = self
            .inner
            .active_articles
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(article_id.clone());
        if !inserted {
            return false;
        }
        let service = self.clone();
        tokio::spawn(async move {
            task(service.clone(), article_id.clone()).await;
            service
                .inner
                .active_articles
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .remove(&article_id);
        });
        true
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

    #[derive(Clone, Copy)]
    struct RunnerCase {
        rate_limit_after_connection_failure: bool,
        merge_rejected_after_the_pr_is_merged: bool,
        connection_failures_persist: bool,
        startup_failure: bool,
        pull_closed: bool,
        pull_conflict: bool,
        pull_already_merged: bool,
        article_changed: bool,
        unexpected_changes: bool,
        generated_only_changes: bool,
        restarting: bool,
        has_confirmed_commit: bool,
        merge_request_connection_failures: bool,
        published_article_update: bool,
        published_article_without_date: bool,
        head_advances_after_failed_check: bool,
        late_workflow_check: bool,
        wait_for_all_failed_checks: bool,
        expected_status: PublicationStatus,
        expected_stage: PublicationStage,
        expected_failure: Option<RunnerFailure>,
        expected_checks_done: usize,
        expected_checks_total: usize,
        expected_commit_requests: usize,
        expected_merge_requests: RequestCount,
        expected_check_run_requests: RequestCount,
        expected_waiting_for_generated_commits: bool,
    }

    #[derive(Clone, Copy)]
    enum RunnerFailure {
        Connection,
        CheckFailure,
        AllChecksFailed,
        PullClosed,
        Conflict,
        ArticleChanged,
        UnexpectedChanges,
        Timeout,
    }

    #[derive(Clone, Copy)]
    enum RequestCount {
        Exact(usize),
        AtLeast(usize),
    }

    impl Default for RunnerCase {
        fn default() -> Self {
            Self {
                rate_limit_after_connection_failure: false,
                merge_rejected_after_the_pr_is_merged: false,
                connection_failures_persist: false,
                startup_failure: false,
                pull_closed: false,
                pull_conflict: false,
                pull_already_merged: false,
                article_changed: false,
                unexpected_changes: false,
                generated_only_changes: false,
                restarting: false,
                has_confirmed_commit: false,
                merge_request_connection_failures: false,
                published_article_update: false,
                published_article_without_date: false,
                head_advances_after_failed_check: false,
                late_workflow_check: false,
                wait_for_all_failed_checks: false,
                expected_status: PublicationStatus::Published,
                expected_stage: PublicationStage::Merge,
                expected_failure: None,
                expected_checks_done: 1,
                expected_checks_total: 1,
                expected_commit_requests: 1,
                expected_merge_requests: RequestCount::Exact(1),
                expected_check_run_requests: RequestCount::Exact(2),
                expected_waiting_for_generated_commits: false,
            }
        }
    }

    fn assert_request_count(actual: usize, expected: RequestCount) {
        match expected {
            RequestCount::Exact(expected) => assert_eq!(actual, expected),
            RequestCount::AtLeast(minimum) => assert!(actual >= minimum),
        }
    }

    #[rstest]
    #[case::checks_complete(RunnerCase::default())]
    #[case::rate_limit_after_connection_failure(RunnerCase {
        rate_limit_after_connection_failure: true,
        expected_check_run_requests: RequestCount::Exact(2),
        ..RunnerCase::default()
    })]
    #[case::merge_rejected_after_the_pr_is_merged(RunnerCase {
        merge_rejected_after_the_pr_is_merged: true,
        ..RunnerCase::default()
    })]
    #[case::github_connection_failures_exceed_the_grace_period(RunnerCase {
        connection_failures_persist: true,
        expected_status: PublicationStatus::Failed,
        expected_stage: PublicationStage::CiWait,
        expected_failure: Some(RunnerFailure::Connection),
        expected_checks_done: 0,
        expected_checks_total: 0,
        expected_commit_requests: 1,
        expected_merge_requests: RequestCount::Exact(0),
        expected_check_run_requests: RequestCount::Exact(0),
        ..RunnerCase::default()
    })]
    #[case::failed_github_actions_suite_without_runs(RunnerCase {
        startup_failure: true,
        expected_status: PublicationStatus::Failed,
        expected_stage: PublicationStage::CiWait,
        expected_failure: Some(RunnerFailure::CheckFailure),
        expected_checks_done: 0,
        expected_checks_total: 0,
        expected_commit_requests: 1,
        expected_merge_requests: RequestCount::Exact(0),
        expected_check_run_requests: RequestCount::Exact(2),
        ..RunnerCase::default()
    })]
    #[case::waits_for_pending_check_before_reporting_all_failures(RunnerCase {
        wait_for_all_failed_checks: true,
        expected_status: PublicationStatus::Failed,
        expected_stage: PublicationStage::CiWait,
        expected_failure: Some(RunnerFailure::AllChecksFailed),
        expected_checks_done: 2,
        expected_checks_total: 2,
        expected_commit_requests: 1,
        expected_merge_requests: RequestCount::Exact(0),
        expected_check_run_requests: RequestCount::Exact(3),
        ..RunnerCase::default()
    })]
    #[case::closed_pull_fails(RunnerCase {
        pull_closed: true,
        expected_status: PublicationStatus::Failed,
        expected_stage: PublicationStage::Reflection,
        expected_failure: Some(RunnerFailure::PullClosed),
        expected_checks_done: 0,
        expected_checks_total: 0,
        expected_commit_requests: 0,
        expected_merge_requests: RequestCount::Exact(0),
        expected_check_run_requests: RequestCount::Exact(0),
        ..RunnerCase::default()
    })]
    #[case::conflicted_pull_fails(RunnerCase {
        pull_conflict: true,
        expected_status: PublicationStatus::Failed,
        expected_stage: PublicationStage::Reflection,
        expected_failure: Some(RunnerFailure::Conflict),
        expected_checks_done: 0,
        expected_checks_total: 0,
        expected_commit_requests: 0,
        expected_merge_requests: RequestCount::Exact(0),
        expected_check_run_requests: RequestCount::Exact(0),
        ..RunnerCase::default()
    })]
    #[case::already_merged_pull_is_published(RunnerCase {
        pull_already_merged: true,
        expected_stage: PublicationStage::Reflection,
        expected_checks_done: 0,
        expected_checks_total: 0,
        expected_commit_requests: 0,
        expected_merge_requests: RequestCount::Exact(0),
        expected_check_run_requests: RequestCount::Exact(0),
        ..RunnerCase::default()
    })]
    #[case::article_change_after_confirmation_fails(RunnerCase {
        article_changed: true,
        expected_status: PublicationStatus::Failed,
        expected_stage: PublicationStage::CiWait,
        expected_failure: Some(RunnerFailure::ArticleChanged),
        expected_checks_done: 0,
        expected_checks_total: 0,
        expected_merge_requests: RequestCount::Exact(0),
        expected_check_run_requests: RequestCount::Exact(0),
        ..RunnerCase::default()
    })]
    #[case::other_change_after_confirmation_fails(RunnerCase {
        unexpected_changes: true,
        expected_status: PublicationStatus::Failed,
        expected_stage: PublicationStage::CiWait,
        expected_failure: Some(RunnerFailure::UnexpectedChanges),
        expected_checks_done: 0,
        expected_checks_total: 0,
        expected_merge_requests: RequestCount::Exact(0),
        expected_check_run_requests: RequestCount::Exact(0),
        ..RunnerCase::default()
    })]
    #[case::generated_path_change_waits_and_merges(RunnerCase {
        generated_only_changes: true,
        expected_waiting_for_generated_commits: true,
        ..RunnerCase::default()
    })]
    #[case::restart_without_confirmed_commit_reflects_first(RunnerCase {
        restarting: true,
        expected_commit_requests: 1,
        ..RunnerCase::default()
    })]
    #[case::restart_with_confirmed_commit_skips_reflection(RunnerCase {
        restarting: true,
        has_confirmed_commit: true,
        expected_commit_requests: 0,
        ..RunnerCase::default()
    })]
    #[case::published_article_keeps_its_path_and_date(RunnerCase {
        published_article_update: true,
        expected_commit_requests: 0,
        ..RunnerCase::default()
    })]
    #[case::published_article_without_date_keeps_no_date(RunnerCase {
        published_article_update: true,
        published_article_without_date: true,
        expected_commit_requests: 0,
        ..RunnerCase::default()
    })]
    #[case::check_head_advance_after_failure_restarts_waiting(RunnerCase {
        head_advances_after_failed_check: true,
        generated_only_changes: true,
        expected_check_run_requests: RequestCount::Exact(4),
        expected_waiting_for_generated_commits: true,
        ..RunnerCase::default()
    })]
    #[case::new_workflow_blocks_merge_until_timeout(RunnerCase {
        late_workflow_check: true,
        expected_status: PublicationStatus::Failed,
        expected_stage: PublicationStage::CiWait,
        expected_failure: Some(RunnerFailure::Timeout),
        expected_checks_done: 1,
        expected_checks_total: 2,
        expected_commit_requests: 1,
        expected_merge_requests: RequestCount::Exact(0),
        expected_check_run_requests: RequestCount::AtLeast(2),
        ..RunnerCase::default()
    })]
    #[tokio::test]
    async fn runs_publication_with_short_polling(#[case] case: RunnerCase) -> TestResult {
        run_publication_case(case).await
    }

    #[tokio::test]
    async fn merge_request_connection_failures_are_retried_until_grace_expires() -> TestResult {
        run_publication_case(RunnerCase {
            merge_request_connection_failures: true,
            expected_status: PublicationStatus::Failed,
            expected_stage: PublicationStage::Merge,
            expected_failure: Some(RunnerFailure::Connection),
            expected_checks_done: 1,
            expected_checks_total: 1,
            expected_commit_requests: 1,
            expected_merge_requests: RequestCount::AtLeast(2),
            expected_check_run_requests: RequestCount::AtLeast(2),
            ..RunnerCase::default()
        })
        .await
    }

    async fn run_publication_case(case: RunnerCase) -> TestResult {
        let RunnerCase {
            rate_limit_after_connection_failure,
            merge_rejected_after_the_pr_is_merged,
            connection_failures_persist,
            startup_failure,
            pull_closed,
            pull_conflict,
            pull_already_merged,
            article_changed,
            unexpected_changes,
            generated_only_changes,
            restarting,
            has_confirmed_commit,
            merge_request_connection_failures,
            published_article_update,
            published_article_without_date,
            head_advances_after_failed_check,
            late_workflow_check,
            wait_for_all_failed_checks,
            expected_status,
            expected_stage,
            expected_failure: expected_failure_case,
            expected_checks_done,
            expected_checks_total,
            expected_commit_requests,
            expected_merge_requests,
            expected_check_run_requests,
            expected_waiting_for_generated_commits,
        } = case;
        let published_article_content = if published_article_without_date {
            PUBLISHED_ARTICLE_WITHOUT_DATE
        } else {
            PUBLISHED_ARTICLE_CONTENT
        };
        let terminal_on_first_poll = pull_closed || pull_conflict || pull_already_merged;
        let post_commit_head = if published_article_update {
            "head-sha"
        } else if head_advances_after_failed_check {
            "old-head-sha"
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
                        "html_url":"https://example.test/pull/6",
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
        let check_run_request_count = Arc::new(AtomicUsize::new(0));
        if head_advances_after_failed_check {
            for head in ["old-head-sha", "new-head-sha"] {
                Mock::given(method("GET"))
                    .and(path(format!(
                        "/repos/writer/notes/compare/confirmed-sha...{head}"
                    )))
                    .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                        "status":"ahead",
                        "merge_base_commit":{"sha":"confirmed-sha"},
                        "files":[{"filename":"generated/embeddings.json","status":"added"}]
                    })))
                    .mount(&github)
                    .await;
                Mock::given(method("GET"))
                    .and(path(format!("/repos/writer/notes/compare/main...{head}")))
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
            }
            Mock::given(method("GET"))
                .and(path(
                    "/repos/writer/notes/commits/new-head-sha/check-suites",
                ))
                .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                    "total_count":1,
                    "check_suites":[{
                        "id":12,
                        "latest_check_runs_count":1,
                        "status":"completed",
                        "conclusion":"success",
                        "app":{"slug":"github-actions"},
                        "url":"https://example.test/suite/12"
                    }]
                })))
                .mount(&github)
                .await;
            let check_run_counter = Arc::clone(&check_run_request_count);
            Mock::given(method("GET"))
                .and(path("/repos/writer/notes/commits/new-head-sha/check-runs"))
                .respond_with(move |_request: &wiremock::Request| {
                    check_run_counter.fetch_add(1, Ordering::SeqCst);
                    ResponseTemplate::new(200).set_body_json(json!({
                        "total_count":1,
                        "check_runs":[{
                            "name":"verify",
                            "html_url":"https://example.test/check/12",
                            "status":"completed",
                            "conclusion":"success"
                        }]
                    }))
                })
                .mount(&github)
                .await;
            Mock::given(method("GET"))
                .and(path("/repos/writer/notes/commits/new-head-sha/status"))
                .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                    "state":"success",
                    "total_count":0,
                    "statuses":[]
                })))
                .mount(&github)
                .await;
        }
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
        let head_advanced = Arc::new(AtomicBool::new(false));
        let pull_merge_state = Arc::clone(&merge_rejected_state);
        let commit_state = Arc::clone(&commit_created);
        let pull_head_advanced = Arc::clone(&head_advanced);
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls/7"))
            .respond_with(move |_request: &wiremock::Request| {
                let head_sha = if commit_state.load(Ordering::SeqCst) {
                    if head_advances_after_failed_check && pull_head_advanced.load(Ordering::SeqCst)
                    {
                        "new-head-sha"
                    } else {
                        post_commit_head
                    }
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
                        "latest_check_runs_count":if startup_failure {
                            0
                        } else if (late_workflow_check && request_index > 0)
                            || wait_for_all_failed_checks
                        {
                            2
                        } else {
                            1
                        },
                        "status":if wait_for_all_failed_checks && request_index == 0 {
                            "in_progress"
                        } else {
                            "completed"
                        },
                        "conclusion":if startup_failure {
                            Some("startup_failure")
                        } else if wait_for_all_failed_checks && request_index == 0 {
                            None
                        } else if wait_for_all_failed_checks || head_advances_after_failed_check {
                            Some("failure")
                        } else {
                            Some("success")
                        },
                        "app":{"slug":"github-actions"},
                        "url":"https://example.test/suite/11"
                    }]
                }))
            })
            .mount(&github)
            .await;
        let check_run_request_counter = Arc::clone(&check_run_request_count);
        let check_run_head_advanced = Arc::clone(&head_advanced);
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/commits/{post_commit_head}/check-runs"
            )))
            .respond_with(move |_request: &wiremock::Request| {
                let request_index = check_run_request_counter.fetch_add(1, Ordering::SeqCst);
                if head_advances_after_failed_check {
                    if request_index == 1 {
                        check_run_head_advanced.store(true, Ordering::SeqCst);
                    }
                    return ResponseTemplate::new(200).set_body_json(json!({
                        "total_count":1,
                        "check_runs":[{
                            "name":"verify",
                            "html_url":"https://example.test/check/11",
                            "status":"completed",
                            "conclusion":"cancelled"
                        }]
                    }));
                }
                if startup_failure {
                    return ResponseTemplate::new(200).set_body_json(json!({
                        "total_count":0,
                        "check_runs":[]
                    }));
                }
                if wait_for_all_failed_checks {
                    return ResponseTemplate::new(200).set_body_json(json!({
                        "total_count":2,
                        "check_runs":[
                            {
                                "name":"lint",
                                "html_url":"https://example.test/check/lint",
                                "status":"completed",
                                "conclusion":"failure"
                            },
                            {
                                "name":"test",
                                "html_url":"https://example.test/check/test",
                                "status":if request_index == 0 {"in_progress"} else {"completed"},
                                "conclusion":if request_index == 0 {
                                    Option::<&str>::None
                                } else {
                                    Some("action_required")
                                }
                            }
                        ]
                    }));
                }
                if late_workflow_check && request_index > 0 {
                    return ResponseTemplate::new(200).set_body_json(json!({
                        "total_count":2,
                        "check_runs":[
                            {
                                "name":"verify",
                                "html_url":"https://example.test/check/11",
                                "status":"completed",
                                "conclusion":"success"
                            },
                            {
                                "name":"deploy",
                                "html_url":"https://example.test/check/12",
                                "status":"queued",
                                "conclusion":null
                            }
                        ]
                    }));
                }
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
                    || late_workflow_check
                    || wait_for_all_failed_checks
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
                } else if late_workflow_check {
                    Duration::from_millis(10)
                } else {
                    Duration::from_millis(1)
                },
                timeout: if late_workflow_check {
                    Duration::from_secs(2)
                } else {
                    Duration::from_secs(5)
                },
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
        let completed = timeout(Duration::from_secs(6), async {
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

        let mut actual = completed;
        actual.started_at = 0;
        let expected_failure = expected_failure_case.map(|failure| match failure {
            RunnerFailure::Connection => super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::GitHubConnection,
                details: "remote API returned HTTP status 500".to_owned(),
                paths: Vec::new(),
                checks: Vec::new(),
            },
            RunnerFailure::CheckFailure => super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::CheckFailure,
                details: "One or more check runs or commit statuses did not succeed".to_owned(),
                paths: Vec::new(),
                checks: vec![super::state::FailedCheck {
                    name: "github-actions".to_owned(),
                    url: "https://github.com/writer/notes/commit/confirmed-sha/checks".to_owned(),
                }],
            },
            RunnerFailure::AllChecksFailed => super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::CheckFailure,
                details: "One or more check runs or commit statuses did not succeed".to_owned(),
                paths: Vec::new(),
                checks: vec![
                    super::state::FailedCheck {
                        name: "lint".to_owned(),
                        url: "https://example.test/check/lint".to_owned(),
                    },
                    super::state::FailedCheck {
                        name: "test".to_owned(),
                        url: "https://example.test/check/test".to_owned(),
                    },
                ],
            },
            RunnerFailure::PullClosed => super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::PullClosed,
                details: "The pull request was closed before it was merged".to_owned(),
                paths: Vec::new(),
                checks: Vec::new(),
            },
            RunnerFailure::Conflict => super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::Conflict,
                details: "The pull request has merge conflicts".to_owned(),
                paths: Vec::new(),
                checks: Vec::new(),
            },
            RunnerFailure::ArticleChanged => super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::ArticleChanged,
                details: "The article file changed after the confirmed commit".to_owned(),
                paths: Vec::new(),
                checks: Vec::new(),
            },
            RunnerFailure::UnexpectedChanges => super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::UnexpectedChanges,
                details: String::new(),
                paths: vec!["notes/other.md".to_owned()],
                checks: Vec::new(),
            },
            RunnerFailure::Timeout => super::state::PublicationFailure {
                kind: super::state::PublicationFailureKind::Timeout,
                details: "Publication exceeded its 60 minute limit".to_owned(),
                paths: Vec::new(),
                checks: Vec::new(),
            },
        });

        let expected = super::state::PublicationProgress {
            destination_id: "site-example".to_owned(),
            pull_number: 7,
            pull_url: "https://example.test/pull/7".to_owned(),
            slug: if published_article_update {
                "original-article"
            } else {
                "example-article"
            }
            .to_owned(),
            date_to_apply: expected_date.map(str::to_owned),
            path: if published_article_update {
                "posts/original-article.mdx"
            } else {
                ARTICLE_PATH
            }
            .to_owned(),
            article_paths: vec![
                if published_article_update {
                    "posts/original-article.mdx"
                } else {
                    ARTICLE_PATH
                }
                .to_owned(),
            ],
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
            stage: expected_stage,
            checks_done: expected_checks_done,
            checks_total: expected_checks_total,
            waiting_for_generated_commits: expected_waiting_for_generated_commits,
            failure: expected_failure,
        };
        assert_eq!(actual, expected);
        assert_eq!(
            commit_request_count.load(Ordering::SeqCst),
            expected_commit_requests
        );
        assert_request_count(
            merge_request_count.load(Ordering::SeqCst),
            expected_merge_requests,
        );
        assert_request_count(
            check_run_request_count.load(Ordering::SeqCst),
            expected_check_run_requests,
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

        let mut expected = progress;
        expected.status = expected_status;
        expected.failure = expected_failure;
        assert_eq!(completed, expected);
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
