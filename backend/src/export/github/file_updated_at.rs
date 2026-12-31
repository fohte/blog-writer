use reqwest::Method;
use serde::Deserialize;

use super::{ExportError, ExportService, successful_response};

#[derive(Debug, Deserialize)]
struct CommitListItem {
    commit: Commit,
}

#[derive(Debug, Deserialize)]
struct Commit {
    committer: Committer,
}

#[derive(Debug, Deserialize)]
struct Committer {
    date: String,
}

impl ExportService {
    pub(super) async fn get_article_file_updated_at(
        &self,
        owner: &str,
        repo: &str,
        path: &str,
        reference: &str,
        token: &str,
    ) -> Result<String, ExportError> {
        let mut url = self.github_url(owner, repo, &["commits"])?;
        url.query_pairs_mut()
            .append_pair("sha", reference)
            .append_pair("path", path)
            .append_pair("per_page", "1");
        let response = self
            .send_github(self.github_request(Method::GET, url, token))
            .await?;
        let response = successful_response(response).await?;
        let commits = response
            .json::<Vec<CommitListItem>>()
            .await
            .map_err(|_| ExportError::InvalidResponse)?;
        commits
            .into_iter()
            .next()
            .map(|commit| commit.commit.committer.date)
            .ok_or(ExportError::InvalidResponse)
    }
}
