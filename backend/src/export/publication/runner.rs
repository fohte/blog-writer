use std::time::{Duration, Instant};

use tokio::time::sleep;

use crate::{
    config::ExportDestination,
    export::github::publication_flow::{
        ChangeValidation, CheckSnapshot, MergeRequestResult, MergeResult, ReflectionError,
        ReflectionResult,
    },
};

use super::{
    PublicationService,
    state::{
        FailedCheck, PublicationFailure, PublicationFailureKind, PublicationProgress,
        PublicationStage, PublicationStatus,
    },
    unix_seconds,
};

enum Tick {
    Continue,
    ContinueAfter(Duration),
    Published,
    Failed(PublicationFailure),
}

enum StepError {
    Connection(String),
    RateLimited(Duration),
}

struct MergeReconciliation<'a> {
    destination: &'a ExportDestination,
    requested_head: &'a str,
    message: String,
}

pub(super) async fn run(
    service: PublicationService,
    article_id: String,
    mut progress: PublicationProgress,
) {
    let mut stable_snapshot: Option<(String, CheckSnapshot)> = None;
    let mut merge_request: Option<(String, String)> = None;
    let mut connection_failed_at: Option<Instant> = None;
    if progress.stage == PublicationStage::Merge {
        progress.stage = PublicationStage::CiWait;
        persist(&service, &article_id, &progress).await;
    }

    loop {
        let mut delay = service.inner.timing.poll_interval;
        if timed_out(&progress, service.inner.timing.timeout) {
            finish(
                &service,
                &article_id,
                &mut progress,
                PublicationStatus::Failed,
                Some(failure(
                    PublicationFailureKind::Timeout,
                    "Publication exceeded its 60 minute limit".to_owned(),
                    Vec::new(),
                    Vec::new(),
                )),
            )
            .await;
            return;
        }
        match tick(
            &service,
            &article_id,
            &mut progress,
            &mut stable_snapshot,
            &mut merge_request,
        )
        .await
        {
            Ok(Tick::Continue) => {
                connection_failed_at = None;
            }
            Ok(Tick::ContinueAfter(wait)) => {
                connection_failed_at = None;
                delay = wait;
            }
            Ok(Tick::Published) => {
                finish(
                    &service,
                    &article_id,
                    &mut progress,
                    PublicationStatus::Published,
                    None,
                )
                .await;
                return;
            }
            Ok(Tick::Failed(failure)) => {
                finish(
                    &service,
                    &article_id,
                    &mut progress,
                    PublicationStatus::Failed,
                    Some(failure),
                )
                .await;
                return;
            }
            Err(StepError::Connection(details)) => {
                stable_snapshot = None;
                let failed_at = connection_failed_at.get_or_insert_with(Instant::now);
                if failed_at.elapsed() >= service.inner.timing.connection_grace {
                    finish(
                        &service,
                        &article_id,
                        &mut progress,
                        PublicationStatus::Failed,
                        Some(failure(
                            PublicationFailureKind::GitHubConnection,
                            details,
                            Vec::new(),
                            Vec::new(),
                        )),
                    )
                    .await;
                    return;
                }
            }
            Err(StepError::RateLimited(wait)) => {
                stable_snapshot = None;
                connection_failed_at = None;
                let elapsed = Duration::from_secs(
                    unix_seconds().saturating_sub(progress.started_at).max(0) as u64,
                );
                delay = wait
                    .max(service.inner.timing.poll_interval)
                    .min(service.inner.timing.timeout.saturating_sub(elapsed));
            }
        }
        sleep(delay).await;
    }
}

async fn tick(
    service: &PublicationService,
    article_id: &str,
    progress: &mut PublicationProgress,
    stable_snapshot: &mut Option<(String, CheckSnapshot)>,
    merge_request: &mut Option<(String, String)>,
) -> Result<Tick, StepError> {
    let destination = service
        .inner
        .export
        .destinations()
        .iter()
        .find(|destination| destination.id == progress.destination_id)
        .cloned()
        .ok_or_else(|| {
            StepError::Connection("Export destination is no longer configured".to_owned())
        })?;
    let pull = service
        .inner
        .export
        .pull_for_publication(&destination, progress.pull_number)
        .await
        .map_err(|error| StepError::Connection(error.to_string()))?;
    if pull.merged {
        return Ok(Tick::Published);
    }
    if !pull.open {
        return Ok(Tick::Failed(failure(
            PublicationFailureKind::PullClosed,
            "The pull request was closed before it was merged".to_owned(),
            Vec::new(),
            Vec::new(),
        )));
    }
    if pull.conflict {
        return Ok(Tick::Failed(failure(
            PublicationFailureKind::Conflict,
            "The pull request has merge conflicts".to_owned(),
            Vec::new(),
            Vec::new(),
        )));
    }

    if progress.stage == PublicationStage::Reflection || progress.confirmed_commit.is_none() {
        match service
            .inner
            .export
            .reflect_publication(&destination, article_id, progress)
            .await
        {
            Ok(ReflectionResult::Committed(oid) | ReflectionResult::AlreadyReflected(oid)) => {
                progress.confirmed_commit = Some(oid);
                progress.stage = PublicationStage::CiWait;
                persist(service, article_id, progress).await;
                return Ok(Tick::Continue);
            }
            Ok(ReflectionResult::Retry) => return Ok(Tick::Continue),
            Err(ReflectionError::ArticleChanged) => {
                return Ok(Tick::Failed(failure(
                    PublicationFailureKind::ArticleChanged,
                    "The article file changed after publication started".to_owned(),
                    Vec::new(),
                    Vec::new(),
                )));
            }
            Err(ReflectionError::ArticlePathOccupied) => {
                return Ok(Tick::Failed(failure(
                    PublicationFailureKind::UnexpectedChanges,
                    "The publication path became occupied".to_owned(),
                    vec![progress.path.clone()],
                    Vec::new(),
                )));
            }
            Err(ReflectionError::PullClosed) => {
                return Ok(Tick::Failed(failure(
                    PublicationFailureKind::PullClosed,
                    "The pull request was closed before it was merged".to_owned(),
                    Vec::new(),
                    Vec::new(),
                )));
            }
            Err(ReflectionError::GitHub(error)) => {
                return Err(StepError::Connection(error.to_string()));
            }
        }
    }

    if let Some((merge_oid, uuid)) = merge_request.clone() {
        if pull.head_oid != merge_oid {
            merge_request.take();
            progress.stage = PublicationStage::CiWait;
            progress.waiting_for_generated_commits = true;
            *stable_snapshot = None;
            persist(service, article_id, progress).await;
            return Ok(Tick::Continue);
        }
        let result = service
            .inner
            .export
            .publication_merge_result(&destination, progress.pull_number, &uuid)
            .await
            .map_err(|error| StepError::Connection(error.to_string()))?;
        return match result {
            MergeResult::Pending => Ok(Tick::Continue),
            MergeResult::Merged => Ok(Tick::Published),
            MergeResult::Enqueued(message) | MergeResult::Failed(message) => {
                reconcile_merge_result(
                    service,
                    article_id,
                    progress,
                    stable_snapshot,
                    merge_request,
                    MergeReconciliation {
                        destination: &destination,
                        requested_head: &merge_oid,
                        message,
                    },
                )
                .await
            }
        };
    }

    let Some(confirmed_commit) = progress.confirmed_commit.as_deref() else {
        progress.stage = PublicationStage::Reflection;
        persist(service, article_id, progress).await;
        return Ok(Tick::Continue);
    };
    let changes = service
        .inner
        .export
        .validate_publication_changes(
            &destination,
            &pull.head_oid,
            confirmed_commit,
            &progress.article_paths,
        )
        .await
        .map_err(|error| StepError::Connection(error.to_string()))?;
    match changes {
        ChangeValidation::Valid => {}
        ChangeValidation::ArticleChanged => {
            return Ok(Tick::Failed(failure(
                PublicationFailureKind::ArticleChanged,
                "The article file changed after the confirmed commit".to_owned(),
                Vec::new(),
                Vec::new(),
            )));
        }
        ChangeValidation::Unexpected { paths, details } => {
            return Ok(Tick::Failed(failure(
                PublicationFailureKind::UnexpectedChanges,
                details,
                paths,
                Vec::new(),
            )));
        }
    }
    if pull.head_oid != confirmed_commit {
        progress.waiting_for_generated_commits = true;
    }

    let snapshot = service
        .inner
        .export
        .publication_check_snapshot(&destination, &pull.head_oid)
        .await
        .map_err(|error| match error {
            crate::export::ExportError::RateLimited(wait) => StepError::RateLimited(wait),
            error => StepError::Connection(error.to_string()),
        })?;
    let poll_interval = anonymous_poll_interval(
        snapshot.anonymous_requests,
        service
            .inner
            .active_articles
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .len(),
        service.inner.timing.poll_interval,
    );
    progress.checks_done = snapshot.completed;
    progress.checks_total = snapshot.total;
    persist(service, article_id, progress).await;
    if !snapshot.ready {
        *stable_snapshot = None;
        return Ok(Tick::ContinueAfter(poll_interval));
    }
    if stable_snapshot.as_ref() != Some(&(pull.head_oid.clone(), snapshot.clone())) {
        *stable_snapshot = Some((pull.head_oid.clone(), snapshot));
        return Ok(Tick::ContinueAfter(poll_interval));
    }
    if !snapshot.failures.is_empty() {
        return Ok(Tick::Failed(failure(
            PublicationFailureKind::CheckFailure,
            "One or more check runs or commit statuses did not succeed".to_owned(),
            Vec::new(),
            snapshot.failures,
        )));
    }

    let latest_pull = service
        .inner
        .export
        .pull_for_publication(&destination, progress.pull_number)
        .await
        .map_err(|error| StepError::Connection(error.to_string()))?;
    if latest_pull.merged {
        return Ok(Tick::Published);
    }
    if !latest_pull.open {
        return Ok(Tick::Failed(failure(
            PublicationFailureKind::PullClosed,
            "The pull request was closed before it was merged".to_owned(),
            Vec::new(),
            Vec::new(),
        )));
    }
    if latest_pull.conflict {
        return Ok(Tick::Failed(failure(
            PublicationFailureKind::Conflict,
            "The pull request has merge conflicts".to_owned(),
            Vec::new(),
            Vec::new(),
        )));
    }
    if latest_pull.head_oid != pull.head_oid {
        progress.waiting_for_generated_commits = true;
        *stable_snapshot = None;
        persist(service, article_id, progress).await;
        return Ok(Tick::Continue);
    }
    let final_changes = service
        .inner
        .export
        .validate_publication_changes(
            &destination,
            &latest_pull.head_oid,
            confirmed_commit,
            &progress.article_paths,
        )
        .await
        .map_err(|error| StepError::Connection(error.to_string()))?;
    match final_changes {
        ChangeValidation::Valid => {}
        ChangeValidation::ArticleChanged => {
            return Ok(Tick::Failed(failure(
                PublicationFailureKind::ArticleChanged,
                "The article file changed before merge".to_owned(),
                Vec::new(),
                Vec::new(),
            )));
        }
        ChangeValidation::Unexpected { paths, details } => {
            return Ok(Tick::Failed(failure(
                PublicationFailureKind::UnexpectedChanges,
                details,
                paths,
                Vec::new(),
            )));
        }
    }

    progress.stage = PublicationStage::Merge;
    persist(service, article_id, progress).await;
    let request = service
        .inner
        .export
        .request_publication_merge(&destination, progress.pull_number, &latest_pull.head_oid)
        .await
        .map_err(|error| StepError::Connection(error.to_string()))?;
    match request {
        MergeRequestResult::Accepted(uuid) | MergeRequestResult::Existing(uuid) => {
            *merge_request = Some((latest_pull.head_oid, uuid));
            Ok(Tick::Continue)
        }
        MergeRequestResult::Merged => Ok(Tick::Published),
        MergeRequestResult::Enqueued(message)
        | MergeRequestResult::Failed(message)
        | MergeRequestResult::Rejected(message) => {
            reconcile_merge_result(
                service,
                article_id,
                progress,
                stable_snapshot,
                merge_request,
                MergeReconciliation {
                    destination: &destination,
                    requested_head: &latest_pull.head_oid,
                    message,
                },
            )
            .await
        }
    }
}

fn anonymous_poll_interval(
    requests_per_snapshot: usize,
    active_publications: usize,
    minimum: Duration,
) -> Duration {
    if requests_per_snapshot == 0 {
        return minimum;
    }
    let requests_per_hour = 50_u64;
    let requests = (requests_per_snapshot as u64).saturating_mul(active_publications.max(1) as u64);
    let seconds = 3_600_u64
        .saturating_mul(requests)
        .div_ceil(requests_per_hour);
    minimum.max(Duration::from_secs(seconds))
}

async fn reconcile_merge_result(
    service: &PublicationService,
    article_id: &str,
    progress: &mut PublicationProgress,
    stable_snapshot: &mut Option<(String, CheckSnapshot)>,
    merge_request: &mut Option<(String, String)>,
    reconciliation: MergeReconciliation<'_>,
) -> Result<Tick, StepError> {
    let MergeReconciliation {
        destination,
        requested_head,
        message,
    } = reconciliation;
    let pull = service
        .inner
        .export
        .pull_for_publication(destination, progress.pull_number)
        .await
        .map_err(|error| StepError::Connection(error.to_string()))?;
    if pull.merged {
        return Ok(Tick::Published);
    }
    if !pull.open {
        return Ok(Tick::Failed(failure(
            PublicationFailureKind::PullClosed,
            "The pull request was closed before it was merged".to_owned(),
            Vec::new(),
            Vec::new(),
        )));
    }
    if pull.conflict {
        return Ok(Tick::Failed(failure(
            PublicationFailureKind::Conflict,
            "The pull request has merge conflicts".to_owned(),
            Vec::new(),
            Vec::new(),
        )));
    }
    if pull.head_oid != requested_head {
        progress.stage = PublicationStage::CiWait;
        progress.waiting_for_generated_commits = true;
        *stable_snapshot = None;
        *merge_request = None;
        persist(service, article_id, progress).await;
        return Ok(Tick::Continue);
    }
    Ok(Tick::Failed(failure(
        PublicationFailureKind::MergeRejected,
        message,
        Vec::new(),
        Vec::new(),
    )))
}

async fn persist(
    service: &PublicationService,
    article_id: &str,
    progress: &PublicationProgress,
) -> bool {
    match super::state::put(&service.inner.sync, article_id, progress).await {
        Ok(()) => true,
        Err(error) => {
            tracing::error!(article_id, %error, "failed to save publication progress");
            false
        }
    }
}

async fn finish(
    service: &PublicationService,
    article_id: &str,
    progress: &mut PublicationProgress,
    status: PublicationStatus,
    failure: Option<PublicationFailure>,
) {
    progress.status = status;
    progress.failure = failure;
    while !persist(service, article_id, progress).await {
        sleep(Duration::from_secs(1)).await;
    }
}

fn failure(
    kind: PublicationFailureKind,
    details: String,
    paths: Vec<String>,
    checks: Vec<FailedCheck>,
) -> PublicationFailure {
    PublicationFailure {
        kind,
        details,
        paths,
        checks,
    }
}

fn timed_out(progress: &PublicationProgress, timeout: std::time::Duration) -> bool {
    let elapsed = unix_seconds().saturating_sub(progress.started_at).max(0) as u64;
    std::time::Duration::from_secs(elapsed) >= timeout
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use rstest::rstest;

    use super::anonymous_poll_interval;

    #[rstest]
    #[case::token_permissions(0, 1, 10, 10)]
    #[case::public_reads(3, 1, 10, 216)]
    #[case::parallel_publications(3, 2, 10, 432)]
    fn paces_public_check_reads_within_the_anonymous_budget(
        #[case] requests_per_snapshot: usize,
        #[case] active_publications: usize,
        #[case] minimum_seconds: u64,
        #[case] expected_seconds: u64,
    ) {
        assert_eq!(
            anonymous_poll_interval(
                requests_per_snapshot,
                active_publications,
                Duration::from_secs(minimum_seconds),
            ),
            Duration::from_secs(expected_seconds)
        );
    }
}
