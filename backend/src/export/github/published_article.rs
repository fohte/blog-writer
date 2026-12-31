use reqwest::Method;
use serde::Deserialize;

use crate::{config::ExportDestination, export::publication::frontmatter};

use super::{ExportError, ExportService, successful_response};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PublishedArticle {
    pub path: String,
    pub date: Option<String>,
    pub number: u64,
    pub url: String,
}

#[derive(Debug, Deserialize)]
struct PullRequest {
    number: u64,
    html_url: String,
    merged_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PullRequestFile {
    filename: String,
    status: String,
}

pub(super) async fn find_published_article(
    service: &ExportService,
    destination: &ExportDestination,
    owner: &str,
    repo: &str,
    branch: &str,
    token: &str,
) -> Result<Option<PublishedArticle>, ExportError> {
    let mut url = service.github_url(owner, repo, &["pulls"])?;
    url.query_pairs_mut()
        .append_pair("state", "closed")
        .append_pair("head", &format!("{owner}:{branch}"))
        .append_pair("base", &destination.base_branch)
        .append_pair("sort", "created")
        .append_pair("direction", "desc")
        .append_pair("per_page", "100");
    let response = service
        .send_github(service.github_request(Method::GET, url, token))
        .await?;
    let response = successful_response(response).await?;
    let pulls = response
        .json::<Vec<PullRequest>>()
        .await
        .map_err(|_| ExportError::InvalidResponse)?;

    for pull in pulls.into_iter().filter(|pull| pull.merged_at.is_some()) {
        for file in pull_request_files(service, owner, repo, pull.number, token).await? {
            if file.status == "removed" || !destination.matches_file_path(&file.filename) {
                continue;
            }
            if let Some(remote_file) = service
                .get_contents_file(destination, &file.filename, &destination.base_branch, token)
                .await?
            {
                return Ok(Some(PublishedArticle {
                    path: file.filename,
                    date: frontmatter::frontmatter_date(&remote_file.content),
                    number: pull.number,
                    url: pull.html_url,
                }));
            }
        }
    }

    Ok(None)
}

async fn pull_request_files(
    service: &ExportService,
    owner: &str,
    repo: &str,
    number: u64,
    token: &str,
) -> Result<Vec<PullRequestFile>, ExportError> {
    let number = number.to_string();
    let url = service.github_url(owner, repo, &["pulls", &number, "files"])?;
    let mut url = url;
    url.query_pairs_mut().append_pair("per_page", "100");
    let response = service
        .send_github(service.github_request(Method::GET, url, token))
        .await?;
    let response = successful_response(response).await?;
    response
        .json::<Vec<PullRequestFile>>()
        .await
        .map_err(|_| ExportError::InvalidResponse)
}
