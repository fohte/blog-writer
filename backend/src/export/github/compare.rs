use reqwest::Method;
use serde::Deserialize;

use crate::config::ExportDestination;

use super::{ExportError, ExportService, successful_response};

#[derive(Debug, Deserialize)]
struct ChangedFile {
    filename: String,
    status: String,
}

#[derive(Debug, Deserialize)]
struct CompareResponse {
    files: Vec<ChangedFile>,
}

pub(super) async fn article_paths(
    service: &ExportService,
    owner: &str,
    repo: &str,
    destination: &ExportDestination,
    head_oid: &str,
    token: &str,
) -> Result<Vec<String>, ExportError> {
    let base_head = format!("{}...{head_oid}", destination.base_branch);
    let url = service.github_url(owner, repo, &["compare", &base_head])?;
    let response = service
        .send_github(service.github_request(Method::GET, url, token))
        .await?;
    let response = successful_response(response).await?;
    let compare = response
        .json::<CompareResponse>()
        .await
        .map_err(|_| ExportError::InvalidResponse)?;

    Ok(compare
        .files
        .into_iter()
        .filter(|file| matches!(file.status.as_str(), "added" | "renamed" | "copied"))
        .filter(|file| destination.matches_file_path(&file.filename))
        .map(|file| file.filename)
        .collect())
}

pub(super) fn current_article_path(target_path: &str, candidate_paths: &[String]) -> String {
    candidate_paths
        .iter()
        .find(|path| path.as_str() == target_path)
        .or_else(|| candidate_paths.first())
        .cloned()
        .unwrap_or_else(|| target_path.to_owned())
}

pub(super) fn candidate_deletions(target_path: &str, candidate_paths: &[String]) -> Vec<String> {
    candidate_paths
        .iter()
        .filter(|path| path.as_str() != target_path)
        .cloned()
        .collect()
}
