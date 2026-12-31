use crate::config::ExportDestination;

use super::{ExportError, ExportService, PullResponse, RemoteFile, compare, published_article};

pub(super) struct ArticleLocation {
    pub head_oid: String,
    pub current_path: String,
    pub candidate_paths: Vec<String>,
    pub published: Option<published_article::PublishedArticle>,
    pub current_file: Option<RemoteFile>,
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
    let published =
        published_article::find_published_article(service, destination, owner, repo, branch, token)
            .await?;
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
    let published_file = match (&published, pull) {
        (Some(article), Some(_)) => {
            service
                .get_contents_file(destination, &article.path, &head_oid, token)
                .await?
        }
        _ => None,
    };
    let current_path = match &published {
        Some(article) if pull.is_none() || published_file.is_some() => article.path.clone(),
        _ => compare::current_article_path(target_path, &candidate_paths),
    };
    let current_file = match published_file {
        Some(file) => Some(file),
        None => {
            service
                .get_contents_file(destination, &current_path, &head_oid, token)
                .await?
        }
    };

    Ok(ArticleLocation {
        head_oid,
        current_path,
        candidate_paths,
        published,
        current_file,
    })
}
