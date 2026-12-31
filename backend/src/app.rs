use std::sync::Arc;

use axum::{
    Router, middleware,
    routing::{MethodRouter, any, get},
};
use sqlx::AnyPool;
use thiserror::Error;
use utoipa::{OpenApi, openapi::OpenApi as ApiDocument};
use utoipa_axum::router::OpenApiRouter;

use crate::{
    config::ExportConfig,
    error::{AppError, ErrorResponse},
    export::{self, ExportError, ExportService},
    frontend, health,
    host_origin::{HostOriginPolicy, enforce_host_origin},
    images::{self, ImagePublisher},
    local_file_sync::LocalFileSyncService,
    ogp,
    safe_fetch::{SafeFetchService, SafeFetcher},
    source_bodies,
    sync::SyncService,
};

#[derive(OpenApi)]
#[openapi(
    info(title = "blog-writer backend API", version = "0.1.0"),
    components(schemas(ErrorResponse))
)]
struct ApiDefinition;

#[derive(Clone)]
pub struct AppState {
    pub export: Option<ExportService>,
    pub(crate) image_publisher: Option<ImagePublisher>,
    pub database: Option<AnyPool>,
    pub sync: Option<SyncService>,
    pub file_sync: Option<LocalFileSyncService>,
    pub(crate) safe_fetch: Arc<dyn SafeFetchService>,
}

#[derive(Debug, Error)]
pub enum AppStateError {
    #[error(transparent)]
    Export(#[from] ExportError),
    #[error(transparent)]
    Sync(#[from] crate::sync::SyncError),
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            export: None,
            image_publisher: None,
            database: None,
            sync: None,
            file_sync: None,
            safe_fetch: Arc::new(SafeFetcher::new()),
        }
    }
}

impl AppState {
    pub(crate) fn new(
        export: Option<ExportConfig>,
        database: Option<AnyPool>,
        sync_directory: Option<std::path::PathBuf>,
    ) -> Result<Self, AppStateError> {
        let sync = database.clone().map(SyncService::new).transpose()?;
        if sync.is_none() && sync_directory.is_some() {
            tracing::warn!(
                "BLOG_SYNC_DIRECTORY is set but article file synchronization has no database"
            );
        }
        let file_sync = sync
            .as_ref()
            .zip(sync_directory)
            .map(|(sync, directory)| LocalFileSyncService::new(sync.clone(), directory));
        let image_publisher = export
            .as_ref()
            .and_then(|export| export.images.as_ref())
            .map(ImagePublisher::new)
            .transpose()?;
        Ok(Self {
            export: export.map(ExportService::new).transpose()?,
            image_publisher,
            database,
            sync,
            file_sync,
            safe_fetch: Arc::new(SafeFetcher::new()),
        })
    }
}

pub fn api() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDefinition::openapi()).nest("/api", api_routes())
}

pub fn openapi() -> ApiDocument {
    let (_, openapi) = api().split_for_parts();
    openapi
}

pub fn router(state: AppState, host_origin_policy: HostOriginPolicy) -> Router {
    router_with_frontend_fallback(state, get(frontend::serve), host_origin_policy, None)
}

pub fn router_with_mcp(
    state: AppState,
    host_origin_policy: HostOriginPolicy,
    allowed_hosts: Vec<String>,
) -> Router {
    router_with_frontend_fallback(
        state,
        get(frontend::serve),
        host_origin_policy,
        Some(allowed_hosts),
    )
}

fn router_with_frontend_fallback(
    state: AppState,
    frontend_fallback: MethodRouter,
    host_origin_policy: HostOriginPolicy,
    mcp_allowed_hosts: Option<Vec<String>>,
) -> Router {
    let (api_router, _) = api_routes().split_for_parts();
    let api_router = api_router
        .fallback(api_not_found)
        .method_not_allowed_fallback(api_method_not_allowed);

    let mut router = Router::new()
        .route("/api", any(api_not_found))
        .route("/api/", any(api_not_found))
        .nest("/api", api_router)
        .fallback_service(frontend_fallback);
    if let Some(mcp_allowed_hosts) = mcp_allowed_hosts {
        if let Some(sync) = &state.sync {
            router = router.merge(crate::mcp::router(
                state.clone(),
                sync.clone(),
                mcp_allowed_hosts,
            ));
        } else {
            tracing::warn!(
                "BACKEND_MCP_ENABLED is set but article synchronization has no database"
            );
        }
    }
    router
        .with_state(state)
        .layer(middleware::from_fn_with_state(
            host_origin_policy,
            enforce_host_origin,
        ))
}

fn api_routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .merge(health::router())
        .merge(images::router())
        .merge(export::router())
        .merge(ogp::router())
        .merge(source_bodies::router())
        .merge(crate::sync::router())
        .merge(crate::local_file_sync::router())
}

async fn api_not_found() -> AppError {
    AppError::NotFound
}

async fn api_method_not_allowed() -> AppError {
    AppError::MethodNotAllowed
}

#[cfg(test)]
mod tests {
    use axum::{
        body::{Body, to_bytes},
        http::{
            HeaderValue, Request, StatusCode,
            header::{ALLOW, CONTENT_TYPE},
        },
        routing::get,
    };
    use rstest::{fixture, rstest};
    use serde_json::{Value, json};
    use tower::ServiceExt;

    use super::{AppState, router, router_with_frontend_fallback};
    use crate::config::{ExportConfig, ExportDestination, ExportFormat};
    use crate::host_origin::HostOriginPolicy;

    #[fixture]
    fn policy() -> HostOriginPolicy {
        HostOriginPolicy::new(
            vec!["localhost:3000".to_owned()],
            vec![
                "http://localhost:3000".to_owned(),
                "HTTPS://WRITER.EXAMPLE".to_owned(),
            ],
        )
    }

    fn test_router(policy: HostOriginPolicy) -> axum::Router {
        router(AppState::default(), policy)
    }

    #[rstest]
    #[test_attr(tokio::test)]
    #[case::health("/api/health", "GET", "localhost:3000", 200, json!({"status": "ok"}))]
    #[case::api_root("/api", "GET", "localhost:3000", 404, json!({"error": "Not Found"}))]
    #[case::api_root_slash("/api/", "GET", "localhost:3000", 404, json!({"error": "Not Found"}))]
    #[case::unknown_api("/api/unknown", "GET", "localhost:3000", 404, json!({"error": "Not Found"}))]
    #[case::export_disabled(
        "/api/export/destinations",
        "GET",
        "localhost:3000",
        503,
        json!({"error": "Export publishing is not configured"})
    )]
    #[case::removed_llm_status(
        "/api/llm/status",
        "GET",
        "localhost:3000",
        404,
        json!({"error": "Not Found"})
    )]
    #[case::removed_write_from_key_points(
        "/api/write-from-key-points",
        "GET",
        "localhost:3000",
        404,
        json!({"error": "Not Found"})
    )]
    #[case::removed_proposal_outline(
        "/api/proposals/outline",
        "GET",
        "localhost:3000",
        404,
        json!({"error": "Not Found"})
    )]
    #[case::removed_research_key_points(
        "/api/research/key-points",
        "GET",
        "localhost:3000",
        404,
        json!({"error": "Not Found"})
    )]
    #[case::removed_research_claim_evidence(
        "/api/research/claim-evidence",
        "GET",
        "localhost:3000",
        404,
        json!({"error": "Not Found"})
    )]
    #[case::removed_research_jobs(
        "/api/research/jobs",
        "GET",
        "localhost:3000",
        404,
        json!({"error": "Not Found"})
    )]
    #[case::removed_proposal_body_request(
        "/api/proposals/body-request",
        "GET",
        "localhost:3000",
        404,
        json!({"error": "Not Found"})
    )]
    #[case::removed_proposal_premise(
        "/api/proposals/premise",
        "GET",
        "localhost:3000",
        404,
        json!({"error": "Not Found"})
    )]
    #[case::removed_proposal_transition(
        "/api/proposals/transition",
        "GET",
        "localhost:3000",
        404,
        json!({"error": "Not Found"})
    )]
    #[case::removed_save_if_unchanged(
        "/api/articles/article-test/source-bodies/source-test/save-if-unchanged",
        "POST",
        "localhost:3000",
        404,
        json!({"error": "Not Found"})
    )]
    #[case::removed_restore_source_body(
        "/api/articles/article-test/source-bodies/source-test/restore",
        "POST",
        "localhost:3000",
        404,
        json!({"error": "Not Found"})
    )]
    #[case::untrusted_host_on_api(
        "/api/health",
        "GET",
        "untrusted.example",
        403,
        json!({"error": "Forbidden"})
    )]
    #[case::untrusted_host_on_frontend(
        "/index.html",
        "GET",
        "untrusted.example",
        403,
        json!({"error": "Forbidden"})
    )]
    #[case::method_not_allowed(
        "/api/health",
        "POST",
        "localhost:3000",
        405,
        json!({"error": "Method Not Allowed"})
    )]
    async fn applies_host_policy_to_router_requests(
        policy: HostOriginPolicy,
        #[case] path: &'static str,
        #[case] method: &'static str,
        #[case] host: &'static str,
        #[case] status: u16,
        #[case] expected: Value,
    ) {
        let response = test_router(policy)
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .header("host", host)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let actual_status = response.status().as_u16();
        let actual_body: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();

        assert_eq!((actual_status, actual_body), (status, expected));
    }

    #[rstest]
    #[case::get(
        "GET",
        StatusCode::OK,
        None,
        Some(HeaderValue::from_static("text/plain; charset=utf-8")),
        "frontend shell"
    )]
    #[case::head(
        "HEAD",
        StatusCode::OK,
        None,
        Some(HeaderValue::from_static("text/plain; charset=utf-8")),
        ""
    )]
    #[case::unsupported_method(
        "POST",
        StatusCode::METHOD_NOT_ALLOWED,
        Some(HeaderValue::from_static("GET,HEAD")),
        None,
        ""
    )]
    #[test_attr(tokio::test)]
    async fn routes_frontend_fallback_methods(
        policy: HostOriginPolicy,
        #[case] method: &'static str,
        #[case] expected_status: StatusCode,
        #[case] expected_allow: Option<HeaderValue>,
        #[case] expected_content_type: Option<HeaderValue>,
        #[case] expected_body: &str,
    ) {
        let response = router_with_frontend_fallback(
            AppState::default(),
            get(|| async { "frontend shell" }),
            policy,
            None,
        )
        .oneshot(
            Request::builder()
                .method(method)
                .uri("/")
                .header("host", "localhost:3000")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
        let actual = (
            response.status(),
            response.headers().get(ALLOW).cloned(),
            response.headers().get(CONTENT_TYPE).cloned(),
            to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap()
                .to_vec(),
        );

        assert_eq!(
            actual,
            (
                expected_status,
                expected_allow,
                expected_content_type,
                expected_body.as_bytes().to_vec(),
            )
        );
    }

    fn state_with_export() -> AppState {
        state_with_export_path("posts/{slug}.mdx")
    }

    fn state_with_export_path(path_template: &str) -> AppState {
        state_with_export_path_and_url(path_template, None)
    }

    fn state_with_export_path_and_url(
        path_template: &str,
        article_url_template: Option<&str>,
    ) -> AppState {
        state_with_export_path_url_and_frontmatter_fields(
            path_template,
            article_url_template,
            Vec::new(),
        )
    }

    fn state_with_export_path_url_and_frontmatter_fields(
        path_template: &str,
        article_url_template: Option<&str>,
        frontmatter_fields: Vec<crate::config::FrontmatterField>,
    ) -> AppState {
        AppState::new(
            Some(ExportConfig {
                destinations: vec![ExportDestination {
                    id: "site-one".to_owned(),
                    repository: "writer/notes".to_owned(),
                    base_branch: "main".to_owned(),
                    path_template: path_template.to_owned(),
                    article_url_template: article_url_template.map(str::to_owned),
                    format: ExportFormat::Mdx,
                    frontmatter_template: "title: {{ title }}".to_owned(),
                    frontmatter_fields,
                    ogp_json_path: None,
                }],
                octo_sts_url: "https://sts.example".to_owned(),
                octo_sts_identity: "writer-export".to_owned(),
                octo_sts_sa_token_path: "/var/run/token".into(),
                images: None,
            }),
            None,
            None,
        )
        .unwrap()
    }

    #[rstest]
    #[case::invalid_slug("../escape", 400, "Invalid article ID, slug, or date")]
    #[case::leading_underscore_slug("_escape", 400, "Invalid article ID, slug, or date")]
    #[case::leading_hyphen_slug("-escape", 400, "Invalid article ID, slug, or date")]
    #[case::valid_slug("article", 503, "Image publishing is not configured")]
    #[test_attr(tokio::test)]
    async fn checks_the_publish_target_before_handling_images(
        policy: HostOriginPolicy,
        #[case] slug: &str,
        #[case] status: u16,
        #[case] error: &str,
    ) {
        let content = format!("![a](/api/images/{}.webp)", "a".repeat(64));
        let response = router(state_with_export(), policy)
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/export/site-one/articles/article-one")
                    .header("host", "localhost:3000")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        json!({ "slug": slug, "content": content, "sha": null }).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        let actual_status = response.status().as_u16();
        let actual_body: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();

        assert_eq!(
            (actual_status, actual_body),
            (status, json!({ "error": error }))
        );
    }

    #[rstest]
    #[case::missing_date(None)]
    #[case::invalid_date(Some("2031-4-7"))]
    #[tokio::test]
    async fn rejects_invalid_post_dates_before_handling_images(#[case] date: Option<&str>) {
        let content = format!("![a](/api/images/{}.webp)", "a".repeat(64));
        let response = router(state_with_export_path("posts/{date}-{slug}.mdx"), policy())
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/export/site-one/articles/article-one")
                    .header("host", "localhost:3000")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        json!({ "slug": "article", "date": date, "content": content, "sha": null })
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        let actual_status = response.status().as_u16();
        let actual_body: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();

        assert_eq!(
            (actual_status, actual_body),
            (400, json!({ "error": "Invalid article ID, slug, or date" }))
        );
    }

    #[rstest]
    #[case::missing_date("/api/export/site-one/articles/article-one?slug=article")]
    #[case::invalid_date("/api/export/site-one/articles/article-one?slug=article&date=2031-4-7")]
    #[tokio::test]
    async fn rejects_invalid_get_dates_before_external_requests(#[case] uri: &str) {
        let response = router(state_with_export_path("posts/{date}-{slug}.mdx"), policy())
            .oneshot(
                Request::builder()
                    .uri(uri)
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let actual_status = response.status().as_u16();
        let actual_body: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();

        assert_eq!(
            (actual_status, actual_body),
            (400, json!({ "error": "Invalid article ID, slug, or date" }))
        );
    }

    #[rstest]
    #[case::without_article_url_template(None, Value::Null)]
    #[case::with_article_url_template(
        Some("https://writer.example/posts/{slug}"),
        json!("https://writer.example/posts/{slug}")
    )]
    #[tokio::test]
    async fn lists_configured_export_destinations(
        #[case] article_url_template: Option<&str>,
        #[case] expected_article_url_template: Value,
    ) {
        let response = router(
            state_with_export_path_and_url("posts/{slug}.mdx", article_url_template),
            policy(),
        )
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/api/export/destinations")
                .header("host", "localhost:3000")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
        let actual_status = response.status().as_u16();
        let actual_body: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();

        assert_eq!(
            (actual_status, actual_body),
            (
                200,
                json!({
                    "destinations": [{
                        "id": "site-one",
                        "repository": "writer/notes",
                        "base_branch": "main",
                        "path_template": "posts/{slug}.mdx",
                        "article_url_template": expected_article_url_template,
                        "format": "mdx",
                        "frontmatter_template": "title: {{ title }}",
                        "frontmatter_fields": []
                    }]
                })
            )
        );
    }

    #[tokio::test]
    async fn lists_configured_frontmatter_fields_without_directories() {
        let response = router(
            state_with_export_path_url_and_frontmatter_fields(
                "posts/{slug}.mdx",
                None,
                vec![
                    crate::config::FrontmatterField {
                        key: "sample-field-one".to_owned(),
                        label: "Sample field one".to_owned(),
                        field_type: crate::config::FrontmatterFieldType::Text,
                        directory: None,
                    },
                    crate::config::FrontmatterField {
                        key: "sample-field-two".to_owned(),
                        label: "Sample field two".to_owned(),
                        field_type: crate::config::FrontmatterFieldType::List,
                        directory: None,
                    },
                    crate::config::FrontmatterField {
                        key: "sample-image".to_owned(),
                        label: "Sample image".to_owned(),
                        field_type: crate::config::FrontmatterFieldType::Image,
                        directory: Some("sample/media".to_owned()),
                    },
                ],
            ),
            policy(),
        )
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/api/export/destinations")
                .header("host", "localhost:3000")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
        let actual_status = response.status().as_u16();
        let actual_body: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();

        assert_eq!(
            (actual_status, actual_body),
            (
                200,
                json!({
                    "destinations": [{
                        "id": "site-one",
                        "repository": "writer/notes",
                        "base_branch": "main",
                        "path_template": "posts/{slug}.mdx",
                        "article_url_template": null,
                        "format": "mdx",
                        "frontmatter_template": "title: {{ title }}",
                        "frontmatter_fields": [
                            { "key": "sample-field-one", "label": "Sample field one", "type": "text" },
                            { "key": "sample-field-two", "label": "Sample field two", "type": "list" },
                            { "key": "sample-image", "label": "Sample image", "type": "image" }
                        ]
                    }]
                })
            )
        );
    }
}
