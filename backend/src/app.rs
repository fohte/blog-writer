use std::sync::Arc;

use axum::{
    Router,
    extract::FromRef,
    http::{HeaderValue, Method, header::CONTENT_TYPE},
    middleware,
    routing::{MethodRouter, any, get},
};
use sqlx::AnyPool;
use thiserror::Error;
use tokio::sync::watch;
use tower_http::cors::CorsLayer;
use utoipa::{OpenApi, openapi::OpenApi as ApiDocument};
use utoipa_axum::router::OpenApiRouter;

use crate::{
    config::ExportConfig,
    error::{AppError, ErrorResponse},
    export::{self, ExportError, ExportService},
    frontend, health,
    host_origin::{HostOriginPolicy, enforce_host_origin},
    images::{self, ImagePublisher},
    llm::{self, LlmEvent, LlmState},
    local_file_sync::LocalFileSyncService,
    ogp,
    safe_fetch::{SafeFetchService, SafeFetcher},
    source_bodies,
    sync::SyncService,
};

#[derive(OpenApi)]
#[openapi(
    info(title = "blog-writer backend API", version = "0.1.0"),
    components(schemas(ErrorResponse, LlmEvent))
)]
struct ApiDefinition;

#[derive(Clone)]
pub struct AppState {
    pub export: Option<ExportService>,
    pub(crate) image_publisher: Option<ImagePublisher>,
    pub(crate) llm: LlmState,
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
            llm: LlmState::default(),
            database: None,
            sync: None,
            file_sync: None,
            safe_fetch: Arc::new(SafeFetcher::new()),
        }
    }
}

impl AppState {
    #[cfg(test)]
    pub fn new(
        export: Option<ExportConfig>,
        llm_config: crate::config::LlmConfig,
        database: Option<AnyPool>,
    ) -> Result<Self, AppStateError> {
        let (_, shutdown) = watch::channel(false);
        Self::new_with_shutdown(export, llm_config, database, None, shutdown)
    }

    pub(crate) fn new_with_shutdown(
        export: Option<ExportConfig>,
        llm_config: crate::config::LlmConfig,
        database: Option<AnyPool>,
        sync_directory: Option<std::path::PathBuf>,
        shutdown: watch::Receiver<bool>,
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
            llm: LlmState::new_with_shutdown(llm_config, shutdown),
            database,
            sync,
            file_sync,
            safe_fetch: Arc::new(SafeFetcher::new()),
        })
    }
}

impl FromRef<AppState> for LlmState {
    fn from_ref(state: &AppState) -> Self {
        state.llm.clone()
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

pub fn llm_api_router(state: AppState, host_origin_policy: HostOriginPolicy) -> Router {
    let (llm_router, _) = llm::router().split_for_parts();
    let cors = CorsLayer::new()
        .allow_origin(
            host_origin_policy
                .allowed_origins()
                .iter()
                .filter_map(|origin| HeaderValue::from_str(origin).ok())
                .collect::<Vec<_>>(),
        )
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([CONTENT_TYPE])
        .allow_private_network(true);

    Router::new()
        .route("/api", any(api_not_found))
        .route("/api/", any(api_not_found))
        .nest(
            "/api",
            llm_router
                .fallback(api_not_found)
                .method_not_allowed_fallback(api_method_not_allowed),
        )
        .fallback(api_not_found)
        .layer(cors)
        .with_state(state)
        .layer(middleware::from_fn_with_state(
            host_origin_policy,
            enforce_host_origin,
        ))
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
        .merge(llm::router())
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
    use std::collections::BTreeMap;

    use axum::{
        body::{Body, to_bytes},
        http::{
            HeaderValue, Request, StatusCode,
            header::{ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW, CONTENT_TYPE},
        },
        routing::get,
    };
    use rstest::{fixture, rstest};
    use serde_json::{Value, json};
    use tower::ServiceExt;

    use super::{AppState, llm_api_router, openapi, router, router_with_frontend_fallback};
    use crate::host_origin::HostOriginPolicy;
    use crate::{
        config::{ExportConfig, ExportDestination, ExportFormat, LlmConfig, ProviderName},
        llm::LlmState,
    };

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

    fn test_llm_api_router(policy: HostOriginPolicy) -> axum::Router {
        llm_api_router(AppState::default(), policy)
    }

    #[tokio::test]
    async fn serves_llm_status_without_database() {
        let response = test_llm_api_router(policy())
            .oneshot(
                Request::builder()
                    .uri("/api/llm/status")
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let actual = (
            response.status(),
            serde_json::from_slice::<Value>(
                &to_bytes(response.into_body(), usize::MAX).await.unwrap(),
            )
            .unwrap(),
        );

        assert_eq!(
            actual,
            (
                StatusCode::OK,
                json!({"provider": "claude_code", "locked": false, "web_search": true})
            )
        );
    }

    #[rstest]
    #[case::health("/api/health")]
    #[case::export("/api/export/destinations")]
    #[case::sync("/api/sync/document-one")]
    #[case::frontend_root("/")]
    #[case::frontend_file("/index.html")]
    #[test_attr(tokio::test)]
    async fn does_not_serve_non_llm_routes(#[case] uri: &'static str) {
        let response = test_llm_api_router(policy())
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
            response.status(),
            serde_json::from_slice::<Value>(
                &to_bytes(response.into_body(), usize::MAX).await.unwrap(),
            )
            .unwrap(),
        );

        assert_eq!(
            actual,
            (StatusCode::NOT_FOUND, json!({"error": "Not Found"}))
        );
    }

    #[rstest]
    #[case::write_from_key_points("/api/write-from-key-points")]
    #[case::propose_outline("/api/proposals/outline")]
    #[case::research_key_points("/api/research/key-points")]
    #[case::research_claim_evidence("/api/research/claim-evidence")]
    #[case::research_job("/api/research/jobs")]
    #[case::proposal_body_request("/api/proposals/body-request")]
    #[case::proposal_premise("/api/proposals/premise")]
    #[case::proposal_transition("/api/proposals/transition")]
    #[test_attr(tokio::test)]
    async fn includes_llm_use_case_routes_in_api_only_mode(#[case] uri: &'static str) {
        let response = test_llm_api_router(policy())
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(uri)
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let actual = (
            response.status(),
            serde_json::from_slice::<Value>(
                &to_bytes(response.into_body(), usize::MAX).await.unwrap(),
            )
            .unwrap(),
        );

        assert_eq!(
            actual,
            (
                StatusCode::METHOD_NOT_ALLOWED,
                json!({"error": "Method Not Allowed"})
            )
        );
    }

    #[rstest]
    #[case::write_from_key_points("/api/write-from-key-points")]
    #[case::propose_outline("/api/proposals/outline")]
    #[case::research_key_points("/api/research/key-points")]
    #[case::research_claim_evidence("/api/research/claim-evidence")]
    #[case::research_job("/api/research/jobs")]
    #[case::proposal_body_request("/api/proposals/body-request")]
    #[case::proposal_premise("/api/proposals/premise")]
    #[case::proposal_transition("/api/proposals/transition")]
    #[test_attr(tokio::test)]
    async fn allows_cors_preflight_from_an_allowed_origin(#[case] uri: &'static str) {
        let response = test_llm_api_router(policy())
            .oneshot(
                Request::builder()
                    .method("OPTIONS")
                    .uri(uri)
                    .header("host", "localhost:3000")
                    .header("origin", "https://writer.example")
                    .header("access-control-request-method", "POST")
                    .header("access-control-request-headers", "content-type")
                    .header("access-control-request-private-network", "true")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let actual_headers = response.headers().iter().fold(
            BTreeMap::<String, Vec<String>>::new(),
            |mut headers, (name, value)| {
                headers
                    .entry(name.as_str().to_owned())
                    .or_default()
                    .push(value.to_str().unwrap().to_owned());
                headers
            },
        );
        let actual = (response.status(), actual_headers);

        assert_eq!(
            actual,
            (
                StatusCode::OK,
                BTreeMap::from([
                    ("allow".to_owned(), vec!["POST".to_owned()]),
                    (
                        "access-control-allow-headers".to_owned(),
                        vec!["content-type".to_owned()],
                    ),
                    (
                        "access-control-allow-methods".to_owned(),
                        vec!["GET,POST".to_owned()],
                    ),
                    (
                        "access-control-allow-origin".to_owned(),
                        vec!["https://writer.example".to_owned()],
                    ),
                    (
                        "access-control-allow-private-network".to_owned(),
                        vec!["true".to_owned()],
                    ),
                    (
                        "vary".to_owned(),
                        vec![
                            "origin, access-control-request-method, access-control-request-headers"
                                .to_owned(),
                        ],
                    ),
                    ("content-length".to_owned(), vec!["0".to_owned()]),
                ]),
            )
        );
    }

    #[test]
    fn openapi_contains_transition_proposal_route() {
        let actual = openapi()
            .paths
            .paths
            .contains_key("/api/proposals/transition");

        assert!(actual);
    }

    #[test]
    fn openapi_describes_the_premise_proposal_contract() {
        let api = serde_json::to_value(openapi()).expect("OpenAPI document serializes");
        let schemas = &api["components"]["schemas"];
        let actual = json!({
            "operation": {
                "id": api["paths"]["/api/proposals/premise"]["post"]["operationId"],
                "request": api["paths"]["/api/proposals/premise"]["post"]["requestBody"]["content"]["application/json"]["schema"]["$ref"],
                "response": api["paths"]["/api/proposals/premise"]["post"]["responses"]["200"]["content"]["text/event-stream"]["schema"]["$ref"]
            },
            "premise_required": schemas["PremiseProposalInput"]["required"],
            "premise_properties": schemas["PremiseProposalInput"]["properties"],
            "message_role": schemas["PremiseMessageRole"],
            "response_required": schemas["PremiseResponse"]["required"],
            "response_properties": schemas["PremiseResponse"]["properties"]
        });

        assert_eq!(
            actual,
            json!({
                "operation": {
                    "id": "propose_premise",
                    "request": "#/components/schemas/PremiseRequest",
                    "response": "#/components/schemas/PremiseEvent"
                },
                "premise_required": ["audience", "purpose", "thesis"],
                "premise_properties": {
                    "audience": {"type": "string"},
                    "purpose": {"type": "string"},
                    "thesis": {"type": "string"}
                },
                "message_role": {
                    "type": "string",
                    "enum": ["user", "assistant"]
                },
                "response_required": ["reply"],
                "response_properties": {
                    "audience": {"type": "string"},
                    "purpose": {"type": "string"},
                    "reply": {"type": "string"},
                    "thesis": {"type": "string"}
                }
            })
        );
    }

    #[rstest]
    #[case::untrusted_origin("localhost:3000", "https://untrusted.example")]
    #[case::untrusted_host("untrusted.example", "https://writer.example")]
    #[test_attr(tokio::test)]
    async fn rejects_cors_preflight_with_untrusted_host_or_origin(
        #[case] host: &'static str,
        #[case] origin: &'static str,
    ) {
        let response = test_llm_api_router(policy())
            .oneshot(
                Request::builder()
                    .method("OPTIONS")
                    .uri("/api/write-from-key-points")
                    .header("host", host)
                    .header("origin", origin)
                    .header("access-control-request-method", "POST")
                    .header("access-control-request-headers", "content-type")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let actual = (
            response.status(),
            response.headers().get(ACCESS_CONTROL_ALLOW_ORIGIN).cloned(),
        );

        assert_eq!(actual, (StatusCode::FORBIDDEN, None));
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
    #[case::llm_status(
        "/api/llm/status",
        "GET",
        "localhost:3000",
        200,
        json!({"provider": "claude_code", "locked": false, "web_search": true})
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

    #[tokio::test]
    async fn reports_when_the_provider_is_locked() {
        let state = AppState {
            export: None,
            llm: LlmState::new(LlmConfig {
                provider: ProviderName::ClaudeCode,
                locked: true,
                anthropic_api_key_set: false,
                openai_compatible: Default::default(),
            }),
            database: None,
            ..AppState::default()
        };
        let response = router(state, policy())
            .oneshot(
                Request::builder()
                    .uri("/api/llm/status")
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let actual: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();

        assert_eq!(
            actual,
            json!({"provider": "claude_code", "locked": true, "web_search": true})
        );
    }

    #[tokio::test]
    async fn reports_the_openai_compatible_provider() {
        let state = AppState {
            export: None,
            llm: LlmState::new(LlmConfig {
                provider: ProviderName::OpenAiCompatible,
                openai_compatible: crate::config::OpenAiCompatibleConfig {
                    base_url: Some("https://api.example".to_owned()),
                    model: Some("example-model".to_owned()),
                    ..Default::default()
                },
                ..LlmConfig::default()
            }),
            database: None,
            ..AppState::default()
        };
        let response = router(state, policy())
            .oneshot(
                Request::builder()
                    .uri("/api/llm/status")
                    .header("host", "localhost:3000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let actual: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();

        assert_eq!(
            actual,
            json!({"provider": "openai_compatible", "locked": false, "web_search": true})
        );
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
        AppState::new(
            Some(ExportConfig {
                destinations: vec![ExportDestination {
                    id: "site-one".to_owned(),
                    repository: "writer/notes".to_owned(),
                    base_branch: "main".to_owned(),
                    path_template: "posts/{slug}.mdx".to_owned(),
                    format: ExportFormat::Mdx,
                    frontmatter_template: "title: {{ title }}".to_owned(),
                    ogp_json_path: None,
                }],
                octo_sts_url: "https://sts.example".to_owned(),
                octo_sts_identity: "writer-export".to_owned(),
                octo_sts_sa_token_path: "/var/run/token".into(),
                images: None,
            }),
            LlmConfig::default(),
            None,
        )
        .unwrap()
    }

    #[rstest]
    #[case::invalid_slug("../escape", 400, "Invalid article ID or slug")]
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

    #[tokio::test]
    async fn lists_configured_export_destinations() {
        let response = router(state_with_export(), policy())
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
                        "format": "mdx",
                        "frontmatter_template": "title: {{ title }}"
                    }]
                })
            )
        );
    }
}
