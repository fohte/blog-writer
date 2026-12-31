use std::sync::Arc;

use crate::{config::ExportDestination, safe_fetch::SafeFetchService};

use super::{
    ArticleContent, CreatePullRequest, CreatedPullResponse, ExportError, ExportService,
    article_branch, ogp_json, pull_files, successful_response, validate_article_target,
};

pub(super) async fn publish_article(
    service: &ExportService,
    destination: &ExportDestination,
    article_id: &str,
    request: &ArticleContent,
    safe_fetch: Arc<dyn SafeFetchService>,
) -> Result<String, ExportError> {
    validate_article_target(
        destination,
        article_id,
        request.date.as_deref(),
        &request.slug,
    )?;
    let (owner, repo) = destination
        .repository_parts()
        .ok_or(ExportError::InvalidConfiguration)?;
    let token = service.exchange_token(owner, repo).await?;
    let branch = article_branch(article_id);
    let pull = service.find_open_pull(owner, repo, &branch, &token).await?;
    let (expected_head_oid, candidate_paths) = match &pull {
        Some(pull) => {
            let head = service
                .get_reference_sha(owner, repo, &branch, &token)
                .await?
                .ok_or(ExportError::GitHubRequest)?;
            let paths =
                pull_files::article_paths(service, owner, repo, destination, pull, &token).await?;
            (head, paths)
        }
        None => {
            let head = service
                .get_reference_sha(owner, repo, &destination.base_branch, &token)
                .await?
                .ok_or(ExportError::GitHubRequest)?;
            (head, Vec::new())
        }
    };

    let target_path = destination.file_path(request.date.as_deref(), &request.slug);
    let current_path = pull_files::current_article_path(&target_path, &candidate_paths);
    let current_file = service
        .get_contents_file(destination, &current_path, &expected_head_oid, &token)
        .await?;
    if current_file.as_ref().map(|file| file.sha.as_str()) != request.sha.as_deref() {
        return Err(ExportError::RemoteConflict);
    }
    if pull.is_some() && current_path != target_path {
        let target_file = service
            .get_contents_file(destination, &target_path, &expected_head_oid, &token)
            .await?;
        if target_file.is_some() {
            return Err(ExportError::ArticlePathOccupied);
        }
    }

    let mut additions = Vec::new();
    if current_path != target_path
        || current_file
            .as_ref()
            .is_none_or(|file| file.content != request.content)
    {
        additions.push((target_path.clone(), request.content.clone()));
    }

    if let Some(json_path) = &destination.ogp_json_path {
        let card_links = ogp_json::card_links(&request.content);
        if !card_links.is_empty() {
            let base_reference = if pull.is_some() {
                destination.base_branch.as_str()
            } else {
                expected_head_oid.as_str()
            };
            if let Some(prepared) = service
                .prepare_ogp_json(
                    destination,
                    json_path,
                    &expected_head_oid,
                    base_reference,
                    card_links,
                    &token,
                )
                .await?
                && let Some(file) = service
                    .finish_ogp_json(prepared, Arc::clone(&safe_fetch))
                    .await?
            {
                additions.push((file.path, file.content));
            }
        }
    }

    let deletions = pull_files::candidate_deletions(&target_path, &candidate_paths);
    if additions.is_empty() && deletions.is_empty() {
        return match pull {
            Some(pull) => Ok(pull.html_url),
            None => Err(ExportError::NoChanges),
        };
    }

    if pull.is_none() {
        service
            .reset_branch(owner, repo, &branch, &expected_head_oid, &token)
            .await?;
    }
    service
        .create_commit_on_branch(
            &destination.repository,
            &branch,
            &expected_head_oid,
            additions,
            deletions,
            &format!("Publish {target_path}"),
            &token,
        )
        .await?;

    match pull {
        Some(pull) => Ok(pull.html_url),
        None => {
            create_pull_request(service, destination, owner, repo, &branch, request, &token).await
        }
    }
}

async fn create_pull_request(
    service: &ExportService,
    destination: &ExportDestination,
    owner: &str,
    repo: &str,
    branch: &str,
    request: &ArticleContent,
    token: &str,
) -> Result<String, ExportError> {
    let url = service.github_url(owner, repo, &["pulls"])?;
    let body = CreatePullRequest {
        title: format!("Publish {}", request.slug),
        head: branch,
        base: &destination.base_branch,
        body: "Published from blog-writer.".to_owned(),
    };
    let response = service
        .send_github(
            service
                .github_request(reqwest::Method::POST, url, token)
                .json(&body),
        )
        .await?;
    let response = successful_response(response).await?;
    response
        .json::<CreatedPullResponse>()
        .await
        .map(|pull| pull.html_url)
        .map_err(|_| ExportError::InvalidResponse)
}
