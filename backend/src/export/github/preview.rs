use reqwest::{Method, Url};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::config::ExportDestination;

use super::{
    ExportError, ExportService, article_branch,
    article_location::{self, ArticleLocationRequest},
    successful_response, validate_article_target,
};

const DEPLOYMENT_STATUSES_PER_PAGE: usize = 100;

#[derive(Debug, PartialEq, Eq, Serialize, ToSchema)]
#[serde(tag = "status", rename_all = "snake_case")]
pub(crate) enum ArticlePreview {
    /// The preview deployment has not succeeded yet, or no deployment exists.
    Building,
    /// The newest status failed and includes its log URL when available.
    Failed {
        #[schema(required = true)]
        log_url: Option<String>,
    },
    /// A successful deployment status includes an environment URL.
    Ready { url: String },
}

#[derive(Debug, Deserialize)]
struct Deployment {
    id: u64,
}

#[derive(Debug, Deserialize)]
struct DeploymentStatus {
    state: String,
    environment_url: Option<String>,
    log_url: Option<String>,
}

struct ArticlePreviewTarget<'a> {
    url_template: &'a str,
    date: Option<&'a str>,
    slug: &'a str,
}

impl ExportService {
    pub(crate) async fn article_preview(
        &self,
        destination: &ExportDestination,
        article_id: &str,
        date: Option<&str>,
        slug: &str,
    ) -> Result<Option<ArticlePreview>, ExportError> {
        validate_article_target(destination, article_id, date, slug)?;
        let Some(article_url_template) = destination.article_url_template.as_deref() else {
            return Ok(None);
        };
        let (owner, repo) = destination
            .repository_parts()
            .ok_or(ExportError::InvalidConfiguration)?;
        let token = self.exchange_token(owner, repo).await?;
        let branch = article_branch(article_id);
        let pull = self.find_open_pull(owner, repo, &branch, &token).await?;
        let Some(pull) = pull.as_ref() else {
            return Ok(None);
        };
        let target_path = destination.file_path(date, slug);
        let location = article_location::resolve_article_location(
            self,
            destination,
            ArticleLocationRequest {
                owner,
                repo,
                branch: &branch,
                pull: Some(pull),
                target_path: &target_path,
                token: &token,
            },
        )
        .await?;
        if location.current_file.is_none() {
            return Ok(None);
        }
        let (article_date, article_slug) = destination
            .file_path_parameters(&location.current_path)
            .ok_or(ExportError::InvalidConfiguration)?;

        let preview = self
            .preview_state_for_commit(
                owner,
                repo,
                &location.head_oid,
                &token,
                ArticlePreviewTarget {
                    url_template: article_url_template,
                    date: article_date.as_deref(),
                    slug: &article_slug,
                },
            )
            .await?;

        Ok(Some(preview))
    }

    async fn preview_state_for_commit(
        &self,
        owner: &str,
        repo: &str,
        head_oid: &str,
        token: &str,
        article: ArticlePreviewTarget<'_>,
    ) -> Result<ArticlePreview, ExportError> {
        let Some(deployment) = self.newest_deployment(owner, repo, head_oid, token).await? else {
            return Ok(ArticlePreview::Building);
        };
        let statuses = self
            .deployment_statuses(owner, repo, deployment.id, token)
            .await?;

        // A later deployment can append an inactive status without an environment URL.
        if let Some(environment_url) = statuses
            .iter()
            .filter(|status| status.state == "success")
            .filter_map(|status| status.environment_url.as_deref())
            .find(|url| !url.trim().is_empty())
        {
            return Ok(ArticlePreview::Ready {
                url: article_preview_url(
                    article.url_template,
                    environment_url,
                    article.date,
                    article.slug,
                )?,
            });
        }

        let preview = match statuses.first() {
            Some(status) if matches!(status.state.as_str(), "failure" | "error") => {
                ArticlePreview::Failed {
                    log_url: status
                        .log_url
                        .as_deref()
                        .filter(|url| !url.trim().is_empty())
                        .map(str::to_owned),
                }
            }
            _ => ArticlePreview::Building,
        };

        Ok(preview)
    }

    async fn newest_deployment(
        &self,
        owner: &str,
        repo: &str,
        sha: &str,
        token: &str,
    ) -> Result<Option<Deployment>, ExportError> {
        let mut url = self.github_url(owner, repo, &["deployments"])?;
        url.query_pairs_mut()
            .append_pair("sha", sha)
            .append_pair("per_page", "1");
        let response = self
            .send_github(self.github_request(Method::GET, url, token))
            .await?;
        let response = successful_response(response).await?;
        let mut deployments = response
            .json::<Vec<Deployment>>()
            .await
            .map_err(|_| ExportError::InvalidResponse)?;

        Ok(deployments.drain(..).next())
    }

    async fn deployment_statuses(
        &self,
        owner: &str,
        repo: &str,
        deployment_id: u64,
        token: &str,
    ) -> Result<Vec<DeploymentStatus>, ExportError> {
        let deployment_id = deployment_id.to_string();
        let mut page = 1;
        let mut statuses = Vec::new();
        loop {
            let mut url =
                self.github_url(owner, repo, &["deployments", &deployment_id, "statuses"])?;
            url.query_pairs_mut()
                .append_pair("per_page", &DEPLOYMENT_STATUSES_PER_PAGE.to_string())
                .append_pair("page", &page.to_string());
            let response = self
                .send_github(self.github_request(Method::GET, url, token))
                .await?;
            let response = successful_response(response).await?;
            let mut current_page = response
                .json::<Vec<DeploymentStatus>>()
                .await
                .map_err(|_| ExportError::InvalidResponse)?;
            let has_next_page = current_page.len() == DEPLOYMENT_STATUSES_PER_PAGE;
            statuses.append(&mut current_page);
            if !has_next_page {
                return Ok(statuses);
            }
            page += 1;
        }
    }
}

fn article_preview_url(
    article_url_template: &str,
    environment_url: &str,
    date: Option<&str>,
    slug: &str,
) -> Result<String, ExportError> {
    let article_url = article_url_template
        .replace("{date}", date.unwrap_or_default())
        .replace("{slug}", slug);
    let article_url = Url::parse(&article_url).map_err(|_| ExportError::InvalidConfiguration)?;
    let mut environment_url =
        Url::parse(environment_url).map_err(|_| ExportError::InvalidResponse)?;
    if !matches!(environment_url.scheme(), "http" | "https") || environment_url.host_str().is_none()
    {
        return Err(ExportError::InvalidResponse);
    }
    environment_url.set_path(article_url.path());
    environment_url.set_query(None);
    environment_url.set_fragment(None);

    Ok(environment_url.to_string())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use axum::{body::to_bytes, http::Request};
    use base64::{Engine, engine::general_purpose::STANDARD};
    use rstest::{fixture, rstest};
    use serde_json::{Value, json};
    use tempfile::NamedTempFile;
    use tower::ServiceExt;
    use wiremock::{
        Mock, MockServer, ResponseTemplate,
        matchers::{header, method, path, query_param},
    };

    use crate::{
        app::{self, AppState},
        config::{ExportConfig, ExportDestination, ExportFormat},
        host_origin::HostOriginPolicy,
    };

    use super::ExportService;

    const ARTICLE_ID: &str = "01f00000-0000-7000-8000-000000000001";
    const ARTICLE_BRANCH: &str = "blog-writer/01f00000-0000-7000-8000-000000000001";
    const BRANCH_HEAD_SHA: &str = "branch-head-sha";
    const REQUESTED_DATE: &str = "2031-04-07";
    const REQUESTED_SLUG: &str = "requested-entry";
    const ARTICLE_FILE_PATH: &str = "posts/2031-04-08/actual-entry.mdx";
    const ARTICLE_FILE_PATH_WITHOUT_DATE: &str = "posts/actual-entry.mdx";

    struct Fixture {
        github: MockServer,
        octo_sts: MockServer,
        service: ExportService,
        _token_file: NamedTempFile,
    }

    impl Fixture {
        async fn new(destination: ExportDestination) -> Self {
            let github = MockServer::start().await;
            let octo_sts = MockServer::start().await;
            let token_file = NamedTempFile::new().unwrap();
            fs::write(token_file.path(), "service-account-token\n").unwrap();
            let service = ExportService::with_github_api_url(
                ExportConfig {
                    destinations: vec![destination],
                    octo_sts_url: octo_sts.uri(),
                    octo_sts_identity: "writer-export".to_owned(),
                    octo_sts_sa_token_path: token_file.path().to_owned(),
                    images: None,
                },
                github.uri(),
            )
            .unwrap();

            Self {
                github,
                octo_sts,
                service,
                _token_file: token_file,
            }
        }

        fn api_router(&self) -> axum::Router {
            app::router(
                AppState {
                    export: Some(self.service.clone()),
                    ..AppState::default()
                },
                HostOriginPolicy::new(
                    vec!["localhost:3000".to_owned()],
                    vec!["http://localhost:3000".to_owned()],
                ),
            )
        }

        async fn get_preview(&self) -> (u16, Value) {
            self.get_api(&format!(
                "/api/export/site-one/articles/{ARTICLE_ID}/preview?slug={REQUESTED_SLUG}&date={REQUESTED_DATE}"
            ))
            .await
        }

        async fn get_api(&self, uri: &str) -> (u16, Value) {
            let response = self
                .api_router()
                .oneshot(
                    Request::builder()
                        .uri(uri)
                        .header("host", "localhost:3000")
                        .body(axum::body::Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            let status = response.status().as_u16();
            let body =
                serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                    .unwrap();

            (status, body)
        }

        async fn mock_open_pull(&self) {
            self.mock_token_exchange().await;
            Mock::given(method("GET"))
                .and(path("/repos/writer/notes/pulls"))
                .and(query_param("state", "open"))
                .and(query_param("head", format!("writer:{ARTICLE_BRANCH}")))
                .and(github_auth())
                .respond_with(ResponseTemplate::new(200).set_body_json(json!([{
                    "number": 12,
                    "html_url": "https://github.example/writer/notes/pull/12",
                    "state": "open"
                }])))
                .expect(1)
                .mount(&self.github)
                .await;
            Mock::given(method("GET"))
                .and(path("/repos/writer/notes/pulls"))
                .and(query_param("state", "closed"))
                .and(query_param("head", format!("writer:{ARTICLE_BRANCH}")))
                .and(query_param("base", "main"))
                .and(query_param("sort", "created"))
                .and(query_param("direction", "desc"))
                .and(query_param("per_page", "100"))
                .and(github_auth())
                .respond_with(ResponseTemplate::new(200).set_body_json(json!([])))
                .expect(1)
                .mount(&self.github)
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
                .mount(&self.github)
                .await;
        }

        async fn mock_open_pull_and_article_file(&self) {
            self.mock_open_pull_and_article_file_at(ARTICLE_FILE_PATH)
                .await;
        }

        async fn mock_open_pull_and_article_file_at(&self, article_file_path: &str) {
            self.mock_open_pull().await;
            Mock::given(method("GET"))
                .and(path(format!(
                    "/repos/writer/notes/compare/main...{BRANCH_HEAD_SHA}"
                )))
                .and(github_auth())
                .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                    "files": [{ "filename": article_file_path, "status": "added" }]
                })))
                .expect(1)
                .mount(&self.github)
                .await;
            Mock::given(method("GET"))
                .and(path(format!(
                    "/repos/writer/notes/contents/{article_file_path}"
                )))
                .and(query_param("ref", BRANCH_HEAD_SHA))
                .and(github_auth())
                .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                    "content": STANDARD.encode("article"),
                    "sha": "article-file-sha",
                    "encoding": "base64"
                })))
                .expect(1)
                .mount(&self.github)
                .await;
        }

        async fn mock_token_exchange(&self) {
            Mock::given(method("GET"))
                .and(path("/sts/exchange"))
                .and(query_param("scope", "writer/notes"))
                .and(query_param("identity", "writer-export"))
                .and(header("authorization", "Bearer service-account-token"))
                .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                    "token": "github-installation-token"
                })))
                .expect(1)
                .mount(&self.octo_sts)
                .await;
        }

        async fn mock_deployment_statuses(&self, statuses: Value) {
            self.mock_deployment_status_pages(vec![statuses]).await;
        }

        async fn mock_deployment_status_pages(&self, pages: Vec<Value>) {
            Mock::given(method("GET"))
                .and(path("/repos/writer/notes/deployments"))
                .and(query_param("sha", BRANCH_HEAD_SHA))
                .and(query_param("per_page", "1"))
                .and(github_auth())
                .respond_with(ResponseTemplate::new(200).set_body_json(json!([{ "id": 12 }])))
                .expect(1)
                .mount(&self.github)
                .await;
            for (index, statuses) in pages.into_iter().enumerate() {
                let page = (index + 1).to_string();
                Mock::given(method("GET"))
                    .and(path("/repos/writer/notes/deployments/12/statuses"))
                    .and(query_param("per_page", "100"))
                    .and(query_param("page", page))
                    .and(github_auth())
                    .respond_with(ResponseTemplate::new(200).set_body_json(statuses))
                    .expect(1)
                    .mount(&self.github)
                    .await;
            }
        }

        async fn mock_no_deployment(&self) {
            Mock::given(method("GET"))
                .and(path("/repos/writer/notes/deployments"))
                .and(query_param("sha", BRANCH_HEAD_SHA))
                .and(query_param("per_page", "1"))
                .and(github_auth())
                .respond_with(ResponseTemplate::new(200).set_body_json(json!([])))
                .expect(1)
                .mount(&self.github)
                .await;
        }
    }

    fn github_auth() -> wiremock::matchers::HeaderExactMatcher {
        header("authorization", "Bearer github-installation-token")
    }

    #[fixture]
    async fn preview_fixture() -> Fixture {
        Fixture::new(destination()).await
    }

    #[fixture]
    async fn preview_fixture_without_url_template() -> Fixture {
        Fixture::new(ExportDestination {
            article_url_template: None,
            ..destination()
        })
        .await
    }

    #[fixture]
    async fn preview_fixture_without_date() -> Fixture {
        Fixture::new(ExportDestination {
            path_template: "posts/{slug}.mdx".to_owned(),
            article_url_template: Some("https://writer.example/posts/{slug}".to_owned()),
            ..destination()
        })
        .await
    }

    #[rstest]
    #[case::ready_from_historical_success(
        json!([
            { "state": "inactive", "environment_url": "", "log_url": "https://logs.example/build" },
            { "state": "success", "environment_url": "https://branch-preview.example/", "log_url": "https://logs.example/build" }
        ]),
        json!({ "preview": { "status": "ready", "url": "https://branch-preview.example/posts/2031-04-08/actual-entry" } })
    )]
    #[case::ready_from_historical_success_with_latest_failure(
        json!([
            { "state": "failure", "environment_url": "", "log_url": "https://logs.example/build" },
            { "state": "success", "environment_url": "https://branch-preview.example/", "log_url": "https://logs.example/build" }
        ]),
        json!({ "preview": { "status": "ready", "url": "https://branch-preview.example/posts/2031-04-08/actual-entry" } })
    )]
    #[case::failed_with_log(
        json!([{ "state": "failure", "environment_url": "", "log_url": "https://logs.example/build" }]),
        json!({ "preview": { "status": "failed", "log_url": "https://logs.example/build" } })
    )]
    #[case::failed_without_log(
        json!([{ "state": "error", "environment_url": "", "log_url": "" }]),
        json!({ "preview": { "status": "failed", "log_url": null } })
    )]
    #[case::building(
        json!([{ "state": "in_progress", "environment_url": "", "log_url": "https://logs.example/build" }]),
        json!({ "preview": { "status": "building" } })
    )]
    #[case::success_without_environment_url(
        json!([{ "state": "success", "environment_url": "", "log_url": "https://logs.example/build" }]),
        json!({ "preview": { "status": "building" } })
    )]
    #[case::no_status_yet(json!([]), json!({ "preview": { "status": "building" } }))]
    #[tokio::test]
    async fn returns_the_preview_state_for_the_article_pull_head(
        #[future] preview_fixture: Fixture,
        #[case] statuses: Value,
        #[case] expected_preview: Value,
    ) {
        let fixture = preview_fixture.await;
        fixture.mock_open_pull_and_article_file().await;
        fixture.mock_deployment_statuses(statuses).await;

        let actual = fixture.get_preview().await;

        assert_eq!(actual, (200, expected_preview));
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[tokio::test]
    async fn returns_ready_when_success_is_on_a_later_status_page(
        #[future] preview_fixture: Fixture,
    ) {
        let fixture = preview_fixture.await;
        fixture.mock_open_pull_and_article_file().await;
        let first_page = Value::Array(
            (0..100)
                .map(|_| json!({ "state": "in_progress", "environment_url": "" }))
                .collect(),
        );
        fixture
            .mock_deployment_status_pages(vec![
                first_page,
                json!([{
                    "state": "success",
                    "environment_url": "https://branch-preview.example/"
                }]),
            ])
            .await;

        let actual = fixture.get_preview().await;

        assert_eq!(
            actual,
            (
                200,
                json!({
                    "preview": {
                        "status": "ready",
                        "url": "https://branch-preview.example/posts/2031-04-08/actual-entry"
                    }
                })
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[tokio::test]
    async fn returns_preview_url_for_an_undated_article_path(
        #[future] preview_fixture_without_date: Fixture,
    ) {
        let fixture = preview_fixture_without_date.await;
        fixture
            .mock_open_pull_and_article_file_at(ARTICLE_FILE_PATH_WITHOUT_DATE)
            .await;
        fixture
            .mock_deployment_statuses(json!([{
                "state": "success",
                "environment_url": "https://branch-preview.example/"
            }]))
            .await;

        let actual = fixture
            .get_api(&format!(
                "/api/export/site-one/articles/{ARTICLE_ID}/preview?slug={REQUESTED_SLUG}"
            ))
            .await;

        assert_eq!(
            actual,
            (
                200,
                json!({
                    "preview": {
                        "status": "ready",
                        "url": "https://branch-preview.example/posts/actual-entry"
                    }
                })
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[case::invalid_slug("slug=invalid%20slug&date=2031-04-07")]
    #[case::missing_required_date("slug=requested-entry")]
    #[tokio::test]
    async fn rejects_invalid_preview_targets_like_article_reads(
        #[future] preview_fixture: Fixture,
        #[case] query: &str,
    ) {
        let fixture = preview_fixture.await;
        let preview = fixture
            .get_api(&format!(
                "/api/export/site-one/articles/{ARTICLE_ID}/preview?{query}"
            ))
            .await;
        let article = fixture
            .get_api(&format!(
                "/api/export/site-one/articles/{ARTICLE_ID}?{query}"
            ))
            .await;

        assert_eq!(
            (preview, article),
            (
                (400, json!({ "error": "Invalid article ID, slug, or date" })),
                (400, json!({ "error": "Invalid article ID, slug, or date" }))
            )
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[tokio::test]
    async fn returns_null_when_the_article_pull_request_is_not_open(
        #[future] preview_fixture: Fixture,
    ) {
        let fixture = preview_fixture.await;
        fixture.mock_token_exchange().await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls"))
            .and(query_param("state", "open"))
            .and(query_param("head", format!("writer:{ARTICLE_BRANCH}")))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([])))
            .expect(1)
            .mount(&fixture.github)
            .await;

        let actual = fixture.get_preview().await;

        assert_eq!(actual, (200, json!({ "preview": null })));
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[tokio::test]
    async fn returns_null_when_the_article_file_is_missing(#[future] preview_fixture: Fixture) {
        let fixture = preview_fixture.await;
        fixture.mock_open_pull().await;
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/compare/main...{BRANCH_HEAD_SHA}"
            )))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "files": [] })))
            .expect(1)
            .mount(&fixture.github)
            .await;
        Mock::given(method("GET"))
            .and(path(format!(
                "/repos/writer/notes/contents/posts/{REQUESTED_DATE}/{REQUESTED_SLUG}.mdx"
            )))
            .and(query_param("ref", BRANCH_HEAD_SHA))
            .and(github_auth())
            .respond_with(ResponseTemplate::new(404))
            .expect(1)
            .mount(&fixture.github)
            .await;

        let actual = fixture.get_preview().await;

        assert_eq!(actual, (200, json!({ "preview": null })));
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[tokio::test]
    async fn returns_building_when_no_deployment_exists_for_the_article_commit(
        #[future] preview_fixture: Fixture,
    ) {
        let fixture = preview_fixture.await;
        fixture.mock_open_pull_and_article_file().await;
        fixture.mock_no_deployment().await;

        let actual = fixture.get_preview().await;

        assert_eq!(
            actual,
            (200, json!({ "preview": { "status": "building" } }))
        );
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    #[rstest]
    #[tokio::test]
    async fn returns_null_without_github_requests_when_the_url_template_is_missing(
        #[future] preview_fixture_without_url_template: Fixture,
    ) {
        let fixture = preview_fixture_without_url_template.await;

        let actual = fixture.get_preview().await;

        assert_eq!(actual, (200, json!({ "preview": null })));
        fixture.github.verify().await;
        fixture.octo_sts.verify().await;
    }

    fn destination() -> ExportDestination {
        ExportDestination {
            id: "site-one".to_owned(),
            repository: "writer/notes".to_owned(),
            base_branch: "main".to_owned(),
            path_template: "posts/{date}/{slug}.mdx".to_owned(),
            article_url_template: Some("https://writer.example/posts/{date}/{slug}".to_owned()),
            format: ExportFormat::Mdx,
            frontmatter_template: String::new(),
            frontmatter_fields: Vec::new(),
            ogp_json_path: None,
            generated_paths: Vec::new(),
        }
    }
}
