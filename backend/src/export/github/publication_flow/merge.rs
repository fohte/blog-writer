use reqwest::{Method, StatusCode};
use serde::{Deserialize, Serialize};

use crate::config::ExportDestination;

use super::{ExportError, ExportService};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum MergeRequestResult {
    Accepted(String),
    Existing(String),
    Merged,
    Enqueued(String),
    Failed(String),
    Rejected(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum MergeResult {
    Pending,
    Merged,
    Enqueued(String),
    Failed(String),
}

#[derive(Debug, Serialize)]
struct MergeRequest<'a> {
    sha: &'a str,
    merge_method: &'static str,
    merge_action: &'static str,
    bypass_rules: bool,
}

#[derive(Debug, Deserialize)]
struct MergeResponse {
    status: Option<String>,
    details: Option<MergeDetails>,
    message: Option<String>,
}

#[derive(Debug, Deserialize)]
struct MergeDetails {
    uuid: Option<String>,
    message: Option<String>,
}

impl ExportService {
    pub(crate) async fn request_publication_merge(
        &self,
        destination: &ExportDestination,
        pull_number: u64,
        head_oid: &str,
    ) -> Result<MergeRequestResult, ExportError> {
        let (owner, repo) = destination
            .repository_parts()
            .ok_or(ExportError::InvalidConfiguration)?;
        let token = self.exchange_token(owner, repo).await?;
        let number = pull_number.to_string();
        let url = self.github_url(owner, repo, &["pulls", &number, "merge-async"])?;
        let body = MergeRequest {
            sha: head_oid,
            merge_method: "squash",
            merge_action: "direct_merge",
            bypass_rules: false,
        };
        let response = self
            .send_github(self.github_request(Method::PUT, url, &token).json(&body))
            .await?;
        if response.status() == StatusCode::ACCEPTED {
            let response = response
                .json::<MergeResponse>()
                .await
                .map_err(|_| ExportError::InvalidResponse)?;
            return response
                .details
                .and_then(|details| details.uuid)
                .filter(|uuid| !uuid.is_empty())
                .map(MergeRequestResult::Accepted)
                .ok_or(ExportError::InvalidResponse);
        }
        if response.status() == StatusCode::CONFLICT {
            let response = response
                .json::<MergeResponse>()
                .await
                .map_err(|_| ExportError::InvalidResponse)?;
            return response
                .details
                .and_then(|details| details.uuid)
                .filter(|uuid| !uuid.is_empty())
                .map(MergeRequestResult::Existing)
                .ok_or(ExportError::InvalidResponse);
        }
        if !response.status().is_success() {
            let status = response.status();
            let body = response
                .text()
                .await
                .map_err(|_| ExportError::GitHubRequest)?;
            if status.is_client_error() {
                return Ok(MergeRequestResult::Rejected(error_message(&body)));
            }
            return Err(ExportError::HttpStatus(status.as_u16()));
        }

        let response = response
            .json::<MergeResponse>()
            .await
            .map_err(|_| ExportError::InvalidResponse)?;
        Ok(parse_merge_response(response))
    }

    pub(crate) async fn publication_merge_result(
        &self,
        destination: &ExportDestination,
        pull_number: u64,
        uuid: &str,
    ) -> Result<MergeResult, ExportError> {
        let (owner, repo) = destination
            .repository_parts()
            .ok_or(ExportError::InvalidConfiguration)?;
        let token = self.exchange_token(owner, repo).await?;
        let number = pull_number.to_string();
        let url = self.github_url(owner, repo, &["pulls", &number, "merge-async", uuid])?;
        let response = self
            .send_github(self.github_request(Method::GET, url, &token))
            .await?;
        let status = response.status();
        if !status.is_success() {
            if status.is_client_error() {
                let body = response
                    .text()
                    .await
                    .map_err(|_| ExportError::GitHubRequest)?;
                return Ok(MergeResult::Failed(error_message(&body)));
            }
            return Err(ExportError::HttpStatus(status.as_u16()));
        }
        let response = response
            .json::<MergeResponse>()
            .await
            .map_err(|_| ExportError::InvalidResponse)?;
        Ok(match parse_merge_response(response) {
            MergeRequestResult::Merged => MergeResult::Merged,
            MergeRequestResult::Enqueued(message) => MergeResult::Enqueued(message),
            MergeRequestResult::Failed(message) => MergeResult::Failed(message),
            MergeRequestResult::Accepted(_) | MergeRequestResult::Existing(_) => {
                MergeResult::Pending
            }
            MergeRequestResult::Rejected(message) => MergeResult::Failed(message),
        })
    }
}

fn parse_merge_response(response: MergeResponse) -> MergeRequestResult {
    let details_message = response
        .details
        .as_ref()
        .and_then(|details| details.message.clone());
    let message = details_message
        .or(response.message)
        .unwrap_or_else(|| "GitHub returned no merge details".to_owned());
    match response.status.as_deref() {
        Some("merged") => MergeRequestResult::Merged,
        Some("pending") => response
            .details
            .and_then(|details| details.uuid)
            .map(MergeRequestResult::Accepted)
            .unwrap_or(MergeRequestResult::Rejected(message)),
        Some("enqueued") => MergeRequestResult::Enqueued(message),
        Some("failed") => MergeRequestResult::Failed(message),
        _ => MergeRequestResult::Rejected(message),
    }
}

fn error_message(body: &str) -> String {
    serde_json::from_str::<MergeResponse>(body)
        .ok()
        .and_then(|response| {
            response
                .details
                .and_then(|details| details.message)
                .or(response.message)
        })
        .filter(|message| !message.is_empty())
        .unwrap_or_else(|| body.to_owned())
}
