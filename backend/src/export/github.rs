mod article_location;
mod commit;
mod compare;
mod contents;
mod file_updated_at;
mod frontmatter_images;
mod ogp_json;
mod preview;
mod publication;
pub(crate) mod publication_flow;
mod published_article;
mod pulls;

pub(crate) use frontmatter_images::FrontmatterFieldImage;
pub(crate) use preview::ArticlePreview;

use std::{fs, sync::Arc, time::Duration};

use reqwest::{Client, Method, RequestBuilder, Response, StatusCode, Url};
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::{
    config::{ExportConfig, ExportDestination, valid_export_date, valid_export_slug},
    safe_fetch::SafeFetchService,
};

const GITHUB_API_URL: &str = "https://api.github.com";
const GITHUB_ACCEPT: &str = "application/vnd.github+json";
const ARTICLE_BRANCH_PREFIX: &str = "blog-writer/";

pub(crate) use published_article::PublishedArticle;
pub use pulls::{ArticleFilePullRequest, ArticlePull};

#[derive(Clone)]
pub struct ExportService {
    config: ExportConfig,
    client: Client,
    github_api_url: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteFile {
    pub content: String,
    pub sha: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ArticleFileSnapshot {
    pub path: Option<String>,
    pub file: Option<RemoteFile>,
    pub published: Option<PublishedArticle>,
    pub updated_at: Option<String>,
    pub pull_request: Option<ArticleFilePullRequest>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ArticleContent {
    pub date: Option<String>,
    pub slug: String,
    pub content: String,
    pub sha: Option<String>,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ExportError {
    #[error("GitHub rejected the file update because the remote file changed")]
    RemoteConflict,
    #[error("the requested export path already contains another file")]
    ArticlePathOccupied,
    #[error("the published article path or date cannot be changed")]
    PublishedArticleConflict { path: String, date: Option<String> },
    #[error("there are no changes to publish")]
    NoChanges,
    #[error("octo-sts token exchange failed")]
    TokenExchange,
    #[error("octo-sts returned HTTP status {0}")]
    TokenExchangeStatus(u16),
    #[error("remote API returned HTTP status {0}")]
    HttpStatus(u16),
    #[error("HTTP client initialization failed")]
    HttpClient,
    #[error("GitHub API request failed")]
    GitHubRequest,
    #[error("GitHub API returned an invalid response")]
    InvalidResponse,
    #[error("OGP metadata task failed")]
    OgpFetchTask,
    #[error("article contains more than 50 unregistered HTTP(S) CardLink hrefs")]
    TooManyOgpHrefs,
    #[error("export destination configuration is invalid")]
    InvalidConfiguration,
    #[error("export request contains an invalid article ID or slug")]
    InvalidInput,
    #[error("local service credential could not be read")]
    TokenFile,
}

#[derive(Debug, Deserialize)]
struct TokenResponse {
    token: String,
}

#[derive(Debug, Deserialize)]
struct PullResponse {
    html_url: String,
    #[serde(default)]
    number: u64,
    #[serde(default)]
    state: String,
    #[serde(default)]
    merged_at: Option<String>,
    #[serde(default)]
    head: Option<PullHead>,
    #[serde(default)]
    mergeable: Option<bool>,
    #[serde(default)]
    mergeable_state: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PullHead {
    sha: String,
}

#[derive(Debug, Deserialize)]
struct ReferenceResponse {
    object: ReferenceObject,
}

#[derive(Debug, Deserialize)]
struct ReferenceObject {
    sha: String,
}

#[derive(Debug, Deserialize)]
struct ContentsResponse {
    content: String,
    sha: String,
    encoding: String,
}

#[derive(Debug, Serialize)]
struct CreateReferenceRequest<'a> {
    #[serde(rename = "ref")]
    reference: String,
    sha: &'a str,
}

#[derive(Debug, Serialize)]
struct UpdateReferenceRequest<'a> {
    sha: &'a str,
    force: bool,
}

#[derive(Debug, Serialize)]
struct CreatePullRequest<'a> {
    title: String,
    head: &'a str,
    base: &'a str,
    body: String,
}

impl ExportService {
    pub fn new(config: ExportConfig) -> Result<Self, ExportError> {
        Self::with_github_api_url(config, GITHUB_API_URL.to_owned())
    }

    pub(super) fn with_github_api_url(
        config: ExportConfig,
        github_api_url: String,
    ) -> Result<Self, ExportError> {
        let client = Client::builder()
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(10))
            .user_agent("blog-writer")
            .build()
            .map_err(|_| ExportError::HttpClient)?;

        Ok(Self {
            config,
            client,
            github_api_url,
        })
    }

    pub fn destinations(&self) -> &[ExportDestination] {
        &self.config.destinations
    }

    pub(crate) async fn get_article_file(
        &self,
        destination: &ExportDestination,
        article_id: &str,
        date: Option<&str>,
        slug: &str,
    ) -> Result<ArticleFileSnapshot, ExportError> {
        validate_article_target(destination, article_id, date, slug)?;
        let (owner, repo) = destination
            .repository_parts()
            .ok_or(ExportError::InvalidConfiguration)?;
        let token = self.exchange_token(owner, repo).await?;
        let branch = article_branch(article_id);
        let pull = self.find_open_pull(owner, repo, &branch, &token).await?;
        let target_path = destination.file_path(date, slug);
        let location = article_location::resolve_article_location(
            self,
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
        let updated_at = if location.current_file.is_some() {
            Some(
                self.get_article_file_updated_at(
                    owner,
                    repo,
                    &location.current_path,
                    &location.head_oid,
                    &token,
                )
                .await?,
            )
        } else {
            None
        };
        let pull_request = pull
            .map(|pull| ArticleFilePullRequest::open(pull.number, pull.html_url))
            .or_else(|| {
                location.published.as_ref().map(|published| {
                    ArticleFilePullRequest::merged(published.number, published.url.clone())
                })
            });
        Ok(ArticleFileSnapshot {
            path: location
                .current_file
                .as_ref()
                .map(|_| location.current_path.clone()),
            file: location.current_file,
            published: location.published,
            updated_at,
            pull_request,
        })
    }

    pub(crate) async fn publish_article(
        &self,
        destination: &ExportDestination,
        article_id: &str,
        request: &ArticleContent,
        safe_fetch: Arc<dyn SafeFetchService>,
    ) -> Result<String, ExportError> {
        publication::publish_article(self, destination, article_id, request, safe_fetch).await
    }

    async fn exchange_token(&self, owner: &str, repo: &str) -> Result<String, ExportError> {
        let sa_token = fs::read_to_string(&self.config.octo_sts_sa_token_path)
            .map_err(|_| ExportError::TokenFile)?;
        let sa_token = sa_token.trim();
        if sa_token.is_empty() {
            return Err(ExportError::TokenFile);
        }

        let mut url =
            Url::parse(&self.config.octo_sts_url).map_err(|_| ExportError::InvalidConfiguration)?;
        url.set_path("/sts/exchange");
        url.query_pairs_mut()
            .append_pair("scope", &format!("{owner}/{repo}"))
            .append_pair("identity", &self.config.octo_sts_identity);
        let response = self
            .client
            .get(url)
            .bearer_auth(sa_token)
            .header("Accept", "application/json")
            .send()
            .await
            .map_err(|_| ExportError::TokenExchange)?;
        let response = successful_response(response)
            .await
            .map_err(|error| match error {
                ExportError::HttpStatus(status) => ExportError::TokenExchangeStatus(status),
                _ => ExportError::TokenExchange,
            })?;
        let token_response = response
            .json::<TokenResponse>()
            .await
            .map_err(|_| ExportError::TokenExchange)?;
        if token_response.token.trim().is_empty() {
            return Err(ExportError::TokenExchange);
        }

        Ok(token_response.token)
    }

    async fn find_open_pull(
        &self,
        owner: &str,
        repo: &str,
        branch: &str,
        token: &str,
    ) -> Result<Option<PullResponse>, ExportError> {
        let mut url = self.github_url(owner, repo, &["pulls"])?;
        let head = format!("{owner}:{branch}");
        url.query_pairs_mut()
            .append_pair("state", "open")
            .append_pair("head", &head);
        let response = self
            .send_github(self.github_request(Method::GET, url, token))
            .await?;
        let response = successful_response(response).await?;
        let pulls = response
            .json::<Vec<PullResponse>>()
            .await
            .map_err(|_| ExportError::InvalidResponse)?;

        Ok(pulls.into_iter().next())
    }

    async fn reset_branch(
        &self,
        owner: &str,
        repo: &str,
        branch: &str,
        base_sha: &str,
        token: &str,
    ) -> Result<(), ExportError> {
        match self.get_reference_sha(owner, repo, branch, token).await? {
            Some(_) => {
                self.update_reference(owner, repo, branch, base_sha, token)
                    .await
            }
            None => {
                self.create_reference(owner, repo, branch, base_sha, token)
                    .await
            }
        }
    }

    async fn get_reference_sha(
        &self,
        owner: &str,
        repo: &str,
        branch: &str,
        token: &str,
    ) -> Result<Option<String>, ExportError> {
        let mut path = vec!["git", "ref", "heads"];
        path.extend(branch.split('/'));
        let url = self.github_url(owner, repo, &path)?;
        let response = self
            .send_github(self.github_request(Method::GET, url, token))
            .await?;
        if response.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        let response = successful_response(response).await?;
        let reference = response
            .json::<ReferenceResponse>()
            .await
            .map_err(|_| ExportError::InvalidResponse)?;

        Ok(Some(reference.object.sha))
    }

    async fn create_reference(
        &self,
        owner: &str,
        repo: &str,
        branch: &str,
        sha: &str,
        token: &str,
    ) -> Result<(), ExportError> {
        let url = self.github_url(owner, repo, &["git", "refs"])?;
        let body = CreateReferenceRequest {
            reference: format!("refs/heads/{branch}"),
            sha,
        };
        let response = self
            .send_github(self.github_request(Method::POST, url, token).json(&body))
            .await?;
        successful_response(response).await.map(|_| ())
    }

    async fn update_reference(
        &self,
        owner: &str,
        repo: &str,
        branch: &str,
        sha: &str,
        token: &str,
    ) -> Result<(), ExportError> {
        let mut path = vec!["git", "refs", "heads"];
        path.extend(branch.split('/'));
        let url = self.github_url(owner, repo, &path)?;
        let body = UpdateReferenceRequest { sha, force: true };
        let response = self
            .send_github(self.github_request(Method::PATCH, url, token).json(&body))
            .await?;
        successful_response(response).await.map(|_| ())
    }

    fn github_request(&self, method: Method, url: Url, token: &str) -> RequestBuilder {
        self.client
            .request(method, url)
            .bearer_auth(token)
            .header("Accept", GITHUB_ACCEPT)
    }

    async fn send_github(&self, request: RequestBuilder) -> Result<Response, ExportError> {
        request.send().await.map_err(|_| ExportError::GitHubRequest)
    }

    fn github_url(&self, owner: &str, repo: &str, path: &[&str]) -> Result<Url, ExportError> {
        let mut url =
            Url::parse(&self.github_api_url).map_err(|_| ExportError::InvalidConfiguration)?;
        let mut segments = url
            .path_segments_mut()
            .map_err(|_| ExportError::InvalidConfiguration)?;
        segments.pop_if_empty();
        segments.extend(["repos", owner, repo]);
        segments.extend(path.iter().copied());
        drop(segments);
        Ok(url)
    }
}

fn article_branch(article_id: &str) -> String {
    format!("{ARTICLE_BRANCH_PREFIX}{article_id}")
}

pub(super) fn validate_article_target(
    destination: &ExportDestination,
    article_id: &str,
    date: Option<&str>,
    slug: &str,
) -> Result<(), ExportError> {
    let date_is_valid = date.is_none_or(valid_export_date);
    let date_is_required = destination.path_template.contains("{date}");
    if valid_article_id(article_id)
        && valid_export_slug(slug)
        && date_is_valid
        && (!date_is_required || date.is_some())
    {
        Ok(())
    } else {
        Err(ExportError::InvalidInput)
    }
}

fn valid_article_id(article_id: &str) -> bool {
    !article_id.is_empty()
        && article_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

async fn successful_response(response: Response) -> Result<Response, ExportError> {
    if response.status().is_success() {
        Ok(response)
    } else {
        Err(ExportError::HttpStatus(response.status().as_u16()))
    }
}

#[cfg(test)]
mod tests {
    use std::{
        fs,
        io::Cursor,
        path::PathBuf,
        sync::{
            Arc, Mutex,
            atomic::{AtomicUsize, Ordering},
        },
    };

    use axum::{
        body::{Body, to_bytes},
        http::Request,
    };
    use base64::{Engine, engine::general_purpose::STANDARD};
    use image::{ImageFormat, RgbaImage};
    use indoc::indoc;
    use rstest::rstest;
    use serde_json::{Map, Value, json};
    use tower::ServiceExt;
    use wiremock::{
        Mock, MockServer, ResponseTemplate,
        matchers::{body_json, header, method, path, query_param},
    };

    use crate::{
        app::{self, AppState},
        config::{
            ExportConfig, ExportDestination, ExportFormat, ExportImageConfig, FrontmatterField,
            FrontmatterFieldType,
        },
        db::initialize,
        host_origin::HostOriginPolicy,
        images::ImagePublisher,
        safe_fetch::{FetchResponse, SafeFetchError, SafeFetchFuture, SafeFetchService},
    };

    use super::{ArticleContent, ExportError, ExportService};

    const ARTICLE_ID: &str = "01f00000-0000-7000-8000-000000000001";
    const ARTICLE_BRANCH: &str = "blog-writer/01f00000-0000-7000-8000-000000000001";
    const ARTICLE_FILE_UPDATED_AT: &str = "2031-02-03T04:05:06Z";
    const SLUG: &str = "sample-entry";
    const BODY: &str = indoc! {"
        ---
        title: Sample
        ---

        Body
    "};
    const OLD_BODY: &str = "previous article content\n";
    const FILE_PATH: &str = "posts/sample-entry.mdx";
    const EXPORT_DATE: &str = "2031-04-07";
    const DATED_FILE_PATH: &str = "posts/2031-04-07-sample-entry.mdx";
    const OLD_DATED_FILE_PATH: &str = "posts/2031-04-06-sample-entry.mdx";
    const OGP_JSON_PATH: &str = "data/link-cards.json";
    const BASE_HEAD_SHA: &str = "base-sha";
    const BRANCH_HEAD_SHA: &str = "branch-head-sha";
    const EXPECTED_CREATE_COMMIT_MUTATION: &str = "mutation CreateCommitOnBranch($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }";

    static NEXT_TOKEN_FILE: AtomicUsize = AtomicUsize::new(0);

    struct Fixture {
        pub github: MockServer,
        pub octo_sts: MockServer,
        pub service: ExportService,
        token_file: PathBuf,
    }

    struct TestFetcher {
        available: bool,
        unavailable_urls: Vec<String>,
        calls: Mutex<Vec<String>>,
    }

    impl TestFetcher {
        fn available() -> Arc<Self> {
            Arc::new(Self {
                available: true,
                unavailable_urls: vec![],
                calls: Mutex::new(Vec::new()),
            })
        }

        fn unavailable() -> Arc<Self> {
            Arc::new(Self {
                available: false,
                unavailable_urls: vec![],
                calls: Mutex::new(Vec::new()),
            })
        }

        fn with_unavailable_url(url: &str) -> Arc<Self> {
            Arc::new(Self {
                available: true,
                unavailable_urls: vec![url.to_owned()],
                calls: Mutex::new(Vec::new()),
            })
        }
    }

    impl SafeFetchService for TestFetcher {
        fn fetch<'a>(&'a self, url: &'a str) -> SafeFetchFuture<'a> {
            self.calls.lock().unwrap().push(url.to_owned());
            let response = if self.available
                && !self.unavailable_urls.iter().any(|item| item == url)
            {
                Ok(FetchResponse {
                    final_url: reqwest::Url::parse(url).unwrap(),
                    body: br#"<meta property="og:title" content="Card title"><meta property="og:description" content="Card description"><meta property="og:image" content="/card.png">"#.to_vec(),
                    content_type: Some("text/html".to_owned()),
                })
            } else {
                Err(SafeFetchError::DisallowedAddress)
            };
            Box::pin(async move { response })
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.token_file);
        }
    }

    async fn fixture() -> Fixture {
        fixture_with_destination(destination()).await
    }

    async fn fixture_with_destination(destination: ExportDestination) -> Fixture {
        let github = MockServer::start().await;
        let octo_sts = MockServer::start().await;
        let token_file = std::env::temp_dir().join(format!(
            "blog-writer-export-token-{}-{}",
            std::process::id(),
            NEXT_TOKEN_FILE.fetch_add(1, Ordering::Relaxed)
        ));
        fs::write(&token_file, "service-account-token\n").unwrap();
        let service = ExportService::with_github_api_url(
            ExportConfig {
                destinations: vec![destination],
                octo_sts_url: octo_sts.uri(),
                octo_sts_identity: "writer-export".to_owned(),
                octo_sts_sa_token_path: token_file.clone(),
                images: None,
            },
            github.uri(),
        )
        .unwrap();

        Fixture {
            github,
            octo_sts,
            service,
            token_file,
        }
    }

    fn destination() -> ExportDestination {
        ExportDestination {
            id: "site-one".to_owned(),
            repository: "writer/notes".to_owned(),
            base_branch: "main".to_owned(),
            path_template: "posts/{slug}.mdx".to_owned(),
            article_url_template: None,
            format: ExportFormat::Mdx,
            frontmatter_template: "title: {{ title }}".to_owned(),
            frontmatter_fields: Vec::new(),
            ogp_json_path: None,
            generated_paths: Vec::new(),
        }
    }

    fn image_destination() -> ExportDestination {
        ExportDestination {
            id: "sample-destination".to_owned(),
            base_branch: "sample-branch".to_owned(),
            frontmatter_fields: vec![
                FrontmatterField {
                    key: "image-key".to_owned(),
                    label: "Image".to_owned(),
                    field_type: FrontmatterFieldType::Image,
                    directory: Some("sample/images".to_owned()),
                },
                FrontmatterField {
                    key: "text-key".to_owned(),
                    label: "Text".to_owned(),
                    field_type: FrontmatterFieldType::Text,
                    directory: None,
                },
            ],
            ..destination()
        }
    }

    fn destination_with_ogp_json() -> ExportDestination {
        ExportDestination {
            ogp_json_path: Some(OGP_JSON_PATH.to_owned()),
            ..destination()
        }
    }

    fn dated_destination() -> ExportDestination {
        ExportDestination {
            path_template: "posts/{date}-{slug}.mdx".to_owned(),
            ..destination()
        }
    }

    fn publish_request(sha: Option<&str>) -> ArticleContent {
        ArticleContent {
            date: None,
            slug: SLUG.to_owned(),
            content: BODY.to_owned(),
            sha: sha.map(str::to_owned),
        }
    }

    fn api_router(fixture: &Fixture) -> axum::Router {
        app::router(
            AppState {
                export: Some(fixture.service.clone()),
                database: None,
                ..AppState::default()
            },
            HostOriginPolicy::new(
                vec!["localhost:3000".to_owned()],
                vec!["http://localhost:3000".to_owned()],
            ),
        )
    }

    async fn response_json(response: axum::response::Response) -> (u16, serde_json::Value) {
        let status = response.status().as_u16();
        let body =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();
        (status, body)
    }

    async fn mock_token_exchange(fixture: &Fixture) {
        Mock::given(method("GET"))
            .and(path("/sts/exchange"))
            .and(query_param("scope", "writer/notes"))
            .and(query_param("identity", "writer-export"))
            .and(header("authorization", "Bearer service-account-token"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "token": "github-installation-token"
            })))
            .expect(1)
            .mount(&fixture.octo_sts)
            .await;
    }

    fn github_auth() -> wiremock::matchers::HeaderExactMatcher {
        header("authorization", "Bearer github-installation-token")
    }

    async fn mock_pulls(fixture: &Fixture, pulls: serde_json::Value) {
        let has_open_pull = pulls.as_array().is_some_and(|pulls| !pulls.is_empty());
        mock_open_pull_request_list(fixture, pulls).await;
        mock_published_pull_history(fixture, json!([])).await;
        if has_open_pull {
            mock_open_pull_head_and_files(fixture).await;
        }
    }

    async fn mock_open_pull_request_list(fixture: &Fixture, pulls: serde_json::Value) {
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls"))
            .and(query_param("state", "open"))
            .and(query_param(
                "head",
                format!("writer:blog-writer/{ARTICLE_ID}"),
            ))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(pulls))
            .expect(1)
            .mount(&fixture.github)
            .await;
    }

    async fn mock_published_pull_history(fixture: &Fixture, pulls: serde_json::Value) {
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls"))
            .and(query_param("state", "closed"))
            .and(query_param(
                "head",
                format!("writer:blog-writer/{ARTICLE_ID}"),
            ))
            .and(query_param("base", "main"))
            .and(query_param("sort", "created"))
            .and(query_param("direction", "desc"))
            .and(query_param("per_page", "100"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(pulls))
            .expect(1)
            .mount(&fixture.github)
            .await;
    }

    async fn mock_published_pull_files(fixture: &Fixture, number: u64, files: serde_json::Value) {
        Mock::given(method("GET"))
            .and(path(format!("/repos/writer/notes/pulls/{number}/files")))
            .and(query_param("per_page", "100"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(files))
            .expect(1)
            .mount(&fixture.github)
            .await;
    }

    async fn mock_published_base_article(
        fixture: &Fixture,
        number: u64,
        path: &str,
        content: &str,
    ) {
        mock_token_exchange(fixture).await;
        mock_open_pull_request_list(fixture, json!([])).await;
        mock_published_pull_history(
            fixture,
            json!([{
                "number": number,
                "html_url": format!("https://github.example/writer/notes/pull/{number}"),
                "merged_at": "2030-12-31T00:00:00Z"
            }]),
        )
        .await;
        mock_published_pull_files(
            fixture,
            number,
            json!([{ "filename": path, "status": "modified" }]),
        )
        .await;
        mock_article_contents_read(
            fixture,
            path,
            "main",
            Some(content),
            Some("base-article-sha"),
        )
        .await;
        mock_base_reference(fixture).await;
    }

    async fn mock_article_file_commit(fixture: &Fixture, file_path: &str, reference: &str) {
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/commits"))
            .and(query_param("sha", reference))
            .and(query_param("path", file_path))
            .and(query_param("per_page", "1"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([{
                "commit": { "committer": { "date": "2031-02-03T04:05:06Z" } }
            }])))
            .expect(1)
            .mount(&fixture.github)
            .await;
    }

    async fn mock_graphql_http_error(fixture: &Fixture, status: u16) {
        Mock::given(method("POST"))
            .and(path("/graphql"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(status))
            .expect(1)
            .mount(&fixture.github)
            .await;
    }

    async fn mock_open_pull_head_and_files(fixture: &Fixture) {
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/git/ref/heads/{ARTICLE_BRANCH}"
            )))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "object": { "sha": BRANCH_HEAD_SHA }
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;
        mock_compare_files(fixture, json!([])).await;
    }

    async fn mock_compare_files(fixture: &Fixture, files: serde_json::Value) {
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/compare/main...{BRANCH_HEAD_SHA}"
            )))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "files": files })))
            .expect(1)
            .mount(&fixture.github)
            .await;
    }

    async fn mock_open_pull_with_files(fixture: &Fixture, files: serde_json::Value) {
        mock_open_pull_with_files_and_history(fixture, files, json!([])).await;
    }

    async fn mock_open_pull_with_files_and_history(
        fixture: &Fixture,
        files: serde_json::Value,
        history: serde_json::Value,
    ) {
        mock_token_exchange(fixture).await;
        mock_published_pull_history(fixture, history).await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls"))
            .and(query_param("state", "open"))
            .and(query_param(
                "head",
                format!("writer:blog-writer/{ARTICLE_ID}"),
            ))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([{
                "number": 12,
                "html_url": "https://github.example/writer/notes/pull/12",
                "state": "open"
            }])))
            .expect(1)
            .mount(&fixture.github)
            .await;
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/git/ref/heads/{ARTICLE_BRANCH}"
            )))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "object": { "sha": BRANCH_HEAD_SHA }
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;
        mock_compare_files(fixture, files).await;
    }

    async fn mock_open_pull_list(fixture: &Fixture) {
        mock_token_exchange(fixture).await;
        mock_published_pull_history(fixture, json!([])).await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls"))
            .and(query_param("state", "open"))
            .and(query_param(
                "head",
                format!("writer:blog-writer/{ARTICLE_ID}"),
            ))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([{
                "number": 12,
                "html_url": "https://github.example/writer/notes/pull/12",
                "state": "open"
            }])))
            .expect(1)
            .mount(&fixture.github)
            .await;
        mock_compare_files(fixture, json!([])).await;
    }

    async fn mock_exact_graphql_commit(
        fixture: &Fixture,
        expected_head: &str,
        additions: &[(&str, &str)],
        deletions: &[&str],
        message: &str,
    ) {
        let additions = additions
            .iter()
            .map(|(path, content)| {
                json!({
                    "path": path,
                    "contents": STANDARD.encode(content.as_bytes()),
                })
            })
            .collect::<Vec<_>>();
        let deletions = deletions
            .iter()
            .map(|path| json!({ "path": path }))
            .collect::<Vec<_>>();
        Mock::given(method("POST"))
            .and(path("/graphql"))
            .and(body_json(json!({
                "query": EXPECTED_CREATE_COMMIT_MUTATION,
                "variables": {
                    "input": {
                        "branch": {
                            "repositoryNameWithOwner": "writer/notes",
                            "branchName": ARTICLE_BRANCH,
                        },
                        "expectedHeadOid": expected_head,
                        "fileChanges": { "additions": additions, "deletions": deletions },
                        "message": { "headline": message, "body": "" },
                    }
                }
            })))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "data": {
                    "createCommitOnBranch": {
                        "commit": { "oid": "new-commit-sha" }
                    }
                }
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;
    }

    async fn mock_open_pull_article_read(fixture: &Fixture, article_content: &str, sha: &str) {
        mock_open_pull(fixture).await;
        mock_article_contents_read(
            fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(article_content),
            Some(sha),
        )
        .await;
    }

    async fn mock_open_pull(fixture: &Fixture) {
        mock_token_exchange(fixture).await;
        mock_pulls(
            fixture,
            json!([{
                "number": 12,
                "html_url": "https://github.example/writer/notes/pull/12",
                "state": "open"
            }]),
        )
        .await;
    }

    async fn mock_article_contents_read(
        fixture: &Fixture,
        file_path: &str,
        reference: &str,
        content: Option<&str>,
        sha: Option<&str>,
    ) {
        let response = match (content, sha) {
            (Some(content), Some(sha)) => ResponseTemplate::new(200).set_body_json(json!({
                "content": STANDARD.encode(content.as_bytes()),
                "sha": sha,
                "encoding": "base64"
            })),
            (None, None) => ResponseTemplate::new(404),
            _ => unreachable!(),
        };
        Mock::given(method("GET"))
            .and(path(format!("/repos/writer/notes/contents/{file_path}")))
            .and(query_param("ref", reference))
            .and(github_auth())
            .respond_with(response)
            .expect(1)
            .mount(&fixture.github)
            .await;
    }

    async fn mock_no_github_writes(fixture: &Fixture) {
        for request_method in ["POST", "PATCH"] {
            Mock::given(method(request_method))
                .respond_with(ResponseTemplate::new(500))
                .expect(0)
                .mount(&fixture.github)
                .await;
        }
    }

    fn expected_ogp_content(value: serde_json::Value) -> String {
        let mut content = serde_json::to_string_pretty(&value).unwrap();
        content.push('\n');
        content
    }

    async fn mock_ogp_json_read(fixture: &Fixture, content: Option<&str>) {
        mock_ogp_json_read_for_reference(fixture, BRANCH_HEAD_SHA, content).await;
    }

    async fn mock_base_ogp_json_read(fixture: &Fixture, content: Option<&str>) {
        mock_ogp_json_read_for_reference(fixture, "main", content).await;
    }

    async fn mock_ogp_json_read_for_reference(
        fixture: &Fixture,
        reference: &str,
        content: Option<&str>,
    ) {
        let response = match content {
            Some(content) => ResponseTemplate::new(200).set_body_json(json!({
                "content": STANDARD.encode(content.as_bytes()),
                "sha": "json-sha",
                "encoding": "base64"
            })),
            None => ResponseTemplate::new(404),
        };
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/contents/{OGP_JSON_PATH}"
            )))
            .and(query_param("ref", reference))
            .and(github_auth())
            .respond_with(response)
            .expect(1)
            .mount(&fixture.github)
            .await;
    }

    async fn mock_base_reference(fixture: &Fixture) {
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/git/ref/heads/main"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "object": { "sha": BASE_HEAD_SHA }
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;
    }

    async fn mock_base_reference_and_missing_article_branch(fixture: &Fixture) {
        mock_base_reference(fixture).await;
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/git/ref/heads/blog-writer/{ARTICLE_ID}"
            )))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(404))
            .expect(1)
            .mount(&fixture.github)
            .await;
    }

    #[tokio::test]
    async fn github_requests_send_a_user_agent() {
        let fixture = fixture().await;
        mock_token_exchange(&fixture).await;
        mock_pulls(&fixture, json!([])).await;
        mock_base_reference(&fixture).await;

        let result = fixture
            .service
            .get_article_file(&destination(), ARTICLE_ID, None, SLUG)
            .await;
        let user_agents = fixture
            .github
            .received_requests()
            .await
            .unwrap_or_default()
            .iter()
            .map(|request| {
                request
                    .headers
                    .get("user-agent")
                    .map(|value| value.to_str().unwrap().to_owned())
            })
            .collect::<Vec<_>>();

        assert_eq!(
            (result, user_agents),
            (
                Ok(super::ArticleFileSnapshot {
                    path: None,
                    file: None,
                    published: None,
                    updated_at: None,
                    pull_request: None,
                }),
                vec![
                    Some("blog-writer".to_owned()),
                    Some("blog-writer".to_owned()),
                    Some("blog-writer".to_owned()),
                    Some("blog-writer".to_owned())
                ]
            )
        );
    }

    #[tokio::test]
    async fn returns_open_pull_request_metadata_without_a_file_timestamp() {
        let fixture = fixture().await;
        mock_open_pull_with_files(&fixture, json!([])).await;
        mock_article_contents_read(&fixture, FILE_PATH, BRANCH_HEAD_SHA, None, None).await;

        let actual = fixture
            .service
            .get_article_file(&destination(), ARTICLE_ID, None, SLUG)
            .await;

        assert_eq!(
            actual,
            Ok(super::ArticleFileSnapshot {
                path: None,
                file: None,
                published: None,
                updated_at: None,
                pull_request: Some(super::ArticleFilePullRequest::open(
                    12,
                    "https://github.example/writer/notes/pull/12".to_owned(),
                )),
            })
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn creates_branch_commits_file_and_opens_pull_request() {
        let fixture = fixture().await;
        mock_token_exchange(&fixture).await;
        mock_pulls(&fixture, json!([])).await;
        mock_base_reference_and_missing_article_branch(&fixture).await;
        Mock::given(method("POST"))
            .and(path("/repos/writer/notes/git/refs"))
            .and(body_json(json!({
                "ref": format!("refs/heads/blog-writer/{ARTICLE_ID}"),
                "sha": "base-sha"
            })))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(201))
            .expect(1)
            .mount(&fixture.github)
            .await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BASE_HEAD_SHA,
            Some(OLD_BODY),
            Some("file-sha"),
        )
        .await;
        mock_exact_graphql_commit(
            &fixture,
            BASE_HEAD_SHA,
            &[(FILE_PATH, BODY)],
            &[],
            &format!("Publish {FILE_PATH}"),
        )
        .await;
        Mock::given(method("POST"))
            .and(path("/repos/writer/notes/pulls"))
            .and(body_json(json!({
                "title": format!("Publish {SLUG}"),
                "head": format!("blog-writer/{ARTICLE_ID}"),
                "base": "main",
                "body": "Published from blog-writer."
            })))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(201).set_body_json(json!({
                "number": 12,
                "html_url": "https://github.example/writer/notes/pull/12",
                "state": "open"
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;

        let actual = fixture
            .service
            .publish_article(
                &destination(),
                ARTICLE_ID,
                &publish_request(Some("file-sha")),
                TestFetcher::unavailable(),
            )
            .await;

        assert_eq!(
            actual,
            Ok("https://github.example/writer/notes/pull/12".to_owned())
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn returns_bad_request_without_writes_when_base_has_no_changes() {
        let fixture = fixture().await;
        mock_token_exchange(&fixture).await;
        mock_pulls(&fixture, json!([])).await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/git/ref/heads/main"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "object": { "sha": BASE_HEAD_SHA }
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BASE_HEAD_SHA,
            Some(BODY),
            Some("file-sha"),
        )
        .await;
        mock_no_github_writes(&fixture).await;

        let response = api_router(&fixture)
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/api/export/site-one/articles/{ARTICLE_ID}"))
                    .header("host", "localhost:3000")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        json!({
                            "slug": SLUG,
                            "content": BODY,
                            "sha": "file-sha"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(
            response_json(response).await,
            (400, json!({ "error": "There are no changes to publish" }))
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn returns_the_open_pull_url_without_a_commit_when_article_is_unchanged() {
        let fixture = fixture().await;
        mock_open_pull(&fixture).await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(BODY),
            Some("file-sha"),
        )
        .await;
        mock_no_github_writes(&fixture).await;

        let actual = fixture
            .service
            .publish_article(
                &destination(),
                ARTICLE_ID,
                &publish_request(Some("file-sha")),
                TestFetcher::unavailable(),
            )
            .await;

        assert_eq!(
            actual,
            Ok("https://github.example/writer/notes/pull/12".to_owned())
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn commits_only_old_article_deletions_when_target_content_is_unchanged() {
        let fixture = fixture().await;
        mock_open_pull_with_files(
            &fixture,
            json!([
                { "filename": "posts/old-entry.mdx", "status": "added" },
                { "filename": FILE_PATH, "status": "added" }
            ]),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(BODY),
            Some("file-sha"),
        )
        .await;
        mock_exact_graphql_commit(
            &fixture,
            BRANCH_HEAD_SHA,
            &[],
            &["posts/old-entry.mdx"],
            &format!("Publish {FILE_PATH}"),
        )
        .await;

        let actual = fixture
            .service
            .publish_article(
                &destination(),
                ARTICLE_ID,
                &publish_request(Some("file-sha")),
                TestFetcher::unavailable(),
            )
            .await;

        assert_eq!(
            actual,
            Ok("https://github.example/writer/notes/pull/12".to_owned())
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn commits_article_ogp_and_pr_added_file_deletion_together() {
        let fixture = fixture().await;
        let article = "<CardLink href=\"https://new.example/page\" />";
        let expected_ogp = expected_ogp_content(json!({
            "https://new.example/page": {
                "title": "Card title",
                "description": "Card description",
                "image": "https://new.example/card.png"
            }
        }));
        mock_open_pull_with_files(
            &fixture,
            json!([
                { "filename": "posts/old-entry.mdx", "status": "added" },
                { "filename": "posts/older-entry.mdx", "status": "renamed" },
                { "filename": "posts/protected-entry.mdx", "status": "modified" },
                { "filename": "assets/image.png", "status": "added" }
            ]),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            "posts/old-entry.mdx",
            BRANCH_HEAD_SHA,
            Some(OLD_BODY),
            Some("old-file-sha"),
        )
        .await;
        mock_article_contents_read(&fixture, "posts/new-entry.mdx", BRANCH_HEAD_SHA, None, None)
            .await;
        mock_ogp_json_read(&fixture, None).await;
        mock_base_ogp_json_read(&fixture, None).await;
        mock_exact_graphql_commit(
            &fixture,
            BRANCH_HEAD_SHA,
            &[
                ("posts/new-entry.mdx", article),
                (OGP_JSON_PATH, &expected_ogp),
            ],
            &["posts/old-entry.mdx", "posts/older-entry.mdx"],
            "Publish posts/new-entry.mdx",
        )
        .await;

        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: "new-entry".to_owned(),
                    content: article.to_owned(),
                    sha: Some("old-file-sha".to_owned()),
                },
                TestFetcher::available(),
            )
            .await;

        assert_eq!(
            actual,
            Ok("https://github.example/writer/notes/pull/12".to_owned())
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn rejects_a_new_article_path_occupied_by_another_file() {
        let fixture = fixture().await;
        mock_open_pull_with_files(
            &fixture,
            json!([{ "filename": "posts/old-entry.mdx", "status": "added" }]),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            "posts/old-entry.mdx",
            BRANCH_HEAD_SHA,
            Some(OLD_BODY),
            Some("old-file-sha"),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            "posts/new-entry.mdx",
            BRANCH_HEAD_SHA,
            Some("another file\n"),
            Some("other-file-sha"),
        )
        .await;
        mock_no_github_writes(&fixture).await;

        let response = api_router(&fixture)
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/api/export/site-one/articles/{ARTICLE_ID}"))
                    .header("host", "localhost:3000")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        json!({
                            "slug": "new-entry",
                            "content": BODY,
                            "sha": "old-file-sha"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(
            response_json(response).await,
            (
                400,
                json!({ "error": "The requested article path already contains another file" })
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn get_prefers_the_requested_path_among_pr_article_candidates() {
        let fixture = fixture().await;
        mock_open_pull_with_files(
            &fixture,
            json!([
                { "filename": "posts/older-entry.mdx", "status": "added" },
                { "filename": FILE_PATH, "status": "copied" }
            ]),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(BODY),
            Some("current-file-sha"),
        )
        .await;
        mock_article_file_commit(&fixture, FILE_PATH, BRANCH_HEAD_SHA).await;

        let actual = fixture
            .service
            .get_article_file(&destination(), ARTICLE_ID, None, SLUG)
            .await;

        assert_eq!(
            actual,
            Ok(super::ArticleFileSnapshot {
                path: Some(FILE_PATH.to_owned()),
                file: Some(super::RemoteFile {
                    content: BODY.to_owned(),
                    sha: "current-file-sha".to_owned(),
                }),
                published: None,
                updated_at: Some(ARTICLE_FILE_UPDATED_AT.to_owned()),
                pull_request: Some(super::ArticleFilePullRequest::open(
                    12,
                    "https://github.example/writer/notes/pull/12".to_owned(),
                )),
            })
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn get_uses_the_first_candidate_when_requested_path_is_not_in_the_pr() {
        let fixture = fixture().await;
        mock_open_pull_with_files(
            &fixture,
            json!([
                { "filename": "posts/first-entry.mdx", "status": "added" },
                { "filename": "posts/sample-entry.mdx", "status": "modified" }
            ]),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            "posts/first-entry.mdx",
            BRANCH_HEAD_SHA,
            Some(OLD_BODY),
            Some("first-file-sha"),
        )
        .await;
        mock_article_file_commit(&fixture, "posts/first-entry.mdx", BRANCH_HEAD_SHA).await;

        let actual = fixture
            .service
            .get_article_file(&destination(), ARTICLE_ID, None, SLUG)
            .await;

        assert_eq!(
            actual,
            Ok(super::ArticleFileSnapshot {
                path: Some("posts/first-entry.mdx".to_owned()),
                file: Some(super::RemoteFile {
                    content: OLD_BODY.to_owned(),
                    sha: "first-file-sha".to_owned(),
                }),
                published: None,
                updated_at: Some(ARTICLE_FILE_UPDATED_AT.to_owned()),
                pull_request: Some(super::ArticleFilePullRequest::open(
                    12,
                    "https://github.example/writer/notes/pull/12".to_owned(),
                )),
            })
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn get_returns_the_published_path_and_date_when_request_values_differ() {
        let fixture = fixture().await;
        let published_path = "posts/published-entry.mdx";
        let published_content = indoc! {"
            ---
            title: Entry
            date: '2030-12-31'
            ---

            # Existing entry
        "};
        mock_token_exchange(&fixture).await;
        mock_open_pull_request_list(&fixture, json!([])).await;
        mock_published_pull_history(
            &fixture,
            json!([
                { "number": 45, "html_url": "https://github.example/writer/notes/pull/45", "merged_at": null },
                { "number": 43, "html_url": "https://github.example/writer/notes/pull/43", "merged_at": "2031-01-03T00:00:00Z" },
                { "number": 42, "html_url": "https://github.example/writer/notes/pull/42", "merged_at": "2030-12-31T00:00:00Z" }
            ]),
        )
        .await;
        mock_published_pull_files(
            &fixture,
            43,
            json!([{ "filename": "posts/stale-entry.mdx", "status": "added" }]),
        )
        .await;
        mock_published_pull_files(
            &fixture,
            42,
            json!([
                { "filename": OGP_JSON_PATH, "status": "modified" },
                { "filename": "posts/removed-entry.mdx", "status": "removed" },
                { "filename": published_path, "status": "modified" }
            ]),
        )
        .await;
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/contents/{OGP_JSON_PATH}"
            )))
            .and(query_param("ref", "main"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(404))
            .expect(0)
            .mount(&fixture.github)
            .await;
        mock_article_contents_read(&fixture, "posts/stale-entry.mdx", "main", None, None).await;
        mock_article_contents_read(
            &fixture,
            published_path,
            "main",
            Some(published_content),
            Some("base-published-sha"),
        )
        .await;
        mock_base_reference(&fixture).await;
        mock_article_contents_read(
            &fixture,
            published_path,
            BASE_HEAD_SHA,
            Some(published_content),
            Some("current-published-sha"),
        )
        .await;
        mock_article_file_commit(&fixture, published_path, BASE_HEAD_SHA).await;

        let response = api_router(&fixture)
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(format!(
                        "/api/export/site-one/articles/{ARTICLE_ID}?slug=changed-entry&date=2031-01-01"
                    ))
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(
            response_json(response).await,
            (
                200,
                json!({
                    "path": published_path,
                    "content": published_content,
                    "sha": "current-published-sha",
                    "published": {
                        "path": published_path,
                        "date": "2030-12-31"
                    },
                    "updated_at": ARTICLE_FILE_UPDATED_AT,
                    "pull_request": {
                        "number": 42,
                        "url": "https://github.example/writer/notes/pull/42",
                        "state": "merged"
                    }
                })
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn get_keeps_the_published_path_when_it_exists_on_an_open_pull_request() {
        let fixture = fixture().await;
        let published_path = "posts/published-entry.mdx";
        let published_content = indoc! {"
            ---
            date: 2030-12-31
            ---

            # Updated entry
        "};
        mock_open_pull_with_files_and_history(
            &fixture,
            json!([{ "filename": "posts/extra-entry.mdx", "status": "added" }]),
            json!([{
                "number": 42,
                "html_url": "https://github.example/writer/notes/pull/42",
                "merged_at": "2030-12-31T00:00:00Z"
            }]),
        )
        .await;
        mock_published_pull_files(
            &fixture,
            42,
            json!([{ "filename": published_path, "status": "modified" }]),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            published_path,
            "main",
            Some(indoc! {"
                ---
                date: 2030-12-31
                ---

                # Existing entry
            "}),
            Some("base-published-sha"),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            published_path,
            BRANCH_HEAD_SHA,
            Some(published_content),
            Some("current-published-sha"),
        )
        .await;
        mock_article_file_commit(&fixture, published_path, BRANCH_HEAD_SHA).await;

        let response = api_router(&fixture)
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(format!(
                        "/api/export/site-one/articles/{ARTICLE_ID}?slug=changed-entry"
                    ))
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(
            response_json(response).await,
            (
                200,
                json!({
                    "path": published_path,
                    "content": published_content,
                    "sha": "current-published-sha",
                    "published": {
                        "path": published_path,
                        "date": "2030-12-31"
                    },
                    "updated_at": ARTICLE_FILE_UPDATED_AT,
                    "pull_request": {
                        "number": 12,
                        "url": "https://github.example/writer/notes/pull/12",
                        "state": "open"
                    }
                })
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn get_uses_the_open_pull_request_candidate_when_the_published_path_is_missing() {
        let fixture = fixture().await;
        let published_path = "posts/published-entry.mdx";
        let current_path = "posts/renamed-entry.mdx";
        mock_open_pull_with_files_and_history(
            &fixture,
            json!([
                { "filename": published_path, "status": "removed" },
                { "filename": current_path, "status": "renamed" }
            ]),
            json!([{
                "number": 42,
                "html_url": "https://github.example/writer/notes/pull/42",
                "merged_at": "2030-12-31T00:00:00Z"
            }]),
        )
        .await;
        mock_published_pull_files(
            &fixture,
            42,
            json!([{ "filename": published_path, "status": "modified" }]),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            published_path,
            "main",
            Some(indoc! {"
                ---
                date: 2030-12-31
                ---

                # Existing entry
            "}),
            Some("base-published-sha"),
        )
        .await;
        mock_article_contents_read(&fixture, published_path, BRANCH_HEAD_SHA, None, None).await;
        mock_article_contents_read(
            &fixture,
            current_path,
            BRANCH_HEAD_SHA,
            Some(indoc! {"
                # Renamed entry
            "}),
            Some("renamed-file-sha"),
        )
        .await;
        mock_article_file_commit(&fixture, current_path, BRANCH_HEAD_SHA).await;

        let response = api_router(&fixture)
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(format!(
                        "/api/export/site-one/articles/{ARTICLE_ID}?slug=changed-entry"
                    ))
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(
            response_json(response).await,
            (
                200,
                json!({
                    "path": current_path,
                    "content": indoc! {"
                        # Renamed entry
                    "},
                    "sha": "renamed-file-sha",
                    "published": {
                        "path": published_path,
                        "date": "2030-12-31"
                    },
                    "updated_at": ARTICLE_FILE_UPDATED_AT,
                    "pull_request": {
                        "number": 12,
                        "url": "https://github.example/writer/notes/pull/12",
                        "state": "open"
                    }
                })
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[case::path(
        indoc! {"
            ---
            date: 2030-12-31
            ---

            # Existing entry
        "},
        "other-entry",
        indoc! {"
            ---
            date: 2030-12-31
            ---

            # Updated entry
        "},
        "Published article is at `posts/published-entry.mdx` with date `2030-12-31`. Use that path and date to update it"
    )]
    #[case::date(
        indoc! {"
            ---
            date: '2030-12-31'
            ---

            # Existing entry
        "},
        "published-entry",
        indoc! {"
            ---
            date: 2031-01-01
            ---

            # Updated entry
        "},
        "Published article is at `posts/published-entry.mdx` with date `2030-12-31`. Use that path and date to update it"
    )]
    #[case::missing_submitted_date(
        indoc! {"
            ---
            date: '2030-12-31'
            ---

            # Existing entry
        "},
        "published-entry",
        indoc! {"
            ---
            title: Updated entry
            ---

            # Updated entry
        "},
        "Published article is at `posts/published-entry.mdx` with date `2030-12-31`. Use that path and date to update it"
    )]
    #[case::path_without_published_date(
        indoc! {"
            ---
            title: Existing entry
            ---

            # Existing entry
        "},
        "other-entry",
        BODY,
        "Published article is at `posts/published-entry.mdx`. Use that path to update it"
    )]
    #[tokio::test]
    async fn rejects_updates_that_change_a_published_path_or_date(
        #[case] published_content: &str,
        #[case] slug: &str,
        #[case] content: &str,
        #[case] expected_error: &str,
    ) {
        let fixture = fixture().await;
        let published_path = "posts/published-entry.mdx";
        mock_published_base_article(&fixture, 42, published_path, published_content).await;
        mock_no_github_writes(&fixture).await;

        let response = api_router(&fixture)
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/api/export/site-one/articles/{ARTICLE_ID}"))
                    .header("host", "localhost:3000")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        json!({
                            "slug": slug,
                            "content": content,
                            "sha": null
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(
            response_json(response).await,
            (400, json!({"error": expected_error}))
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[case::preserves_existing_date(
        indoc! {"
            ---
            date: 2030-12-31
            ---

            # Existing entry
        "},
        indoc! {"
            ---
            date: 2030-12-31
            ---

            # Updated entry
        "}
    )]
    #[case::allows_new_date_when_published_date_is_missing(
        indoc! {"
            ---
            title: Existing entry
            ---

            # Existing entry
        "},
        indoc! {"
            ---
            date: 2031-01-01
            ---

            # Updated entry
        "}
    )]
    #[tokio::test]
    async fn updates_a_published_article_at_its_existing_path_and_removes_extra_candidates(
        #[case] published_content: &str,
        #[case] updated_content: &str,
    ) {
        let fixture = fixture().await;
        let published_path = "posts/published-entry.mdx";
        let extra_path = "posts/extra-entry.mdx";
        mock_open_pull_with_files_and_history(
            &fixture,
            json!([
                { "filename": published_path, "status": "modified" },
                { "filename": extra_path, "status": "added" }
            ]),
            json!([{
                "number": 42,
                "html_url": "https://github.example/writer/notes/pull/42",
                "merged_at": "2030-12-31T00:00:00Z"
            }]),
        )
        .await;
        mock_published_pull_files(
            &fixture,
            42,
            json!([{ "filename": published_path, "status": "modified" }]),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            published_path,
            "main",
            Some(published_content),
            Some("base-published-sha"),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            published_path,
            BRANCH_HEAD_SHA,
            Some(OLD_BODY),
            Some("current-published-sha"),
        )
        .await;
        mock_exact_graphql_commit(
            &fixture,
            BRANCH_HEAD_SHA,
            &[(published_path, updated_content)],
            &[extra_path],
            &format!("Publish {published_path}"),
        )
        .await;

        let actual = fixture
            .service
            .publish_article(
                &destination(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: "published-entry".to_owned(),
                    content: updated_content.to_owned(),
                    sha: Some("current-published-sha".to_owned()),
                },
                TestFetcher::unavailable(),
            )
            .await;

        assert_eq!(
            actual,
            Ok("https://github.example/writer/notes/pull/12".to_owned())
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn adds_only_missing_unique_card_links_to_the_existing_ogp_json() {
        let fixture = fixture().await;
        let fetcher = TestFetcher::available();
        let article = indoc! {r#"
            <CardLink href="https://cached.example/page" />
            <CardLink href="https://new.example/page" />
            <CardLink href="https://new.example/page" />
        "#};
        let existing = indoc! {r#"
            {
              "https://old.example/page": {
                "title": "Old title",
                "description": null,
                "image": "/old.png"
              },
              "https://cached.example/page": {
                "title": "Cached title"
              }
            }
        "#};
        let expected_json = json!({
            "https://old.example/page": {
                "title": "Old title",
                "description": null,
                "image": "/old.png"
            },
            "https://cached.example/page": {
                "title": "Cached title"
            },
            "https://new.example/page": {
                "title": "Card title",
                "description": "Card description",
                "image": "https://new.example/card.png"
            }
        });
        let expected_content = expected_ogp_content(expected_json);

        mock_open_pull(&fixture).await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(article),
            Some("file-sha"),
        )
        .await;
        mock_ogp_json_read(&fixture, Some(existing)).await;
        mock_base_ogp_json_read(
            &fixture,
            Some(r#"{"https://cached.example/page":{"title":"Cached title"}}"#),
        )
        .await;
        mock_exact_graphql_commit(
            &fixture,
            BRANCH_HEAD_SHA,
            &[(OGP_JSON_PATH, &expected_content)],
            &[],
            &format!("Publish {FILE_PATH}"),
        )
        .await;

        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article.to_owned(),
                    sha: Some("file-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (
                Ok("https://github.example/writer/notes/pull/12".to_owned()),
                vec!["https://new.example/page".to_owned()]
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn skips_ogp_json_commit_when_all_card_links_already_exist() {
        let fixture = fixture().await;
        let fetcher = TestFetcher::available();
        let article = "<CardLink href=\"https://cached.example/page\" />";
        let existing = r#"{"https://cached.example/page":{"title":"Cached title"}}"#;
        mock_open_pull_article_read(&fixture, article, "file-sha").await;
        mock_ogp_json_read(&fixture, Some(existing)).await;
        mock_base_ogp_json_read(
            &fixture,
            Some(r#"{"https://cached.example/page":{"title":"Cached title"}}"#),
        )
        .await;
        mock_no_github_writes(&fixture).await;

        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article.to_owned(),
                    sha: Some("file-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (
                Ok("https://github.example/writer/notes/pull/12".to_owned()),
                vec![]
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn refreshes_article_branch_only_metadata_and_keeps_other_fields() {
        let fixture = fixture().await;
        let href = "https://branch-only.example/page";
        let article = format!("<CardLink href=\"{href}\" title=\"Written title\" />");
        let existing = json!({
            (href): {
                "title": "Previous title",
                "description": "Previous description",
                "image": "https://example.test/previous.png",
                "provider": "Fictional publisher"
            },
            "https://orphan.example/page": {
                "title": "Unrelated title",
                "provider": "Other publisher"
            }
        });
        let expected = json!({
            (href): {
                "title": "Written title",
                "description": "Card description",
                "image": "https://branch-only.example/card.png",
                "provider": "Fictional publisher"
            },
            "https://orphan.example/page": {
                "title": "Unrelated title",
                "provider": "Other publisher"
            }
        });
        let expected_content = expected_ogp_content(expected);
        mock_open_pull(&fixture).await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(&article),
            Some("file-sha"),
        )
        .await;
        mock_ogp_json_read(&fixture, Some(&serde_json::to_string(&existing).unwrap())).await;
        mock_base_ogp_json_read(&fixture, Some("{}")).await;
        mock_exact_graphql_commit(
            &fixture,
            BRANCH_HEAD_SHA,
            &[(OGP_JSON_PATH, &expected_content)],
            &[],
            &format!("Publish {FILE_PATH}"),
        )
        .await;

        let fetcher = TestFetcher::available();
        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article,
                    sha: Some("file-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (
                Ok("https://github.example/writer/notes/pull/12".to_owned()),
                vec![href.to_owned()]
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn uses_base_entry_without_fetching_when_the_article_branch_is_missing_it() {
        let fixture = fixture().await;
        let href = "https://public.example/page";
        let article = format!("<CardLink href=\"{href}\" title=\"Written title\" />");
        let base = json!({
            (href): {
                "title": "Public title",
                "description": "Public description",
                "image": "https://example.test/public.png",
                "provider": "Fictional publisher"
            }
        });
        let expected = json!({
            (href): {
                "title": "Written title",
                "description": "Public description",
                "image": "https://example.test/public.png",
                "provider": "Fictional publisher"
            }
        });
        let expected_content = expected_ogp_content(expected);
        mock_open_pull(&fixture).await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(&article),
            Some("file-sha"),
        )
        .await;
        mock_ogp_json_read(&fixture, Some("{}")).await;
        mock_base_ogp_json_read(&fixture, Some(&serde_json::to_string(&base).unwrap())).await;
        mock_exact_graphql_commit(
            &fixture,
            BRANCH_HEAD_SHA,
            &[(OGP_JSON_PATH, &expected_content)],
            &[],
            &format!("Publish {FILE_PATH}"),
        )
        .await;

        let fetcher = TestFetcher::available();
        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article,
                    sha: Some("file-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (
                Ok("https://github.example/writer/notes/pull/12".to_owned()),
                vec![]
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[case::failed_refresh_keeps_automatic_metadata_and_applies_manual_values(
        "https://unavailable.example/page",
        true,
        Some("Written title"),
        json!({
            "https://unavailable.example/page": {
                "title": "Written title",
                "description": "Previous description",
                "image": "https://example.test/previous.png",
                "provider": "Fictional publisher"
            }
        }),
        true,
    )]
    #[case::failed_refresh_without_overrides_keeps_entries_and_skips_commit(
        "https://unavailable.example/unchanged",
        true,
        None,
        json!({
            "https://unavailable.example/unchanged": {
                "title": "Previous title",
                "description": "Previous description",
                "image": "https://example.test/previous.png",
                "provider": "Fictional publisher"
            }
        }),
        false,
    )]
    #[case::identical_refresh_skips_commit(
        "https://stable.example/page",
        false,
        None,
        json!({
            "https://stable.example/page": {
                "title": "Card title",
                "description": "Card description",
                "image": "https://stable.example/card.png",
                "provider": "Fictional publisher"
            }
        }),
        false,
    )]
    #[tokio::test]
    async fn applies_refresh_and_manual_values_before_deciding_to_commit(
        #[case] href: &str,
        #[case] unavailable: bool,
        #[case] title_override: Option<&str>,
        #[case] expected: Value,
        #[case] should_commit: bool,
    ) {
        let fixture = fixture().await;
        let article = match title_override {
            Some(title) => format!("<CardLink href=\"{href}\" title=\"{title}\" />"),
            None => format!("<CardLink href=\"{href}\" />"),
        };
        let existing = match unavailable {
            true => json!({
                (href): {
                    "title": "Previous title",
                    "description": "Previous description",
                    "image": "https://example.test/previous.png",
                    "provider": "Fictional publisher"
                }
            }),
            false => expected.clone(),
        };
        mock_open_pull(&fixture).await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(&article),
            Some("file-sha"),
        )
        .await;
        mock_ogp_json_read(&fixture, Some(&serde_json::to_string(&existing).unwrap())).await;
        mock_base_ogp_json_read(&fixture, Some("{}")).await;
        if should_commit {
            let expected_content = expected_ogp_content(expected.clone());
            mock_exact_graphql_commit(
                &fixture,
                BRANCH_HEAD_SHA,
                &[(OGP_JSON_PATH, &expected_content)],
                &[],
                &format!("Publish {FILE_PATH}"),
            )
            .await;
        } else {
            mock_no_github_writes(&fixture).await;
        }

        let fetcher = if unavailable {
            TestFetcher::unavailable()
        } else {
            TestFetcher::available()
        };
        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article,
                    sha: Some("file-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (
                Ok("https://github.example/writer/notes/pull/12".to_owned()),
                vec![href.to_owned()]
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn creates_missing_ogp_json_with_empty_metadata_when_fetch_is_unavailable() {
        let fixture = fixture().await;
        let fetcher = TestFetcher::unavailable();
        let article = "<CardLink href=\"https://unavailable.example/page\" />";
        let expected_json = json!({
            "https://unavailable.example/page": {
                "title": "",
                "description": "",
                "image": ""
            }
        });
        let expected_content = expected_ogp_content(expected_json);
        mock_open_pull(&fixture).await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(article),
            Some("file-sha"),
        )
        .await;
        mock_ogp_json_read(&fixture, None).await;
        mock_exact_graphql_commit(
            &fixture,
            BRANCH_HEAD_SHA,
            &[(OGP_JSON_PATH, &expected_content)],
            &[],
            &format!("Publish {FILE_PATH}"),
        )
        .await;

        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article.to_owned(),
                    sha: Some("file-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (
                Ok("https://github.example/writer/notes/pull/12".to_owned()),
                vec!["https://unavailable.example/page".to_owned()]
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn commits_available_and_unavailable_ogp_metadata_together() {
        let fixture = fixture().await;
        let available_url = "https://available.example/page";
        let unavailable_url = "https://unavailable.example/page";
        let fetcher = TestFetcher::with_unavailable_url(unavailable_url);
        let article = format!(
            "<CardLink href=\"{available_url}\" />\n<CardLink href=\"{unavailable_url}\" />"
        );
        let expected_json = json!({
            "https://available.example/page": {
                "title": "Card title",
                "description": "Card description",
                "image": "https://available.example/card.png"
            },
            "https://unavailable.example/page": {
                "title": "",
                "description": "",
                "image": ""
            }
        });
        let expected_content = expected_ogp_content(expected_json);
        mock_open_pull(&fixture).await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(&article),
            Some("file-sha"),
        )
        .await;
        mock_ogp_json_read(&fixture, None).await;
        mock_exact_graphql_commit(
            &fixture,
            BRANCH_HEAD_SHA,
            &[(OGP_JSON_PATH, &expected_content)],
            &[],
            &format!("Publish {FILE_PATH}"),
        )
        .await;

        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article,
                    sha: Some("file-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;
        let mut fetch_calls = fetcher.calls.lock().unwrap().clone();
        fetch_calls.sort();

        assert_eq!(
            (actual, fetch_calls),
            (
                Ok("https://github.example/writer/notes/pull/12".to_owned()),
                vec![available_url.to_owned(), unavailable_url.to_owned()]
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn does_not_read_ogp_json_when_configured_article_has_no_card_links() {
        let fixture = fixture().await;
        mock_open_pull_article_read(&fixture, BODY, "file-sha").await;
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/contents/{OGP_JSON_PATH}"
            )))
            .respond_with(ResponseTemplate::new(404))
            .expect(0)
            .mount(&fixture.github)
            .await;
        mock_no_github_writes(&fixture).await;

        let fetcher = TestFetcher::available();
        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &publish_request(Some("file-sha")),
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (
                Ok("https://github.example/writer/notes/pull/12".to_owned()),
                vec![]
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn rejects_more_than_50_new_ogp_hrefs_before_writing() {
        let fixture = fixture().await;
        let article = (0..51)
            .map(|index| format!("<CardLink href=\"https://example.test/{index}\" />"))
            .collect::<Vec<_>>()
            .join("\n");
        mock_open_pull(&fixture).await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(article.as_str()),
            Some("file-sha"),
        )
        .await;
        mock_ogp_json_read(&fixture, Some("{}")).await;
        mock_no_github_writes(&fixture).await;

        let fetcher = TestFetcher::available();
        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article,
                    sha: Some("file-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (Err(ExportError::TooManyOgpHrefs), vec![])
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn commits_exactly_50_new_ogp_hrefs() {
        let fixture = fixture().await;
        let hrefs = (0..50)
            .map(|index| format!("https://example.test/{index}"))
            .collect::<Vec<_>>();
        let article = hrefs
            .iter()
            .map(|href| format!("<CardLink href=\"{href}\" />"))
            .collect::<Vec<_>>()
            .join("\n");
        let mut entries = Map::new();
        for href in &hrefs {
            entries.insert(
                href.clone(),
                json!({
                    "title": "Card title",
                    "description": "Card description",
                    "image": "https://example.test/card.png"
                }),
            );
        }
        let expected_content = expected_ogp_content(Value::Object(entries));
        mock_open_pull(&fixture).await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(&article),
            Some("file-sha"),
        )
        .await;
        mock_ogp_json_read(&fixture, None).await;
        mock_exact_graphql_commit(
            &fixture,
            BRANCH_HEAD_SHA,
            &[(OGP_JSON_PATH, &expected_content)],
            &[],
            &format!("Publish {FILE_PATH}"),
        )
        .await;

        let fetcher = TestFetcher::available();
        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article,
                    sha: Some("file-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;
        let mut actual_hrefs = fetcher.calls.lock().unwrap().clone();
        actual_hrefs.sort();
        let mut expected_hrefs = hrefs;
        expected_hrefs.sort();

        assert_eq!(
            (actual, actual_hrefs),
            (
                Ok("https://github.example/writer/notes/pull/12".to_owned()),
                expected_hrefs
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn publish_endpoint_returns_bad_request_for_more_than_50_new_ogp_hrefs() {
        let fixture = fixture_with_destination(destination_with_ogp_json()).await;
        let article = (0..51)
            .map(|index| format!("<CardLink href=\"https://example.test/{index}\" />"))
            .collect::<Vec<_>>()
            .join("\n");
        mock_token_exchange(&fixture).await;
        mock_pulls(
            &fixture,
            json!([{
                "number": 12,
                "html_url": "https://github.example/writer/notes/pull/12",
                "state": "open"
            }]),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(&article),
            Some("file-sha"),
        )
        .await;
        mock_ogp_json_read(&fixture, Some("{}")).await;
        mock_no_github_writes(&fixture).await;

        let response = api_router(&fixture)
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/api/export/site-one/articles/{ARTICLE_ID}"))
                    .header("host", "localhost:3000")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        json!({
                            "slug": SLUG,
                            "content": article,
                            "sha": "file-sha"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(
            response_json(response).await,
            (
                400,
                json!({
                    "error": "Article contains more than 50 unregistered HTTP(S) CardLink hrefs"
                })
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn does_not_read_ogp_json_without_a_configured_path() {
        let fixture = fixture().await;
        let fetcher = TestFetcher::available();
        let article = "<CardLink href=\"https://unconfigured.example/page\" />";
        mock_open_pull_article_read(&fixture, article, "file-sha").await;
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/contents/{OGP_JSON_PATH}"
            )))
            .respond_with(ResponseTemplate::new(404))
            .expect(0)
            .mount(&fixture.github)
            .await;
        mock_no_github_writes(&fixture).await;

        let actual = fixture
            .service
            .publish_article(
                &destination(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article.to_owned(),
                    sha: Some("file-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (
                Ok("https://github.example/writer/notes/pull/12".to_owned()),
                vec![]
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn does_not_read_ogp_json_when_the_article_commit_conflicts() {
        let fixture = fixture().await;
        let fetcher = TestFetcher::available();
        let article = "<CardLink href=\"https://conflict.example/page\" />";
        mock_open_pull(&fixture).await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(article),
            Some("current-sha"),
        )
        .await;
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/contents/{OGP_JSON_PATH}"
            )))
            .respond_with(ResponseTemplate::new(404))
            .expect(0)
            .mount(&fixture.github)
            .await;
        mock_no_github_writes(&fixture).await;

        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article.to_owned(),
                    sha: Some("stale-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (Err(ExportError::RemoteConflict), vec![])
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[case::unchanged_head(BRANCH_HEAD_SHA, ExportError::GitHubRequest)]
    #[case::advanced_head("newer-head-sha", ExportError::RemoteConflict)]
    #[tokio::test]
    async fn classifies_graphql_errors_by_the_current_branch_head(
        #[case] head_after_error: &str,
        #[case] expected_error: ExportError,
    ) {
        let fixture = fixture().await;
        let article = "<CardLink href=\"https://new.example/page\" />";
        let fetcher = TestFetcher::available();
        let head_after_error = head_after_error.to_owned();
        mock_open_pull_list(&fixture).await;
        let head_reads = Arc::new(AtomicUsize::new(0));
        let head_reads_for_response = Arc::clone(&head_reads);
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/git/ref/heads/{ARTICLE_BRANCH}"
            )))
            .and(github_auth())
            .respond_with(move |_: &wiremock::Request| {
                let head = if head_reads_for_response.fetch_add(1, Ordering::SeqCst) == 0 {
                    BRANCH_HEAD_SHA
                } else {
                    head_after_error.as_str()
                };
                ResponseTemplate::new(200).set_body_json(json!({ "object": { "sha": head } }))
            })
            .expect(2)
            .mount(&fixture.github)
            .await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(OLD_BODY),
            Some("file-sha"),
        )
        .await;
        mock_ogp_json_read(&fixture, None).await;
        mock_base_ogp_json_read(&fixture, None).await;
        Mock::given(method("POST"))
            .and(path("/graphql"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "errors": [{ "message": "Commit failed" }]
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;
        Mock::given(method("POST"))
            .and(path("/repos/writer/notes/pulls"))
            .respond_with(ResponseTemplate::new(500))
            .expect(0)
            .mount(&fixture.github)
            .await;

        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article.to_owned(),
                    sha: Some("file-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(actual, Err(expected_error));
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[case::malformed_json("{")]
    #[case::non_object_json("[]")]
    #[tokio::test]
    async fn rejects_invalid_existing_ogp_json_without_committing(#[case] existing: &str) {
        let fixture = fixture().await;
        let fetcher = TestFetcher::available();
        let article = "<CardLink href=\"https://card.example/page\" />";
        mock_token_exchange(&fixture).await;
        mock_pulls(&fixture, json!([])).await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/git/ref/heads/main"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "object": { "sha": BASE_HEAD_SHA }
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;
        mock_article_contents_read(&fixture, FILE_PATH, BASE_HEAD_SHA, None, None).await;
        mock_ogp_json_read_for_reference(&fixture, BASE_HEAD_SHA, Some(existing)).await;
        mock_no_github_writes(&fixture).await;

        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article.to_owned(),
                    sha: None,
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (Err(ExportError::InvalidResponse), vec![])
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn rejects_invalid_base_ogp_json_without_committing() {
        let fixture = fixture().await;
        let article = "<CardLink href=\"https://card.example/page\" />";
        mock_open_pull(&fixture).await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(article),
            Some("file-sha"),
        )
        .await;
        mock_ogp_json_read(&fixture, Some("{}")).await;
        mock_base_ogp_json_read(&fixture, Some("[]")).await;
        mock_no_github_writes(&fixture).await;

        let fetcher = TestFetcher::available();
        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article.to_owned(),
                    sha: Some("file-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (Err(ExportError::InvalidResponse), vec![])
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn resets_an_existing_branch_when_no_pull_request_is_open() {
        let fixture = fixture().await;
        mock_token_exchange(&fixture).await;
        mock_pulls(&fixture, json!([])).await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/git/ref/heads/main"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "object": { "sha": "base-sha" }
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/git/ref/heads/blog-writer/{ARTICLE_ID}"
            )))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "object": { "sha": "old-branch-sha" }
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;
        Mock::given(method("PATCH"))
            .and(path(format!(
                "/repos/writer/notes/git/refs/heads/blog-writer/{ARTICLE_ID}"
            )))
            .and(body_json(json!({ "sha": "base-sha", "force": true })))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200))
            .expect(1)
            .mount(&fixture.github)
            .await;
        mock_article_contents_read(&fixture, FILE_PATH, BASE_HEAD_SHA, None, None).await;
        mock_exact_graphql_commit(
            &fixture,
            BASE_HEAD_SHA,
            &[(FILE_PATH, BODY)],
            &[],
            &format!("Publish {FILE_PATH}"),
        )
        .await;
        Mock::given(method("POST"))
            .and(path("/repos/writer/notes/pulls"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(201).set_body_json(json!({
                "number": 13,
                "html_url": "https://github.example/writer/notes/pull/13",
                "state": "open"
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;

        let actual = fixture
            .service
            .publish_article(
                &destination(),
                ARTICLE_ID,
                &publish_request(None),
                TestFetcher::unavailable(),
            )
            .await;

        assert_eq!(
            actual,
            Ok("https://github.example/writer/notes/pull/13".to_owned())
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn keeps_existing_base_ogp_without_refetching_when_no_pull_is_open() {
        let fixture = fixture().await;
        let href = "https://cached.example/page";
        let article = format!("<CardLink href=\"{href}\" />");
        let existing = json!({
            (href): {
                "title": "Public title",
                "description": "Public description",
                "image": "https://example.test/public.png",
                "provider": "Fictional publisher"
            }
        });
        mock_token_exchange(&fixture).await;
        mock_pulls(&fixture, json!([])).await;
        mock_base_reference_and_missing_article_branch(&fixture).await;
        mock_article_contents_read(&fixture, FILE_PATH, BASE_HEAD_SHA, None, None).await;
        mock_ogp_json_read_for_reference(
            &fixture,
            BASE_HEAD_SHA,
            Some(&serde_json::to_string(&existing).unwrap()),
        )
        .await;
        Mock::given(method("POST"))
            .and(path("/repos/writer/notes/git/refs"))
            .and(body_json(json!({
                "ref": format!("refs/heads/{ARTICLE_BRANCH}"),
                "sha": "base-sha"
            })))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(201))
            .expect(1)
            .mount(&fixture.github)
            .await;
        mock_exact_graphql_commit(
            &fixture,
            BASE_HEAD_SHA,
            &[(FILE_PATH, &article)],
            &[],
            &format!("Publish {FILE_PATH}"),
        )
        .await;
        Mock::given(method("POST"))
            .and(path("/repos/writer/notes/pulls"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(201).set_body_json(json!({
                "number": 13,
                "html_url": "https://github.example/writer/notes/pull/13",
                "state": "open"
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;

        let fetcher = TestFetcher::available();
        let actual = fixture
            .service
            .publish_article(
                &destination_with_ogp_json(),
                ARTICLE_ID,
                &ArticleContent {
                    date: None,
                    slug: SLUG.to_owned(),
                    content: article,
                    sha: None,
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (
                Ok("https://github.example/writer/notes/pull/13".to_owned()),
                vec![]
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[case::changed_file(Some(OLD_BODY), Some("current-file-sha"))]
    #[case::deleted_file(None, None)]
    #[tokio::test]
    async fn returns_conflict_when_submitted_sha_does_not_match_the_base(
        #[case] current_content: Option<&str>,
        #[case] current_sha: Option<&str>,
    ) {
        let fixture = fixture().await;
        mock_token_exchange(&fixture).await;
        mock_pulls(&fixture, json!([])).await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/git/ref/heads/main"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "object": { "sha": BASE_HEAD_SHA }
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BASE_HEAD_SHA,
            current_content,
            current_sha,
        )
        .await;
        mock_no_github_writes(&fixture).await;

        let response = api_router(&fixture)
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/api/export/site-one/articles/{ARTICLE_ID}"))
                    .header("host", "localhost:3000")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        json!({
                            "slug": SLUG,
                            "content": BODY,
                            "sha": "stale-sha"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(
            response_json(response).await,
            (
                409,
                json!({
                    "error": "The remote file changed. Fetch its current version before publishing again."
                })
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn treats_missing_sha_for_a_newly_existing_file_as_a_conflict() {
        let fixture = fixture().await;
        mock_token_exchange(&fixture).await;
        mock_pulls(&fixture, json!([])).await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/git/ref/heads/main"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "object": { "sha": BASE_HEAD_SHA }
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BASE_HEAD_SHA,
            Some(OLD_BODY),
            Some("file-sha"),
        )
        .await;
        mock_no_github_writes(&fixture).await;

        let actual = fixture
            .service
            .publish_article(
                &destination(),
                ARTICLE_ID,
                &publish_request(None),
                TestFetcher::unavailable(),
            )
            .await;

        assert_eq!(actual, Err(ExportError::RemoteConflict));
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn preserves_validation_failure_when_sha_is_present() {
        let fixture = fixture().await;
        mock_token_exchange(&fixture).await;
        mock_pulls(&fixture, json!([])).await;
        mock_base_reference_and_missing_article_branch(&fixture).await;
        Mock::given(method("POST"))
            .and(path("/repos/writer/notes/git/refs"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(201))
            .expect(1)
            .mount(&fixture.github)
            .await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BASE_HEAD_SHA,
            Some(OLD_BODY),
            Some("file-sha"),
        )
        .await;
        mock_graphql_http_error(&fixture, 422).await;
        Mock::given(method("POST"))
            .and(path("/repos/writer/notes/pulls"))
            .respond_with(ResponseTemplate::new(500))
            .expect(0)
            .mount(&fixture.github)
            .await;

        let actual = fixture
            .service
            .publish_article(
                &destination(),
                ARTICLE_ID,
                &publish_request(Some("file-sha")),
                TestFetcher::unavailable(),
            )
            .await;

        assert_eq!(actual, Err(ExportError::HttpStatus(422)));
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn returns_none_when_the_file_does_not_exist() {
        let fixture = fixture().await;
        mock_token_exchange(&fixture).await;
        mock_pulls(&fixture, json!([])).await;
        mock_base_reference(&fixture).await;
        Mock::given(method("GET"))
            .and(path(format!("/repos/writer/notes/contents/{FILE_PATH}")))
            .and(query_param("ref", BASE_HEAD_SHA))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(404))
            .expect(1)
            .mount(&fixture.github)
            .await;

        let response = api_router(&fixture)
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(format!(
                        "/api/export/site-one/articles/{ARTICLE_ID}?slug={SLUG}"
                    ))
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(
            response_json(response).await,
            (
                200,
                json!({
                    "path": null,
                    "content": null,
                    "sha": null,
                    "updated_at": null,
                    "pull_request": null,
                    "published": null
                })
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    async fn image_api_router(fixture: &Fixture, image_storage: &MockServer) -> axum::Router {
        let publisher = ImagePublisher::new(&ExportImageConfig {
            endpoint: reqwest::Url::parse(&image_storage.uri()).unwrap(),
            bucket: "site-assets".to_owned(),
            access_key_id: "example-key".to_owned(),
            secret_access_key: "example-secret".to_owned(),
            public_url: "https://assets.example".to_owned(),
        })
        .unwrap();
        app::router(
            AppState {
                export: Some(fixture.service.clone()),
                image_publisher: Some(publisher),
                database: Some(initialize(Some("sqlite::memory:")).await.unwrap()),
                ..AppState::default()
            },
            HostOriginPolicy::new(
                vec!["localhost:3000".to_owned()],
                vec!["http://localhost:3000".to_owned()],
            ),
        )
    }

    /// Stores a GIF the way pasting into the editor does and returns the path written to the draft.
    async fn store_gif(router: axum::Router) -> String {
        const BOUNDARY: &str = "upload-boundary";
        const CRLF: &[u8] = b"\r\n";

        let mut gif = Cursor::new(Vec::new());
        RgbaImage::new(4, 2)
            .write_to(&mut gif, ImageFormat::Gif)
            .unwrap();
        let body = [
            format!("--{BOUNDARY}").as_bytes(),
            CRLF,
            br#"Content-Disposition: form-data; name="file"; filename="a""#,
            CRLF,
            CRLF,
            gif.get_ref(),
            CRLF,
            format!("--{BOUNDARY}--").as_bytes(),
            CRLF,
        ]
        .concat();
        let response = router
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/images")
                    .header("host", "localhost:3000")
                    .header(
                        "content-type",
                        format!("multipart/form-data; boundary={BOUNDARY}"),
                    )
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        response_json(response).await.1["src"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    #[tokio::test]
    async fn publishes_stored_images_and_commits_public_links() {
        let fixture = fixture().await;
        let image_storage = MockServer::start().await;
        Mock::given(method("PUT"))
            .respond_with(ResponseTemplate::new(200))
            .mount(&image_storage)
            .await;
        let router = image_api_router(&fixture, &image_storage).await;
        let draft_path = store_gif(router.clone()).await;
        let public_path = draft_path.replace("/api/images/", "https://assets.example/images/");
        let published_content = format!("![a]({public_path})");
        mock_open_pull(&fixture).await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(OLD_BODY),
            Some("file-sha"),
        )
        .await;
        mock_exact_graphql_commit(
            &fixture,
            BRANCH_HEAD_SHA,
            &[(FILE_PATH, &published_content)],
            &[],
            &format!("Publish {FILE_PATH}"),
        )
        .await;

        let response = router
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/api/export/site-one/articles/{ARTICLE_ID}"))
                    .header("host", "localhost:3000")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        json!({
                            "slug": SLUG,
                            "content": format!("![a]({draft_path})"),
                            "sha": "file-sha"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        let uploaded_paths: Vec<String> = image_storage
            .received_requests()
            .await
            .unwrap()
            .iter()
            .map(|request| request.url.path().to_owned())
            .collect();
        let object_name = draft_path
            .trim_start_matches("/api/images/")
            .split('?')
            .next()
            .unwrap();

        assert_eq!(
            (response_json(response).await, uploaded_paths),
            (
                (
                    200,
                    json!({ "url": "https://github.example/writer/notes/pull/12" }),
                ),
                vec![format!("/site-assets/images/{object_name}")],
            ),
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn returns_published_articles_with_their_draft_image_links() {
        let fixture = fixture().await;
        let image_storage = MockServer::start().await;
        let router = image_api_router(&fixture, &image_storage).await;
        let draft_path = store_gif(router.clone()).await;
        let public_path = draft_path.replace("/api/images/", "https://assets.example/images/");
        mock_open_pull(&fixture).await;
        mock_article_contents_read(
            &fixture,
            FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(&format!("![a]({public_path})")),
            Some("file-sha"),
        )
        .await;
        mock_article_file_commit(&fixture, FILE_PATH, BRANCH_HEAD_SHA).await;

        let response = router
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(format!(
                        "/api/export/site-one/articles/{ARTICLE_ID}?slug={SLUG}"
                    ))
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(
            response_json(response).await,
            (
                200,
                json!({
                    "path": FILE_PATH,
                    "content": format!("![a]({draft_path})"),
                    "sha": "file-sha",
                    "published": null,
                    "updated_at": ARTICLE_FILE_UPDATED_AT,
                    "pull_request": {
                        "number": 12,
                        "url": "https://github.example/writer/notes/pull/12",
                        "state": "open"
                    }
                }),
            ),
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[case::base_branch(json!([]), BASE_HEAD_SHA, "file-sha")]
    #[case::open_pull_request_branch(json!([{
        "number": 12,
        "html_url": "https://github.example/writer/notes/pull/12",
        "state": "open"
    }]), BRANCH_HEAD_SHA, "branch-file-sha")]
    #[tokio::test]
    async fn reads_existing_file_content_and_sha(
        #[case] pulls: serde_json::Value,
        #[case] reference: &str,
        #[case] expected_sha: &str,
    ) {
        let fixture = fixture().await;
        mock_token_exchange(&fixture).await;
        mock_pulls(&fixture, pulls).await;
        if reference == BASE_HEAD_SHA {
            mock_base_reference(&fixture).await;
        }
        Mock::given(method("GET"))
            .and(path(format!("/repos/writer/notes/contents/{FILE_PATH}")))
            .and(query_param("ref", reference))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "content": "Zm9v\n",
                "sha": expected_sha,
                "encoding": "base64"
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;
        mock_article_file_commit(&fixture, FILE_PATH, reference).await;

        let actual = fixture
            .service
            .get_article_file(&destination(), ARTICLE_ID, None, SLUG)
            .await;

        assert_eq!(
            actual,
            Ok(super::ArticleFileSnapshot {
                path: Some(FILE_PATH.to_owned()),
                file: Some(super::RemoteFile {
                    content: "foo".to_owned(),
                    sha: expected_sha.to_owned(),
                }),
                published: None,
                updated_at: Some(ARTICLE_FILE_UPDATED_AT.to_owned()),
                pull_request: (reference == BRANCH_HEAD_SHA).then(|| {
                    super::ArticleFilePullRequest::open(
                        12,
                        "https://github.example/writer/notes/pull/12".to_owned(),
                    )
                }),
            })
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn reads_existing_file_from_the_resolved_date_path() {
        let destination = dated_destination();
        let fixture = fixture_with_destination(destination.clone()).await;
        mock_token_exchange(&fixture).await;
        mock_pulls(&fixture, json!([])).await;
        mock_base_reference(&fixture).await;
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/contents/{DATED_FILE_PATH}"
            )))
            .and(query_param("ref", BASE_HEAD_SHA))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "content": "Zm9v\n",
                "sha": "dated-file-sha",
                "encoding": "base64"
            })))
            .expect(1)
            .mount(&fixture.github)
            .await;
        mock_article_file_commit(&fixture, DATED_FILE_PATH, BASE_HEAD_SHA).await;

        let actual = fixture
            .service
            .get_article_file(&destination, ARTICLE_ID, Some(EXPORT_DATE), SLUG)
            .await;

        assert_eq!(
            actual,
            Ok(super::ArticleFileSnapshot {
                path: Some(DATED_FILE_PATH.to_owned()),
                file: Some(super::RemoteFile {
                    content: "foo".to_owned(),
                    sha: "dated-file-sha".to_owned(),
                }),
                published: None,
                updated_at: Some(ARTICLE_FILE_UPDATED_AT.to_owned()),
                pull_request: None,
            })
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn publishes_to_the_resolved_date_path_on_an_open_pull_request() {
        let destination = dated_destination();
        let fixture = fixture_with_destination(destination.clone()).await;
        mock_open_pull_with_files(
            &fixture,
            json!([{ "filename": OLD_DATED_FILE_PATH, "status": "added" }]),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            OLD_DATED_FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(OLD_BODY),
            Some("dated-file-sha"),
        )
        .await;
        mock_article_contents_read(&fixture, DATED_FILE_PATH, BRANCH_HEAD_SHA, None, None).await;
        mock_exact_graphql_commit(
            &fixture,
            BRANCH_HEAD_SHA,
            &[(DATED_FILE_PATH, BODY)],
            &[OLD_DATED_FILE_PATH],
            &format!("Publish {DATED_FILE_PATH}"),
        )
        .await;

        let actual = fixture
            .service
            .publish_article(
                &destination,
                ARTICLE_ID,
                &ArticleContent {
                    date: Some(EXPORT_DATE.to_owned()),
                    slug: SLUG.to_owned(),
                    content: BODY.to_owned(),
                    sha: Some("dated-file-sha".to_owned()),
                },
                TestFetcher::unavailable(),
            )
            .await;

        assert_eq!(
            actual,
            Ok("https://github.example/writer/notes/pull/12".to_owned())
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[tokio::test]
    async fn validates_the_resolved_date_path_before_ogp_update() {
        let destination = ExportDestination {
            ogp_json_path: Some(OGP_JSON_PATH.to_owned()),
            ..dated_destination()
        };
        let fixture = fixture_with_destination(destination.clone()).await;
        let article = "<CardLink href=\"https://card.example.test/page\" />";
        mock_open_pull_with_files(
            &fixture,
            json!([{ "filename": DATED_FILE_PATH, "status": "added" }]),
        )
        .await;
        mock_article_contents_read(
            &fixture,
            DATED_FILE_PATH,
            BRANCH_HEAD_SHA,
            Some(article),
            Some("dated-file-sha"),
        )
        .await;
        mock_ogp_json_read(&fixture, None).await;
        mock_base_ogp_json_read(&fixture, None).await;
        let expected_ogp = expected_ogp_content(json!({
            "https://card.example.test/page": {
                "title": "Card title",
                "description": "Card description",
                "image": "https://card.example.test/card.png"
            }
        }));
        mock_exact_graphql_commit(
            &fixture,
            BRANCH_HEAD_SHA,
            &[(OGP_JSON_PATH, &expected_ogp)],
            &[],
            &format!("Publish {DATED_FILE_PATH}"),
        )
        .await;

        let fetcher = TestFetcher::available();
        let actual = fixture
            .service
            .publish_article(
                &destination,
                ARTICLE_ID,
                &ArticleContent {
                    date: Some(EXPORT_DATE.to_owned()),
                    slug: SLUG.to_owned(),
                    content: article.to_owned(),
                    sha: Some("dated-file-sha".to_owned()),
                },
                fetcher.clone(),
            )
            .await;

        assert_eq!(
            (actual, fetcher.calls.lock().unwrap().clone()),
            (
                Ok("https://github.example/writer/notes/pull/12".to_owned()),
                vec!["https://card.example.test/page".to_owned()]
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[case::path_traversal("../secret")]
    #[case::leading_underscore("_secret")]
    #[case::leading_hyphen("-secret")]
    #[case::newline("bad\nslug")]
    #[case::dot_github(".github")]
    #[case::percent_encoded_slash("bad%2Fslug")]
    #[tokio::test]
    async fn rejects_invalid_slug_before_external_requests(#[case] slug: &str) {
        let fixture = fixture().await;
        let read_result = fixture
            .service
            .get_article_file(&destination(), ARTICLE_ID, None, slug)
            .await
            .map(|_| ());
        let request = ArticleContent {
            date: None,
            slug: slug.to_owned(),
            content: BODY.to_owned(),
            sha: None,
        };
        let publish_result = fixture
            .service
            .publish_article(
                &destination(),
                ARTICLE_ID,
                &request,
                TestFetcher::unavailable(),
            )
            .await
            .map(|_| ());
        let actual = (
            read_result,
            publish_result,
            fixture
                .octo_sts
                .received_requests()
                .await
                .unwrap_or_default()
                .len(),
            fixture
                .github
                .received_requests()
                .await
                .unwrap_or_default()
                .len(),
        );

        assert_eq!(
            actual,
            (
                Err(ExportError::InvalidInput),
                Err(ExportError::InvalidInput),
                0,
                0
            )
        );
    }

    #[tokio::test]
    async fn lists_the_newest_pull_request_of_each_article() {
        let fixture = fixture().await;
        mock_token_exchange(&fixture).await;
        let pull = |number: u32, state: &str, merged_at: Option<&str>, label: Option<&str>| {
            json!({
                "number": number,
                "html_url": format!("https://github.example/writer/notes/pull/{number}"),
                "state": state,
                "merged_at": merged_at,
                "head": { "label": label }
            })
        };
        let merged_at = Some("2026-01-15T00:00:00Z");
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls"))
            .and(query_param("state", "all"))
            .and(query_param("sort", "created"))
            .and(query_param("direction", "desc"))
            .and(query_param("per_page", "100"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([
                pull(14, "open", None, Some("writer:blog-writer/article-a")),
                pull(
                    11,
                    "closed",
                    merged_at,
                    Some("writer:blog-writer/article-a")
                ),
                pull(9, "closed", merged_at, Some("Writer:blog-writer/article-b")),
                pull(8, "closed", None, Some("writer:blog-writer/article-c")),
                pull(7, "open", None, Some("writer:unrelated-branch")),
                pull(6, "open", None, Some("visitor:blog-writer/article-d")),
                pull(5, "open", None, None),
            ])))
            .expect(1)
            .mount(&fixture.github)
            .await;

        let response = api_router(&fixture)
            .oneshot(
                Request::builder()
                    .uri("/api/export/site-one/pulls")
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(
            response_json(response).await,
            (
                200,
                json!({
                    "pulls": [
                        {
                            "article_id": "article-a",
                            "number": 14,
                            "state": "open",
                            "url": "https://github.example/writer/notes/pull/14",
                            "published": true
                        },
                        {
                            "article_id": "article-b",
                            "number": 9,
                            "state": "merged",
                            "url": "https://github.example/writer/notes/pull/9",
                            "published": true
                        },
                        {
                            "article_id": "article-c",
                            "number": 8,
                            "state": "closed",
                            "url": "https://github.example/writer/notes/pull/8",
                            "published": false
                        }
                    ]
                })
            )
        );
        fixture.github.verify().await;
    }

    #[tokio::test]
    async fn rejects_invalid_article_id_before_external_requests() {
        let fixture = fixture().await;
        let result = fixture
            .service
            .get_article_file(&destination(), "bad/id", None, SLUG)
            .await
            .map(|_| ());
        let actual = (
            result,
            fixture
                .octo_sts
                .received_requests()
                .await
                .unwrap_or_default()
                .len(),
            fixture
                .github
                .received_requests()
                .await
                .unwrap_or_default()
                .len(),
        );

        assert_eq!(actual, (Err(ExportError::InvalidInput), 0, 0));
    }

    #[rstest]
    #[case::images_in_github_order(
        json!([
            { "type": "file", "name": "first.AVIF", "download_url": "https://assets.example.test/first.AVIF" },
            { "type": "file", "name": "second.gif", "download_url": "https://assets.example.test/second.gif" },
            { "type": "file", "name": "third.jpg", "download_url": "https://assets.example.test/third.jpg" },
            { "type": "file", "name": "fourth.JPEG", "download_url": "https://assets.example.test/fourth.JPEG" },
            { "type": "file", "name": "fifth.png", "download_url": "https://assets.example.test/fifth.png" },
            { "type": "file", "name": "sixth.SvG", "download_url": "https://assets.example.test/sixth.SvG" },
            { "type": "file", "name": "seventh.webp", "download_url": "https://assets.example.test/seventh.webp" },
            { "type": "file", "name": "notes.txt", "download_url": "https://assets.example.test/notes.txt" },
            { "type": "dir", "name": "nested.svg", "download_url": null },
            { "type": "symlink", "name": "linked.png", "download_url": null },
            { "type": "submodule", "name": "module.webp", "download_url": null }
        ]),
        json!({
            "directory": "sample/images",
            "images": [
                { "name": "first.AVIF", "url": "https://assets.example.test/first.AVIF" },
                { "name": "second.gif", "url": "https://assets.example.test/second.gif" },
                { "name": "third.jpg", "url": "https://assets.example.test/third.jpg" },
                { "name": "fourth.JPEG", "url": "https://assets.example.test/fourth.JPEG" },
                { "name": "fifth.png", "url": "https://assets.example.test/fifth.png" },
                { "name": "sixth.SvG", "url": "https://assets.example.test/sixth.SvG" },
                { "name": "seventh.webp", "url": "https://assets.example.test/seventh.webp" }
            ]
        })
    )]
    #[case::empty_directory(
        json!([]),
        json!({"directory": "sample/images", "images": []})
    )]
    #[tokio::test]
    async fn frontmatter_image_list_returns_ordered_images_or_empty(
        #[case] github_body: Value,
        #[case] expected: Value,
    ) {
        let fixture = fixture_with_destination(image_destination()).await;
        mock_token_exchange(&fixture).await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/contents/sample/images"))
            .and(query_param("ref", "sample-branch"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(github_body))
            .expect(1)
            .mount(&fixture.github)
            .await;

        let response = api_router(&fixture)
            .oneshot(
                Request::builder()
                    .uri("/api/export/sample-destination/frontmatter-fields/image-key/images")
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response_json(response).await, (200, expected));
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[case::unknown_destination(
        "/api/export/missing-destination/frontmatter-fields/image-key/images"
    )]
    #[case::unknown_key("/api/export/sample-destination/frontmatter-fields/missing-key/images")]
    #[case::non_image_field("/api/export/sample-destination/frontmatter-fields/text-key/images")]
    #[tokio::test]
    async fn frontmatter_image_list_returns_not_found_for_unknown_destinations_or_fields(
        #[case] uri: &str,
    ) {
        let fixture = fixture_with_destination(image_destination()).await;
        let response = api_router(&fixture)
            .oneshot(
                Request::builder()
                    .uri(uri)
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let actual = (
            response_json(response).await,
            fixture.github.received_requests().await.unwrap().len(),
            fixture.octo_sts.received_requests().await.unwrap().len(),
        );

        assert_eq!(actual, ((404, json!({"error": "Not Found"})), 0, 0));
    }

    #[rstest]
    #[case::directory_not_found(404, json!({"message": "Not Found"}))]
    #[case::github_failure(502, json!({"message": "Bad Gateway"}))]
    #[case::non_array_response(200, json!({"type": "file", "name": "sample.svg"}))]
    #[case::image_without_download_url(
        200,
        json!([{ "type": "file", "name": "sample.svg", "download_url": null }])
    )]
    #[tokio::test]
    async fn frontmatter_image_list_returns_500_when_github_listing_fails(
        #[case] status: u16,
        #[case] body: Value,
    ) {
        let fixture = fixture_with_destination(image_destination()).await;
        mock_token_exchange(&fixture).await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/contents/sample/images"))
            .and(query_param("ref", "sample-branch"))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(status).set_body_json(body))
            .expect(1)
            .mount(&fixture.github)
            .await;

        let response = api_router(&fixture)
            .oneshot(
                Request::builder()
                    .uri("/api/export/sample-destination/frontmatter-fields/image-key/images")
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(
            response_json(response).await,
            (500, json!({"error": "Internal server error"}))
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }
}
