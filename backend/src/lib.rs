pub mod app;
pub mod config;
pub mod db;
pub mod error;
mod export;
mod frontend;
pub mod health;
pub mod host_origin;
pub(crate) mod html;
pub(crate) mod images;
pub mod local_file_sync;
pub mod mcp;
pub mod ogp;
pub mod safe_fetch;
pub mod source_bodies;
pub(crate) mod source_quote;
pub mod sync;

use std::error::Error;
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

use crate::{app::AppState, config::Config};

pub fn dump_openapi() -> Result<String, serde_json::Error> {
    serde_json::to_string_pretty(&app::openapi())
}

pub async fn serve(config: Config) -> Result<(), Box<dyn Error + Send + Sync>> {
    let database = initialize_database(&config).await?;
    serve_with_database(config, database).await
}

async fn serve_with_database(
    config: Config,
    database: Option<sqlx::AnyPool>,
) -> Result<(), Box<dyn Error + Send + Sync>> {
    let mcp_enabled = config.mcp_enabled;
    let host_origin_policy = host_origin::HostOriginPolicy::new(
        config.allowed_hosts.clone(),
        config.allowed_origins.clone(),
    );
    let state = AppState::new(config.export, database, config.sync_directory)?;
    if let Some(file_sync) = &state.file_sync {
        file_sync.start().await?;
    }
    let app = app_for_config(state, mcp_enabled, config.allowed_hosts, host_origin_policy);
    let listener = TcpListener::bind(config.bind_addr).await?;

    tracing::info!(address = %config.bind_addr, "backend listening");
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    Ok(())
}

fn app_for_config(
    state: AppState,
    mcp_enabled: bool,
    allowed_hosts: Vec<String>,
    host_origin_policy: host_origin::HostOriginPolicy,
) -> axum::Router {
    if mcp_enabled {
        app::router_with_mcp(state, host_origin_policy, allowed_hosts)
    } else {
        app::router(state, host_origin_policy)
    }
}

async fn initialize_database(config: &Config) -> Result<Option<sqlx::AnyPool>, db::DatabaseError> {
    db::initialize(config.database_url.as_deref())
        .await
        .map(Some)
}

pub fn init_tracing() -> Result<(), Box<dyn Error + Send + Sync>> {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt()
        .with_env_filter(filter)
        .try_init()?;
    Ok(())
}

async fn shutdown_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};

        match signal(SignalKind::terminate()) {
            Ok(mut terminate) => {
                tokio::select! {
                    result = tokio::signal::ctrl_c() => {
                        if let Err(error) = result {
                            tracing::error!(%error, "failed to listen for Ctrl-C");
                        }
                    }
                    _ = terminate.recv() => {}
                }
            }
            Err(error) => {
                tracing::error!(%error, "failed to listen for SIGTERM");
                if let Err(error) = tokio::signal::ctrl_c().await {
                    tracing::error!(%error, "failed to listen for Ctrl-C");
                }
            }
        }
    }

    #[cfg(not(unix))]
    if let Err(error) = tokio::signal::ctrl_c().await {
        tracing::error!(%error, "failed to listen for Ctrl-C");
    }
}
