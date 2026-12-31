use reqwest::Method;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use super::{ExportDestination, ExportError, ExportService, successful_response};

#[derive(Debug, PartialEq, Eq, Serialize, ToSchema)]
pub(crate) struct FrontmatterFieldImage {
    pub name: String,
    pub url: String,
}

#[derive(Debug, Deserialize)]
struct ContentsEntry {
    name: String,
    #[serde(rename = "type")]
    entry_type: String,
    download_url: Option<String>,
}

impl ExportService {
    pub(crate) async fn list_frontmatter_field_images(
        &self,
        destination: &ExportDestination,
        directory: &str,
    ) -> Result<Vec<FrontmatterFieldImage>, ExportError> {
        let (owner, repo) = destination
            .repository_parts()
            .ok_or(ExportError::InvalidConfiguration)?;
        let token = self.exchange_token(owner, repo).await?;
        let mut contents_path = vec!["contents"];
        contents_path.extend(directory.split('/'));
        let mut url = self.github_url(owner, repo, &contents_path)?;
        url.query_pairs_mut()
            .append_pair("ref", &destination.base_branch);
        let response = self
            .send_github(self.github_request(Method::GET, url, &token))
            .await?;
        let response = successful_response(response).await?;
        let entries = response
            .json::<Vec<ContentsEntry>>()
            .await
            .map_err(|_| ExportError::InvalidResponse)?;

        entries
            .into_iter()
            .filter(|entry| entry.entry_type == "file" && is_image_filename(&entry.name))
            .map(|entry| {
                Ok(FrontmatterFieldImage {
                    name: entry.name,
                    url: entry.download_url.ok_or(ExportError::InvalidResponse)?,
                })
            })
            .collect()
    }
}

fn is_image_filename(name: &str) -> bool {
    let Some((_, extension)) = name.rsplit_once('.') else {
        return false;
    };

    ["avif", "gif", "jpg", "jpeg", "png", "svg", "webp"]
        .iter()
        .any(|allowed| extension.eq_ignore_ascii_case(allowed))
}
