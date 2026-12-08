mod headings;
mod reader;

#[cfg(test)]
mod tests;

use rmcp::{
    ServerHandler,
    handler::server::wrapper::{Json, Parameters},
    model::{Implementation, ServerCapabilities, ServerInfo},
    tool, tool_handler, tool_router,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{app::AppState, sync::SyncService};
use reader::{ArticleDetail, ArticleSummary, BodyContent, McpReadError};

#[derive(Clone)]
struct ArticleMcpServer {
    sync: SyncService,
}

#[derive(Debug, Deserialize, JsonSchema)]
struct ListArticlesParams {
    #[schemars(
        description = "Optional case-insensitive search term matched against article titles and bodies."
    )]
    query: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
struct ArticleIdParams {
    #[schemars(description = "Article ID.")]
    id: String,
}

#[derive(Debug, Serialize, JsonSchema)]
struct ListArticlesOutput {
    articles: Vec<ArticleSummary>,
}

#[tool_router]
impl ArticleMcpServer {
    #[tool(
        name = "list_articles",
        description = "Search article titles and bodies. Trashed articles are excluded.",
        annotations(read_only_hint = true)
    )]
    async fn list_articles(
        &self,
        Parameters(params): Parameters<ListArticlesParams>,
    ) -> Result<Json<ListArticlesOutput>, rmcp::ErrorData> {
        reader::list_articles(&self.sync, params.query.as_deref())
            .await
            .map(|articles| Json(ListArticlesOutput { articles }))
            .map_err(to_mcp_error)
    }

    #[tool(
        name = "get_article",
        description = "Read an article's title, premise, headings, memos, sources, and findings.",
        annotations(read_only_hint = true)
    )]
    async fn get_article(
        &self,
        Parameters(params): Parameters<ArticleIdParams>,
    ) -> Result<Json<ArticleDetail>, rmcp::ErrorData> {
        reader::get_article(&self.sync, &params.id)
            .await
            .map(Json)
            .map_err(to_mcp_error)
    }

    #[tool(
        name = "get_body",
        description = "Read an article's Markdown body and its SHA-256 revision.",
        annotations(read_only_hint = true)
    )]
    async fn get_body(
        &self,
        Parameters(params): Parameters<ArticleIdParams>,
    ) -> Result<Json<BodyContent>, rmcp::ErrorData> {
        reader::get_body(&self.sync, &params.id)
            .await
            .map(Json)
            .map_err(to_mcp_error)
    }
}

#[tool_handler]
impl ServerHandler for ArticleMcpServer {
    fn get_info(&self) -> ServerInfo {
        ServerInfo::new(ServerCapabilities::builder().enable_tools().build()).with_server_info(
            Implementation::new("blog-writer", env!("CARGO_PKG_VERSION")),
        )
    }
}

fn to_mcp_error(error: McpReadError) -> rmcp::ErrorData {
    match error {
        McpReadError::InvalidInput(message) => rmcp::ErrorData::invalid_params(message, None),
        McpReadError::NotFound => rmcp::ErrorData::resource_not_found("article not found", None),
        McpReadError::ArticleRead { article_id, source } => {
            tracing::error!(%article_id, error = %source, "MCP article read failed");
            rmcp::ErrorData::internal_error("failed to read article data", None)
        }
        error @ (McpReadError::Sync(_) | McpReadError::Decode(_) | McpReadError::Update(_)) => {
            tracing::error!(%error, "MCP article read failed without article id");
            rmcp::ErrorData::internal_error("failed to read article data", None)
        }
    }
}

pub(crate) fn router(sync: SyncService, allowed_hosts: Vec<String>) -> axum::Router<AppState> {
    use rmcp::transport::streamable_http_server::{
        session::never::NeverSessionManager,
        tower::{StreamableHttpServerConfig, StreamableHttpService},
    };

    let mut config = StreamableHttpServerConfig::default().with_legacy_session_mode(false);
    config.allowed_hosts = allowed_hosts;
    let service = StreamableHttpService::new(
        move || Ok(ArticleMcpServer { sync: sync.clone() }),
        NeverSessionManager::default().into(),
        config,
    );
    axum::Router::new().route_service("/mcp", service)
}
