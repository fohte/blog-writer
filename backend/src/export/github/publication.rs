use std::sync::Arc;

use crate::{config::ExportDestination, safe_fetch::SafeFetchService};

use super::{
    ArticleContent, CreatePullRequest, ExportError, ExportService, PullResponse, article_branch,
    article_location, commit::BranchCommitRequest, compare, ogp_json, successful_response,
    validate_article_target,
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
    let target_path = destination.file_path(request.date.as_deref(), &request.slug);
    let location = article_location::resolve_article_location(
        service,
        destination,
        article_location::ArticleLocationRequest {
            owner,
            repo,
            branch: &branch,
            pull: pull.as_ref(),
            target_path: &target_path,
            token: &token,
        },
    )
    .await?;
    if let Some(published) = &location.published
        && (target_path != published.path
            || published
                .date
                .as_deref()
                .is_some_and(|date| request.date.as_deref() != Some(date)))
    {
        return Err(ExportError::PublishedArticleConflict {
            path: published.path.clone(),
            date: published.date.clone(),
        });
    }
    let current_file = match location.current_file {
        Some(file) => Some(file),
        None => {
            service
                .get_contents_file(
                    destination,
                    &location.current_path,
                    &location.head_oid,
                    &token,
                )
                .await?
        }
    };
    if current_file.as_ref().map(|file| file.sha.as_str()) != request.sha.as_deref() {
        return Err(ExportError::RemoteConflict);
    }
    if pull.is_some() && location.current_path != target_path {
        let target_file = service
            .get_contents_file(destination, &target_path, &location.head_oid, &token)
            .await?;
        if target_file.is_some() {
            return Err(ExportError::ArticlePathOccupied);
        }
    }

    let mut additions = Vec::new();
    if location.current_path != target_path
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
                location.head_oid.as_str()
            };
            if let Some(prepared) = service
                .prepare_ogp_json(
                    destination,
                    json_path,
                    &location.head_oid,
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

    let deletions = compare::candidate_deletions(&target_path, &location.candidate_paths);
    if additions.is_empty() && deletions.is_empty() {
        return match pull {
            Some(pull) => Ok(pull.html_url),
            None => Err(ExportError::NoChanges),
        };
    }

    if pull.is_none() {
        service
            .reset_branch(owner, repo, &branch, &location.head_oid, &token)
            .await?;
    }
    service
        .create_commit_on_branch(BranchCommitRequest {
            owner,
            repo,
            branch: &branch,
            expected_head_oid: &location.head_oid,
            additions,
            deletions,
            message: format!("Publish {target_path}"),
            token: &token,
        })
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
        .json::<PullResponse>()
        .await
        .map(|pull| pull.html_url)
        .map_err(|_| ExportError::InvalidResponse)
}
