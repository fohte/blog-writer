use std::collections::BTreeSet;

use reqwest::Method;

use crate::config::ExportDestination;

use super::{CompareResponse, ExportError, ExportService};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ChangeValidation {
    Valid,
    ArticleChanged,
    Unexpected { paths: Vec<String>, details: String },
}

impl ExportService {
    pub(crate) async fn validate_publication_changes(
        &self,
        destination: &ExportDestination,
        head_oid: &str,
        confirmed_commit: &str,
        article_paths: &[String],
    ) -> Result<ChangeValidation, ExportError> {
        let (owner, repo) = destination
            .repository_parts()
            .ok_or(ExportError::InvalidConfiguration)?;
        let token = self.exchange_token(owner, repo).await?;
        let article_paths = article_paths
            .iter()
            .map(String::as_str)
            .collect::<BTreeSet<_>>();
        if head_oid != confirmed_commit {
            let response = self
                .compare_publication_refs(owner, repo, confirmed_commit, head_oid, &token)
                .await?;
            if !matches!(response.status.as_str(), "ahead" | "identical")
                || response.merge_base_commit.sha != confirmed_commit
            {
                return Ok(ChangeValidation::Unexpected {
                    paths: Vec::new(),
                    details: "Pull request head is not a descendant of the confirmed commit"
                        .to_owned(),
                });
            }
            let paths = changed_paths(&response);
            if response.files.len() >= 300 {
                return Ok(ChangeValidation::Unexpected {
                    paths,
                    details: "GitHub compare returned the 300-file limit".to_owned(),
                });
            }
            let mut unexpected = BTreeSet::new();
            let mut article_changed = false;
            for path in paths {
                if article_paths.contains(path.as_str()) || destination.matches_file_path(&path) {
                    article_changed = true;
                } else if !destination.is_generated_path(&path) {
                    unexpected.insert(path);
                }
            }
            if article_changed {
                return Ok(ChangeValidation::ArticleChanged);
            }
            if !unexpected.is_empty() {
                return Ok(ChangeValidation::Unexpected {
                    paths: unexpected.into_iter().collect(),
                    details: String::new(),
                });
            }
        }

        let response = self
            .compare_publication_refs(owner, repo, &destination.base_branch, head_oid, &token)
            .await?;
        let paths = changed_paths(&response);
        if response.files.len() >= 300 {
            return Ok(ChangeValidation::Unexpected {
                paths,
                details: "GitHub compare returned the 300-file limit".to_owned(),
            });
        }
        let unexpected = paths
            .into_iter()
            .filter(|path| {
                !article_paths.contains(path.as_str())
                    && destination.ogp_json_path.as_deref() != Some(path.as_str())
                    && !destination.is_generated_path(path)
            })
            .collect::<BTreeSet<_>>();
        if unexpected.is_empty() {
            Ok(ChangeValidation::Valid)
        } else {
            Ok(ChangeValidation::Unexpected {
                paths: unexpected.into_iter().collect(),
                details: String::new(),
            })
        }
    }

    async fn compare_publication_refs(
        &self,
        owner: &str,
        repo: &str,
        base: &str,
        head: &str,
        token: &str,
    ) -> Result<CompareResponse, ExportError> {
        let comparison = format!("{base}...{head}");
        let url = self.github_url(owner, repo, &["compare", &comparison])?;
        let response = self
            .send_github(self.github_request(Method::GET, url, token))
            .await?;
        super::super::successful_response(response)
            .await?
            .json::<CompareResponse>()
            .await
            .map_err(|_| ExportError::InvalidResponse)
    }
}

fn changed_paths(response: &CompareResponse) -> Vec<String> {
    let mut paths = BTreeSet::new();
    for file in &response.files {
        paths.insert(file.filename.clone());
        if let Some(previous_filename) = &file.previous_filename {
            paths.insert(previous_filename.clone());
        }
    }
    paths.into_iter().collect()
}
