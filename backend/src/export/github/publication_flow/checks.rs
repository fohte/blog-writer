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
        let suites = self.check_suites(owner, repo, head_oid, &token).await?;
        let (runs, check_run_count) = self.check_runs(owner, repo, head_oid, &token).await?;
        let suite_check_run_count = suites
            .iter()
            .map(|suite| suite.latest_check_runs_count)
            .sum::<usize>();
        let mut suite_snapshots = Vec::with_capacity(suites.len());
        let mut failed_checks = Vec::new();
        let mut github_actions_completed = false;
        let mut relevant_suites_completed = true;
        let mut has_failed_suite_without_runs = false;

        for suite in suites {
            let has_checks = suite.latest_check_runs_count > 0;
            if suite.app.slug == "github-actions" {
                github_actions_completed |= suite.status == "completed";
                if !has_checks
                    && matches!(
                        suite.conclusion.as_deref(),
                        Some("failure" | "startup_failure" | "action_required")
                    )
                {
                    has_failed_suite_without_runs = true;
                    failed_checks.push(FailedCheck {
                        name: suite.app.slug.clone(),
                        url: format!("https://github.com/{owner}/{repo}/commit/{head_oid}/checks"),
                    });
                }
            }
            if (suite.app.slug == "github-actions" || has_checks) && suite.status != "completed" {
                relevant_suites_completed = false;
            }
            suite_snapshots.push(SuiteSnapshot {
                app_slug: suite.app.slug,
                status: suite.status,
                conclusion: suite.conclusion.clone(),
                run_count: suite.latest_check_runs_count,
            });
        }

        let completed_runs = runs.iter().filter(|run| run.status == "completed").count();
        let run_snapshots = runs
            .into_iter()
            .map(|run| {
                let url = run
                    .html_url
                    .clone()
                    .or_else(|| run.details_url.clone())
                    .unwrap_or_default();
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
                RunSnapshot {
                    name: run.name,
                    url,
                    status: run.status,
                    conclusion: run.conclusion,
                }
            })
            .collect::<Vec<_>>();

        let status_response = self.commit_status(owner, repo, head_oid, &token).await?;
        let status_state = status_response.state;
        let statuses = latest_statuses(status_response.statuses);
        let status_count = statuses.len();
        let has_pending_status = statuses.iter().any(|status| status.state == "pending");
        let completed_statuses = statuses
            .iter()
            .filter(|status| status.state != "pending")
            .count();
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
        let total = check_run_count + status_count;
        let completed = completed_runs + completed_statuses;
        let ready = (check_run_count > 0 || has_failed_suite_without_runs)
            && suite_check_run_count == check_run_count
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
            status_count,
            status_state,
            statuses,
        })
    }

    async fn check_suites(
        &self,
        owner: &str,
        repo: &str,
        head_oid: &str,
        token: &str,
    ) -> Result<Vec<CheckSuite>, ExportError> {
        let mut suites = Vec::new();
        let mut page = 1;
        loop {
            let mut url = self.github_url(owner, repo, &["commits", head_oid, "check-suites"])?;
            url.query_pairs_mut()
                .append_pair("per_page", "100")
                .append_pair("page", &page.to_string());
            let response = self
                .send_github(self.github_request(Method::GET, url, token))
                .await?;
            let response = super::super::successful_response(response).await?;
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
        Ok(suites)
    }

    async fn check_runs(
        &self,
        owner: &str,
        repo: &str,
        head_oid: &str,
        token: &str,
    ) -> Result<(Vec<CheckRun>, usize), ExportError> {
        let mut runs = Vec::new();
        let mut total_count = 0;
        let mut page = 1;
        loop {
            let mut url = self.github_url(owner, repo, &["commits", head_oid, "check-runs"])?;
            url.query_pairs_mut()
                .append_pair("per_page", "100")
                .append_pair("page", &page.to_string());
            let response = self
                .send_github(self.github_request(Method::GET, url, token))
                .await?;
            let response = super::super::successful_response(response).await?;
            let result = response
                .json::<CheckRunList>()
                .await
                .map_err(|_| ExportError::InvalidResponse)?;
            if page == 1 {
                total_count = result.total_count;
            }
            let count = result.check_runs.len();
            runs.extend(result.check_runs);
            if count < 100 || runs.len() >= result.total_count {
                break;
            }
            page += 1;
        }
        Ok((runs, total_count))
    }

    async fn commit_status(
        &self,
        owner: &str,
        repo: &str,
        head_oid: &str,
        token: &str,
    ) -> Result<StatusResponse, ExportError> {
        let mut statuses = Vec::new();
        let mut total_count = 0;
        let mut state = String::new();
        let mut page = 1;
        loop {
            let mut url = self.github_url(owner, repo, &["commits", head_oid, "status"])?;
            url.query_pairs_mut()
                .append_pair("per_page", "100")
                .append_pair("page", &page.to_string());
            let response = self
                .send_github(self.github_request(Method::GET, url, token))
                .await?;
            let result = super::super::successful_response(response)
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
        Ok(StatusResponse {
            state,
            total_count,
            statuses,
        })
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
