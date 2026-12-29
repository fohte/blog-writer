mod headings;
mod reader;
mod source;
mod timestamp;
mod writer;

const ARTICLE_INDEX_ID: &str = "article-index";
const DEFAULT_ARTICLE_TITLE: &str = "Untitled article";

#[cfg(test)]
mod tests;

use std::{
    collections::HashMap,
    sync::{Arc, Weak},
};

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
use source::{AddSourceOutput, AddSourceParams};
use writer::{
    AddMemosOutput, AddMemosParams, CreateArticleOutput, CreateArticleParams, McpWriteError,
    ProposeEditsOutput, ProposeEditsParams, ProposeTitleOutput, ProposeTitleParams,
};

// Omit output schemas so connected clients can keep using evolving tool responses.
// The tool macro infers schemas only from a return type named `Json`.
type McpOutput<T> = Json<T>;

#[derive(Clone)]
struct ArticleMcpServer {
    sync: SyncService,
    safe_fetch: std::sync::Arc<dyn crate::safe_fetch::SafeFetchService>,
    database: Option<sqlx::AnyPool>,
    source_locks: Arc<tokio::sync::Mutex<HashMap<String, Weak<tokio::sync::Mutex<()>>>>>,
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
        name = "add_source",
        description = "Add a URL source and save only key points whose quotes appear in its fetched body. Reusing request_id returns the original result without restoring or overwriting data.",
        annotations(
            read_only_hint = false,
            idempotent_hint = true,
            destructive_hint = false,
            open_world_hint = true
        )
    )]
    async fn add_source(
        &self,
        Parameters(params): Parameters<AddSourceParams>,
    ) -> Result<McpOutput<AddSourceOutput>, rmcp::ErrorData> {
        let request_lock = {
            let mut locks = self.source_locks.lock().await;
            locks.retain(|_, lock| lock.strong_count() > 0);
            let lock = locks
                .get(&params.request_id)
                .and_then(Weak::upgrade)
                .unwrap_or_else(|| Arc::new(tokio::sync::Mutex::new(())));
            locks.insert(params.request_id.clone(), Arc::downgrade(&lock));
            lock
        };
        let _guard = request_lock.lock().await;
        source::add_source(
            &self.sync,
            self.safe_fetch.as_ref(),
            self.database.as_ref(),
            params,
        )
        .await
        .map(Json)
        .map_err(to_mcp_write_error)
    }

    #[tool(
        name = "create_article",
        description = "Create an article with a title. Reusing request_id returns the same article ID without overwriting it.",
        annotations(
            read_only_hint = false,
            idempotent_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn create_article(
        &self,
        Parameters(params): Parameters<CreateArticleParams>,
    ) -> Result<McpOutput<CreateArticleOutput>, rmcp::ErrorData> {
        writer::create_article(&self.sync, params)
            .await
            .map(Json)
            .map_err(to_mcp_write_error)
    }

    #[tool(
        name = "add_memos",
        description = "Append one or more memos to an article. A nonblank first line of at most 60 characters becomes the title; leading blank lines after it are skipped. If the first line is blank or longer than 60 characters, the full text becomes the Markdown body with an empty title. Reusing request_id returns the same memo IDs without restoring or overwriting memos.",
        annotations(
            read_only_hint = false,
            idempotent_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn add_memos(
        &self,
        Parameters(params): Parameters<AddMemosParams>,
    ) -> Result<McpOutput<AddMemosOutput>, rmcp::ErrorData> {
        writer::add_memos(&self.sync, params)
            .await
            .map(Json)
            .map_err(to_mcp_write_error)
    }

    #[tool(
        name = "propose_edits",
        description = "Propose changes to an article's body for review in the editor. The article body remains unchanged until each proposal is accepted. For an empty article body, submit one edit with an empty original to propose its opening text.",
        annotations(
            read_only_hint = false,
            idempotent_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn propose_edits(
        &self,
        Parameters(params): Parameters<ProposeEditsParams>,
    ) -> Result<McpOutput<ProposeEditsOutput>, rmcp::ErrorData> {
        writer::propose_edits(&self.sync, params)
            .await
            .map(Json)
            .map_err(to_mcp_write_error)
    }

    #[tool(
        name = "propose_title",
        description = "Propose a new title for an article for review in the editor. The article title remains unchanged until the proposal is accepted.",
        annotations(
            read_only_hint = false,
            idempotent_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn propose_title(
        &self,
        Parameters(params): Parameters<ProposeTitleParams>,
    ) -> Result<McpOutput<ProposeTitleOutput>, rmcp::ErrorData> {
        writer::propose_title(&self.sync, params)
            .await
            .map(Json)
            .map_err(to_mcp_write_error)
    }

    #[tool(
        name = "list_articles",
        description = "Search article titles and bodies. Trashed articles are excluded.",
        annotations(read_only_hint = true)
    )]
    async fn list_articles(
        &self,
        Parameters(params): Parameters<ListArticlesParams>,
    ) -> Result<McpOutput<ListArticlesOutput>, rmcp::ErrorData> {
        reader::list_articles(&self.sync, params.query.as_deref())
            .await
            .map(|articles| Json(ListArticlesOutput { articles }))
            .map_err(to_mcp_error)
    }

    #[tool(
        name = "get_article",
        description = "Read an article's title, premise, headings, memos, sources, findings, and body and title change proposals with their statuses.",
        annotations(read_only_hint = true)
    )]
    async fn get_article(
        &self,
        Parameters(params): Parameters<ArticleIdParams>,
    ) -> Result<McpOutput<ArticleDetail>, rmcp::ErrorData> {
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
    ) -> Result<McpOutput<BodyContent>, rmcp::ErrorData> {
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

fn to_mcp_write_error(error: McpWriteError) -> rmcp::ErrorData {
    let message = error.to_string();
    match error {
        McpWriteError::InvalidInput(message) => rmcp::ErrorData::invalid_params(message, None),
        McpWriteError::NotFound => rmcp::ErrorData::resource_not_found("article not found", None),
        McpWriteError::OriginalTextNotFound { .. } => {
            rmcp::ErrorData::new(rmcp::model::ErrorCode(-32010), message, None)
        }
        McpWriteError::OriginalTextAmbiguous { .. } => {
            rmcp::ErrorData::new(rmcp::model::ErrorCode(-32011), message, None)
        }
        McpWriteError::Sync(_)
        | McpWriteError::InvalidRequestRecord
        | McpWriteError::ProposalRangeEncoding(_)
        | McpWriteError::SourceBodyStorage(_)
        | McpWriteError::SourceBodyStorageUnavailable
        | McpWriteError::SourceExtractionFailed(_) => {
            rmcp::ErrorData::internal_error("failed to write article data", None)
        }
    }
}

pub(crate) fn router(
    state: AppState,
    sync: SyncService,
    allowed_hosts: Vec<String>,
) -> axum::Router<AppState> {
    use rmcp::transport::streamable_http_server::{
        session::never::NeverSessionManager,
        tower::{StreamableHttpServerConfig, StreamableHttpService},
    };

    let mut config = StreamableHttpServerConfig::default().with_legacy_session_mode(false);
    config.allowed_hosts = allowed_hosts;
    let source_locks = Arc::new(tokio::sync::Mutex::new(HashMap::new()));
    let service = StreamableHttpService::new(
        move || {
            Ok(ArticleMcpServer {
                sync: sync.clone(),
                safe_fetch: state.safe_fetch.clone(),
                database: state.database.clone(),
                source_locks: source_locks.clone(),
            })
        },
        NeverSessionManager::default().into(),
        config,
    );
    axum::Router::new().route_service("/mcp", service)
}
