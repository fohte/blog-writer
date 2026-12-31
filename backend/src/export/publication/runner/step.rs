use crate::{
    config::ExportDestination,
    export::github::publication_flow::{
        ChangeValidation, CheckSnapshot, MergeRequestResult, MergeResult, PublicationPull,
        ReflectionError, ReflectionResult,
    },
};

use super::{PublicationService, failure, persist};
use crate::export::publication::state::{
    PublicationFailure, PublicationFailureKind, PublicationProgress, PublicationStage,
};

pub(super) type StableSnapshot = Option<(String, CheckSnapshot)>;

pub(super) enum Tick {
    Continue,
    Published,
    Failed(PublicationFailure),
}

pub(super) struct StepError {
    pub(super) details: String,
    pub(super) reset_stable_snapshot: bool,
}

impl StepError {
    fn connection(error: impl ToString) -> Self {
        Self {
            details: error.to_string(),
            reset_stable_snapshot: true,
        }
    }

    fn merge_connection(error: impl ToString) -> Self {
        Self {
            details: error.to_string(),
            reset_stable_snapshot: false,
        }
    }
}

struct MergeReconciliation<'a> {
    destination: &'a ExportDestination,
    requested_head: &'a str,
    message: String,
}

pub(super) async fn tick(
    service: &PublicationService,
    article_id: &str,
    progress: &mut PublicationProgress,
    stable_snapshot: &mut StableSnapshot,
    merge_request: &mut Option<(String, String)>,
) -> Result<Tick, StepError> {
    let destination = service
        .inner
        .export
        .destinations()
        .iter()
        .find(|destination| destination.id == progress.destination_id)
        .cloned()
        .ok_or_else(|| StepError::connection("Export destination is no longer configured"))?;
    let pull = service
        .inner
        .export
        .pull_for_publication(&destination, progress.pull_number)
        .await
        .map_err(StepError::connection)?;
    if let Some(terminal) = pull_terminal_result(&pull) {
        return Ok(terminal);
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
                return Err(StepError::connection(error));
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
            .map_err(StepError::merge_connection)?;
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
        .map_err(StepError::connection)?;
    if let Some(failure) = change_failure(
        changes,
        "The article file changed after the confirmed commit",
    ) {
        return Ok(Tick::Failed(failure));
    }
    if pull.head_oid != confirmed_commit {
        progress.waiting_for_generated_commits = true;
    }

    let snapshot = service
        .inner
        .export
        .publication_check_snapshot(&destination, &pull.head_oid)
        .await
        .map_err(StepError::connection)?;
    progress.checks_done = snapshot.completed;
    progress.checks_total = snapshot.total;
    persist(service, article_id, progress).await;
    if !snapshot.failures.is_empty() {
        let latest_pull = service
            .inner
            .export
            .pull_for_publication(&destination, progress.pull_number)
            .await
            .map_err(StepError::connection)?;
        if let Some(terminal) = pull_terminal_result(&latest_pull) {
            return Ok(terminal);
        }
        if latest_pull.head_oid != pull.head_oid {
            progress.waiting_for_generated_commits = true;
            *stable_snapshot = None;
            persist(service, article_id, progress).await;
            return Ok(Tick::Continue);
        }
        return Ok(Tick::Failed(failure(
            PublicationFailureKind::CheckFailure,
            "One or more check runs or commit statuses did not succeed".to_owned(),
            Vec::new(),
            snapshot.failures,
        )));
    }
    if !snapshot.ready {
        *stable_snapshot = None;
        return Ok(Tick::Continue);
    }
    if stable_snapshot.as_ref() != Some(&(pull.head_oid.clone(), snapshot.clone())) {
        *stable_snapshot = Some((pull.head_oid.clone(), snapshot));
        return Ok(Tick::Continue);
    }

    let latest_pull = service
        .inner
        .export
        .pull_for_publication(&destination, progress.pull_number)
        .await
        .map_err(StepError::connection)?;
    if let Some(terminal) = pull_terminal_result(&latest_pull) {
        return Ok(terminal);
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
        .map_err(StepError::connection)?;
    if let Some(failure) = change_failure(final_changes, "The article file changed before merge") {
        return Ok(Tick::Failed(failure));
    }

    progress.stage = PublicationStage::Merge;
    persist(service, article_id, progress).await;
    let request = service
        .inner
        .export
        .request_publication_merge(&destination, progress.pull_number, &latest_pull.head_oid)
        .await
        .map_err(StepError::merge_connection)?;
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

async fn reconcile_merge_result(
    service: &PublicationService,
    article_id: &str,
    progress: &mut PublicationProgress,
    stable_snapshot: &mut StableSnapshot,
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
        .map_err(StepError::connection)?;
    if let Some(terminal) = pull_terminal_result(&pull) {
        return Ok(terminal);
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

fn pull_terminal_result(pull: &PublicationPull) -> Option<Tick> {
    if pull.merged {
        Some(Tick::Published)
    } else if !pull.open {
        Some(Tick::Failed(failure(
            PublicationFailureKind::PullClosed,
            "The pull request was closed before it was merged".to_owned(),
            Vec::new(),
            Vec::new(),
        )))
    } else if pull.conflict {
        Some(Tick::Failed(failure(
            PublicationFailureKind::Conflict,
            "The pull request has merge conflicts".to_owned(),
            Vec::new(),
            Vec::new(),
        )))
    } else {
        None
    }
}

fn change_failure(
    validation: ChangeValidation,
    article_changed_details: &str,
) -> Option<PublicationFailure> {
    match validation {
        ChangeValidation::Valid => None,
        ChangeValidation::ArticleChanged => Some(failure(
            PublicationFailureKind::ArticleChanged,
            article_changed_details.to_owned(),
            Vec::new(),
            Vec::new(),
        )),
        ChangeValidation::Unexpected { paths, details } => Some(failure(
            PublicationFailureKind::UnexpectedChanges,
            details,
            paths,
            Vec::new(),
        )),
    }
}
