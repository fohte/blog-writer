use crate::config::ExportDestination;

use super::{ExportError, ExportService, PullResponse, pull_files};

pub(super) struct ArticleLocation {
    pub head_oid: String,
    pub current_path: String,
    pub candidate_paths: Vec<String>,
}

pub(super) async fn resolve_article_location(
    service: &ExportService,
    destination: &ExportDestination,
    owner: &str,
    repo: &str,
    branch: &str,
    pull: Option<&PullResponse>,
    target_path: &str,
    token: &str,
) -> Result<ArticleLocation, ExportError> {
    let reference_branch = pull.map_or(destination.base_branch.as_str(), |_| branch);
    let head_oid = service
        .get_reference_sha(owner, repo, reference_branch, token)
        .await?
        .ok_or(ExportError::GitHubRequest)?;
    let candidate_paths = match pull {
        Some(pull) => {
            pull_files::article_paths(service, owner, repo, destination, pull, token).await?
        }
        None => Vec::new(),
    };
    let current_path = pull_files::current_article_path(target_path, &candidate_paths);

    Ok(ArticleLocation {
        head_oid,
        current_path,
        candidate_paths,
    })
}
