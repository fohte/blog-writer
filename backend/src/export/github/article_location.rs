use crate::config::ExportDestination;

use super::{ExportError, ExportService, PullResponse, compare};

pub(super) struct ArticleLocation {
    pub head_oid: String,
    pub current_path: String,
    pub candidate_paths: Vec<String>,
}

pub(super) struct ArticleLocationRequest<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub branch: &'a str,
    pub pull: Option<&'a PullResponse>,
    pub target_path: &'a str,
    pub token: &'a str,
}

pub(super) async fn resolve_article_location(
    service: &ExportService,
    destination: &ExportDestination,
    request: ArticleLocationRequest<'_>,
) -> Result<ArticleLocation, ExportError> {
    let ArticleLocationRequest {
        owner,
        repo,
        branch,
        pull,
        target_path,
        token,
    } = request;
    let reference_branch = pull.map_or(destination.base_branch.as_str(), |_| branch);
    let head_oid = service
        .get_reference_sha(owner, repo, reference_branch, token)
        .await?
        .ok_or(ExportError::GitHubRequest)?;
    let candidate_paths = match pull {
        Some(_) => {
            compare::article_paths(service, owner, repo, destination, &head_oid, token).await?
        }
        None => Vec::new(),
    };
    let current_path = compare::current_article_path(target_path, &candidate_paths);

    Ok(ArticleLocation {
        head_oid,
        current_path,
        candidate_paths,
    })
}
