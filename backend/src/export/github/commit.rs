use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{Method, Url};
use serde::{Deserialize, Serialize};

use super::{ExportError, ExportService, successful_response};

const CREATE_COMMIT_MUTATION: &str = "mutation CreateCommitOnBranch($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphQlRequest {
    query: &'static str,
    variables: GraphQlVariables,
}

#[derive(Debug, Serialize)]
struct GraphQlVariables {
    input: CreateCommitInput,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CreateCommitInput {
    branch: CommittableBranch,
    expected_head_oid: String,
    file_changes: FileChanges,
    message: CommitMessage,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CommittableBranch {
    repository_name_with_owner: String,
    branch_name: String,
}

#[derive(Debug, Serialize)]
struct FileChanges {
    additions: Vec<FileAddition>,
    deletions: Vec<FileDeletion>,
}

#[derive(Debug, Serialize)]
struct FileAddition {
    path: String,
    contents: String,
}

#[derive(Debug, Serialize)]
struct FileDeletion {
    path: String,
}

#[derive(Debug, Serialize)]
struct CommitMessage {
    headline: String,
    body: String,
}

#[derive(Debug, Deserialize)]
struct GraphQlResponse {
    data: Option<GraphQlData>,
    errors: Option<Vec<serde_json::Value>>,
}

#[derive(Debug, Deserialize)]
struct GraphQlData {
    #[serde(rename = "createCommitOnBranch")]
    create_commit_on_branch: Option<CreateCommitPayload>,
}

#[derive(Debug, Deserialize)]
struct CreateCommitPayload {
    commit: Option<CreatedCommit>,
}

#[derive(Debug, Deserialize)]
struct CreatedCommit {
    oid: String,
}

pub(super) struct BranchCommitRequest<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub branch: &'a str,
    pub expected_head_oid: &'a str,
    pub additions: Vec<(String, String)>,
    pub deletions: Vec<String>,
    pub message: String,
    pub token: &'a str,
}

impl ExportService {
    pub(super) async fn create_commit_on_branch(
        &self,
        request: BranchCommitRequest<'_>,
    ) -> Result<String, ExportError> {
        let BranchCommitRequest {
            owner,
            repo,
            branch,
            expected_head_oid,
            additions,
            deletions,
            message,
            token,
        } = request;
        let input = CreateCommitInput {
            branch: CommittableBranch {
                repository_name_with_owner: format!("{owner}/{repo}"),
                branch_name: branch.to_owned(),
            },
            expected_head_oid: expected_head_oid.to_owned(),
            file_changes: FileChanges {
                additions: additions
                    .into_iter()
                    .map(|(path, content)| FileAddition {
                        path,
                        contents: STANDARD.encode(content.as_bytes()),
                    })
                    .collect(),
                deletions: deletions
                    .into_iter()
                    .map(|path| FileDeletion { path })
                    .collect(),
            },
            message: CommitMessage {
                headline: message,
                body: String::new(),
            },
        };
        let body = GraphQlRequest {
            query: CREATE_COMMIT_MUTATION,
            variables: GraphQlVariables { input },
        };
        let response = self
            .send_github(
                self.github_request(Method::POST, self.graphql_url()?, token)
                    .json(&body),
            )
            .await?;
        let response = successful_response(response).await?;
        let result = response
            .json::<GraphQlResponse>()
            .await
            .map_err(|_| ExportError::InvalidResponse)?;

        if let Some(errors) = result.errors.filter(|errors| !errors.is_empty()) {
            tracing::warn!(
                errors = ?errors,
                owner,
                repo,
                branch,
                "createCommitOnBranch failed"
            );
            let current_head = self.get_reference_sha(owner, repo, branch, token).await?;
            if current_head.as_deref() != Some(expected_head_oid) {
                return Err(ExportError::RemoteConflict);
            }
            return Err(ExportError::GitHubRequest);
        }

        let created = result
            .data
            .and_then(|data| data.create_commit_on_branch)
            .and_then(|payload| payload.commit)
            .ok_or(ExportError::InvalidResponse)?;
        if created.oid.is_empty() {
            return Err(ExportError::InvalidResponse);
        }
        Ok(created.oid)
    }

    fn graphql_url(&self) -> Result<Url, ExportError> {
        let mut url =
            Url::parse(&self.github_api_url).map_err(|_| ExportError::InvalidConfiguration)?;
        let mut segments = url
            .path_segments_mut()
            .map_err(|_| ExportError::InvalidConfiguration)?;
        segments.pop_if_empty();
        segments.push("graphql");
        drop(segments);
        Ok(url)
    }
}
