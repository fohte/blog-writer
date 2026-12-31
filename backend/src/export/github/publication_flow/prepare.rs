use std::collections::BTreeSet;

use sha2::{Digest, Sha256};

use crate::{config::ExportDestination, export::publication::frontmatter};

use super::super::{
    ExportError, ExportService, article_branch, article_location, validate_article_target,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PreparedPublication {
    pub pull_number: u64,
    pub pull_url: String,
    pub head_oid: String,
    pub slug: String,
    pub path: String,
    pub article_paths: Vec<String>,
    pub date_to_apply: Option<String>,
    pub is_update: bool,
    pub source_sha: String,
    pub desired_content_sha256: String,
}

impl ExportService {
    pub(crate) async fn prepare_publication(
        &self,
        destination: &ExportDestination,
        article_id: &str,
        slug: &str,
        published_at: &str,
        source_sha: &str,
    ) -> Result<PreparedPublication, ExportError> {
        let date = frontmatter::publication_date(published_at).ok_or(ExportError::InvalidInput)?;
        validate_article_target(destination, article_id, Some(date), slug)?;
        let (owner, repo) = destination
            .repository_parts()
            .ok_or(ExportError::InvalidConfiguration)?;
        let token = self.exchange_token(owner, repo).await?;
        let branch = article_branch(article_id);
        let pull = self.find_open_pull(owner, repo, &branch, &token).await?;
        let pull = pull.ok_or(ExportError::InvalidInput)?;
        if pull.number == 0 || pull.head.is_none() {
            return Err(ExportError::InvalidResponse);
        }
        let requested_path = destination.file_path(Some(date), slug);
        let location = article_location::resolve_article_location(
            self,
            destination,
            article_location::ArticleLocationRequest {
                owner,
                repo,
                branch: &branch,
                pull: Some(&pull),
                target_path: &requested_path,
                token: &token,
            },
        )
        .await?;
        let file = location.current_file.ok_or(ExportError::InvalidInput)?;
        if file.sha != source_sha {
            return Err(ExportError::RemoteConflict);
        }
        if !frontmatter::has_frontmatter(&file.content) {
            return Err(ExportError::InvalidInput);
        }

        let is_update = location.published.is_some();
        let path = location.published.as_ref().map_or_else(
            || requested_path.clone(),
            |published| published.path.clone(),
        );
        let (_, effective_slug) = destination
            .file_path_parameters(&path)
            .ok_or(ExportError::InvalidInput)?;
        if !is_update && location.current_path != path {
            let target = self
                .get_contents_file(destination, &path, &location.head_oid, &token)
                .await?;
            if target.is_some() {
                return Err(ExportError::ArticlePathOccupied);
            }
        }
        let date_to_apply = location.published.as_ref().map_or_else(
            || Some(published_at.to_owned()),
            |published| published.date.clone(),
        );
        let desired_content = match &date_to_apply {
            Some(date) => frontmatter::set_frontmatter_date(&file.content, date)
                .ok_or(ExportError::InvalidInput)?,
            None => file.content,
        };
        let mut article_paths = BTreeSet::from([location.current_path, path.clone()]);
        article_paths.extend(location.candidate_paths);

        Ok(PreparedPublication {
            pull_number: pull.number,
            pull_url: pull.html_url,
            head_oid: location.head_oid,
            slug: effective_slug,
            path,
            article_paths: article_paths.into_iter().collect(),
            date_to_apply,
            is_update,
            source_sha: source_sha.to_owned(),
            desired_content_sha256: content_sha256(&desired_content),
        })
    }
}

pub(super) fn content_sha256(content: &str) -> String {
    let digest = Sha256::digest(content.as_bytes());
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut result = String::with_capacity(digest.len() * 2);
    for byte in digest {
        result.push(HEX[usize::from(byte >> 4)] as char);
        result.push(HEX[usize::from(byte & 0x0f)] as char);
    }
    result
}
