use std::collections::BTreeMap;

use reqwest::Method;
use serde::Deserialize;

use crate::{config::ExportDestination, export::publication::state::FailedCheck};

use super::{CheckRun, CheckRunList, CheckSuite, CheckSuiteList, ExportError, ExportService};

#[cfg_attr(test, derive(Deserialize))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CheckSnapshot {
    pub ready: bool,
    pub total: usize,
    pub completed: usize,
    pub failures: Vec<FailedCheck>,
    suites: Vec<SuiteSnapshot>,
    runs: Vec<RunSnapshot>,
    statuses: Vec<StatusSnapshot>,
    status_count: usize,
    status_state: String,
    pub anonymous_requests: usize,
}

#[cfg_attr(test, derive(Deserialize))]
#[derive(Debug, Clone, PartialEq, Eq)]
struct SuiteSnapshot {
    app_slug: String,
    status: String,
    conclusion: Option<String>,
    run_count: usize,
}

#[cfg_attr(test, derive(Deserialize))]
#[derive(Debug, Clone, PartialEq, Eq)]
struct RunSnapshot {
    name: String,
    url: String,
    status: String,
    conclusion: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
struct StatusResponse {
    state: String,
    total_count: usize,
    statuses: Vec<CommitStatus>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
struct CommitStatus {
    context: String,
    state: String,
    target_url: Option<String>,
}

impl ExportService {
    pub(crate) async fn publication_check_snapshot(
        &self,
        destination: &ExportDestination,
        head_oid: &str,
    ) -> Result<CheckSnapshot, ExportError> {
        let (owner, repo) = destination
            .repository_parts()
            .ok_or(ExportError::InvalidConfiguration)?;
        let token = self.exchange_token(owner, repo).await?;
        let (suites, mut anonymous_requests) =
            self.check_suites(owner, repo, head_oid, &token).await?;
        let mut suite_snapshots = Vec::with_capacity(suites.len());
        let mut run_snapshots = Vec::new();
        let mut failed_checks = Vec::new();
        let mut github_actions_completed = false;
        let mut relevant_suites_completed = true;
        let mut total = 0;
        let mut completed = 0;

        for suite in suites {
            let runs = if suite.latest_check_runs_count == 0 {
                Vec::new()
            } else {
                let (runs, requests) = self.check_runs(owner, repo, suite.id, &token).await?;
                anonymous_requests += requests;
                runs
            };
            let run_count = runs.len();
            let has_checks = run_count > 0;
            if suite.app.slug == "github-actions" {
                github_actions_completed |= suite.status == "completed";
            }
            if (suite.app.slug == "github-actions" || has_checks) && suite.status != "completed" {
                relevant_suites_completed = false;
            }
            if has_checks {
                total += run_count;
            }
            suite_snapshots.push(SuiteSnapshot {
                app_slug: suite.app.slug,
                status: suite.status,
                conclusion: suite.conclusion.clone(),
                run_count,
            });

            for run in runs {
                let url = run
                    .html_url
                    .clone()
                    .or_else(|| run.details_url.clone())
                    .unwrap_or_default();
                if run.status == "completed" {
                    completed += 1;
                }
                if run.status == "completed"
                    && !matches!(
                        run.conclusion.as_deref(),
                        Some("success" | "neutral" | "skipped")
                    )
                {
                    failed_checks.push(FailedCheck {
                        name: run.name.clone(),
                        url: url.clone(),
                    });
                }
                run_snapshots.push(RunSnapshot {
                    name: run.name,
                    url,
                    status: run.status,
                    conclusion: run.conclusion,
                });
            }
        }

        let (status_response, status_requests) =
            self.commit_status(owner, repo, head_oid, &token).await?;
        anonymous_requests += status_requests;
        let statuses = latest_statuses(status_response.statuses);
        let has_pending_status = statuses.iter().any(|status| status.state == "pending");
        for status in &statuses {
            if status.state != "success" && status.state != "pending" {
                failed_checks.push(FailedCheck {
                    name: status.context.clone(),
                    url: status.target_url.clone(),
                });
            }
        }
        failed_checks.sort_by(|left, right| {
            left.name
                .cmp(&right.name)
                .then_with(|| left.url.cmp(&right.url))
        });
        failed_checks.dedup();
        let ready = total > 0
            && github_actions_completed
            && relevant_suites_completed
            && completed == total
            && !has_pending_status;

        Ok(CheckSnapshot {
            ready,
            total,
            completed,
            failures: failed_checks,
            suites: suite_snapshots,
            runs: run_snapshots,
            status_count: status_response.total_count,
            status_state: status_response.state,
            statuses,
            anonymous_requests,
        })
    }

    async fn check_suites(
        &self,
        owner: &str,
        repo: &str,
        head_oid: &str,
        token: &str,
    ) -> Result<(Vec<CheckSuite>, usize), ExportError> {
        let mut suites = Vec::new();
        let mut anonymous_requests = 0;
        let mut page = 1;
        loop {
            let mut url = self.github_url(owner, repo, &["commits", head_oid, "check-suites"])?;
            url.query_pairs_mut()
                .append_pair("per_page", "100")
                .append_pair("page", &page.to_string());
            let read = self.public_read_github(Method::GET, url, token).await?;
            anonymous_requests += usize::from(read.anonymous);
            let response = super::super::successful_response(read.response).await?;
            let result = response
                .json::<CheckSuiteList>()
                .await
                .map_err(|_| ExportError::InvalidResponse)?;
            let count = result.check_suites.len();
            suites.extend(result.check_suites);
            if count < 100 || suites.len() >= result.total_count {
                break;
            }
            page += 1;
        }
        Ok((suites, anonymous_requests))
    }

    async fn check_runs(
        &self,
        owner: &str,
        repo: &str,
        suite_id: u64,
        token: &str,
    ) -> Result<(Vec<CheckRun>, usize), ExportError> {
        let suite_id = suite_id.to_string();
        let mut runs = Vec::new();
        let mut anonymous_requests = 0;
        let mut page = 1;
        loop {
            let mut url =
                self.github_url(owner, repo, &["check-suites", &suite_id, "check-runs"])?;
            url.query_pairs_mut()
                .append_pair("per_page", "100")
                .append_pair("page", &page.to_string());
            let read = self.public_read_github(Method::GET, url, token).await?;
            anonymous_requests += usize::from(read.anonymous);
            let response = super::super::successful_response(read.response).await?;
            let result = response
                .json::<CheckRunList>()
                .await
                .map_err(|_| ExportError::InvalidResponse)?;
            let count = result.check_runs.len();
            runs.extend(result.check_runs);
            if count < 100 || runs.len() >= result.total_count {
                break;
            }
            page += 1;
        }
        Ok((runs, anonymous_requests))
    }

    async fn commit_status(
        &self,
        owner: &str,
        repo: &str,
        head_oid: &str,
        token: &str,
    ) -> Result<(StatusResponse, usize), ExportError> {
        let mut statuses = Vec::new();
        let mut anonymous_requests = 0;
        let mut total_count = 0;
        let mut state = String::new();
        let mut page = 1;
        loop {
            let mut url = self.github_url(owner, repo, &["commits", head_oid, "status"])?;
            url.query_pairs_mut()
                .append_pair("per_page", "100")
                .append_pair("page", &page.to_string());
            let read = self.public_read_github(Method::GET, url, token).await?;
            anonymous_requests += usize::from(read.anonymous);
            let result = super::super::successful_response(read.response)
                .await?
                .json::<StatusResponse>()
                .await
                .map_err(|_| ExportError::InvalidResponse)?;
            if page == 1 {
                total_count = result.total_count;
                state = result.state.clone();
            }
            let count = result.statuses.len();
            statuses.extend(result.statuses);
            if count < 100 || statuses.len() >= total_count {
                break;
            }
            page += 1;
        }
        Ok((
            StatusResponse {
                state,
                total_count,
                statuses,
            },
            anonymous_requests,
        ))
    }
}

fn latest_statuses(statuses: Vec<CommitStatus>) -> Vec<StatusSnapshot> {
    let mut latest = BTreeMap::new();
    for status in statuses {
        latest
            .entry(status.context.clone())
            .or_insert(StatusSnapshot {
                context: status.context,
                state: status.state,
                target_url: status.target_url.unwrap_or_default(),
            });
    }
    latest.into_values().collect()
}

#[cfg_attr(test, derive(Deserialize))]
#[derive(Debug, Clone, PartialEq, Eq)]
struct StatusSnapshot {
    context: String,
    state: String,
    target_url: String,
}
