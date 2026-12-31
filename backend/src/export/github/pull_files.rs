use reqwest::Method;
use serde::Deserialize;

use crate::config::ExportDestination;

use super::{ExportError, ExportService, PullResponse, successful_response};

#[derive(Debug, Deserialize)]
struct PullFile {
    filename: String,
    status: String,
}

pub(super) async fn article_paths(
    service: &ExportService,
    owner: &str,
    repo: &str,
    destination: &ExportDestination,
    pull: &PullResponse,
    token: &str,
) -> Result<Vec<String>, ExportError> {
    let number = pull.number.to_string();
    let mut url = service.github_url(owner, repo, &["pulls", &number, "files"])?;
    url.query_pairs_mut().append_pair("per_page", "100");
    let response = service
        .send_github(service.github_request(Method::GET, url, token))
        .await?;
    let response = successful_response(response).await?;
    let files = response
        .json::<Vec<PullFile>>()
        .await
        .map_err(|_| ExportError::InvalidResponse)?;

    Ok(files
        .into_iter()
        .filter(|file| matches!(file.status.as_str(), "added" | "renamed" | "copied"))
        .filter(|file| {
            destination
                .file_path_parameters(&file.filename)
                .is_some_and(|parameters| {
                    parameters.slug.as_deref().is_some_and(valid_slug)
                        && parameters.date.as_deref().is_none_or(valid_date)
                })
        })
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

fn valid_slug(slug: &str) -> bool {
    let Some(first) = slug.bytes().next() else {
        return false;
    };
    first.is_ascii_alphanumeric()
        && slug
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

fn valid_date(date: &str) -> bool {
    let bytes = date.as_bytes();
    bytes.len() == 10
        && bytes[..4].iter().all(u8::is_ascii_digit)
        && bytes[4] == b'-'
        && bytes[5..7].iter().all(u8::is_ascii_digit)
        && bytes[7] == b'-'
        && bytes[8..].iter().all(u8::is_ascii_digit)
}
