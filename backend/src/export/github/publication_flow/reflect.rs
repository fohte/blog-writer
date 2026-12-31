use crate::{
    config::ExportDestination,
    export::publication::{frontmatter, state::PublicationProgress},
};

use super::super::commit::BranchCommitRequest;
use super::super::{ExportError, ExportService, article_branch, article_location, compare};
use super::prepare::content_sha256;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ReflectionResult {
    Committed(String),
    AlreadyReflected(String),
    Retry,
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum ReflectionError {
    #[error("article file changed after publication started")]
    ArticleChanged,
    #[error("the requested article path is occupied")]
    ArticlePathOccupied,
    #[error("the article pull request is no longer open")]
    PullClosed,
    #[error(transparent)]
    GitHub(#[from] ExportError),
}

impl ExportService {
    pub(crate) async fn reflect_publication(
        &self,
        destination: &ExportDestination,
        article_id: &str,
        progress: &PublicationProgress,
    ) -> Result<ReflectionResult, ReflectionError> {
        let (owner, repo) = destination
            .repository_parts()
            .ok_or(ExportError::InvalidConfiguration)?;
        let token = self.exchange_token(owner, repo).await?;
        let branch = article_branch(article_id);
        let pull = self.find_open_pull(owner, repo, &branch, &token).await?;
        let Some(pull) = pull.filter(|pull| pull.number == progress.pull_number) else {
            return Err(ReflectionError::PullClosed);
        };
        let target = progress.path.clone();
        let location = article_location::resolve_article_location(
            self,
            destination,
            article_location::ArticleLocationRequest {
                owner,
                repo,
                branch: &branch,
                pull: Some(&pull),
                target_path: &target,
                token: &token,
            },
        )
        .await?;
        let file = location
            .current_file
            .ok_or(ReflectionError::ArticleChanged)?;
        let expected_content = match &progress.date_to_apply {
            Some(date) => frontmatter::set_frontmatter_date(&file.content, date)
                .ok_or(ReflectionError::ArticleChanged)?,
            None => file.content.clone(),
        };
        let expected_hash = content_sha256(&expected_content);
        if expected_hash != progress.desired_content_sha256 {
            return Err(ReflectionError::ArticleChanged);
        }
        let current_is_expected = content_sha256(&file.content) == progress.desired_content_sha256;
        if location.current_path == target && current_is_expected {
            return Ok(ReflectionResult::AlreadyReflected(location.head_oid));
        }
        if file.sha != progress.source_sha && !current_is_expected {
            return Err(ReflectionError::ArticleChanged);
        }
        if !progress.is_update && location.current_path != target {
            let target_file = self
                .get_contents_file(destination, &target, &location.head_oid, &token)
                .await?;
            if target_file.is_some() {
                return Err(ReflectionError::ArticlePathOccupied);
            }
        }

        let mut additions = Vec::new();
        if location.current_path != target || !current_is_expected {
            additions.push((target.clone(), expected_content));
        }
        let mut deletions = compare::candidate_deletions(&target, &location.candidate_paths);
        if location.current_path != target && !deletions.contains(&location.current_path) {
            deletions.push(location.current_path);
        }
        if additions.is_empty() && deletions.is_empty() {
            return Ok(ReflectionResult::AlreadyReflected(location.head_oid));
        }
        let commit = self
            .create_commit_on_branch(BranchCommitRequest {
                owner,
                repo,
                branch: &branch,
                expected_head_oid: &location.head_oid,
                additions,
                deletions,
                message: format!("Publish {}", progress.path),
                token: &token,
            })
            .await;
        match commit {
            Ok(oid) => Ok(ReflectionResult::Committed(oid)),
            Err(ExportError::RemoteConflict) => Ok(ReflectionResult::Retry),
            Err(error) => Err(ReflectionError::GitHub(error)),
        }
    }

    pub(crate) async fn pull_for_publication(
        &self,
        destination: &ExportDestination,
        pull_number: u64,
    ) -> Result<super::PublicationPull, ExportError> {
        let (owner, repo) = destination
            .repository_parts()
            .ok_or(ExportError::InvalidConfiguration)?;
        self.publication_pull(owner, repo, pull_number).await
    }
}
