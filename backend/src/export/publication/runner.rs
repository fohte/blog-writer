use std::time::{Duration, Instant};

use tokio::time::sleep;

use super::{
    PublicationService,
    state::{
        FailedCheck, PublicationFailure, PublicationFailureKind, PublicationProgress,
        PublicationStage, PublicationStatus,
    },
    unix_seconds,
};

mod step;

use step::{StableSnapshot, StepError, Tick, tick};

pub(super) async fn run(
    service: PublicationService,
    article_id: String,
    mut progress: PublicationProgress,
) {
    let mut stable_snapshot: StableSnapshot = None;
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
                let elapsed = Duration::from_secs(
                    unix_seconds().saturating_sub(progress.started_at).max(0) as u64,
                );
                delay = wait.min(service.inner.timing.timeout.saturating_sub(elapsed));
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
                tracing::warn!(
                    article_id,
                    wait_seconds = delay.as_secs(),
                    "GitHub rate limit active; delaying publication"
                );
            }
        }
        sleep(delay).await;
    }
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
    let completed = status == PublicationStatus::Published;
    progress.status = status;
    progress.failure = failure;
    if completed {
        tracing::info!(article_id, "article publication completed");
    } else {
        tracing::warn!(article_id, failure = ?progress.failure, "article publication failed");
    }
    while !persist(service, article_id, progress).await {
        sleep(Duration::from_secs(1)).await;
    }
}

pub(super) fn failure(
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
