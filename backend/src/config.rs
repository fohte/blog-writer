use std::{env, ffi::OsString, net::SocketAddr, path::PathBuf};

use thiserror::Error;

mod export;
mod export_image;
pub use export::{ExportConfig, ExportDestination, ExportFormat};
pub use export_image::ExportImageConfig;

const DEFAULT_BIND_ADDR: &str = "127.0.0.1:3000";
const BIND_ADDR_ENV: &str = "BACKEND_BIND_ADDR";
const DATABASE_URL_ENV: &str = "DATABASE_URL";
const MCP_ENABLED_ENV: &str = "BACKEND_MCP_ENABLED";
const ALLOWED_HOSTS_ENV: &str = "BACKEND_ALLOWED_HOSTS";
const ALLOWED_ORIGINS_ENV: &str = "BACKEND_ALLOWED_ORIGINS";
const EXPORT_DESTINATIONS_ENV: &str = "BLOG_EXPORT_DESTINATIONS";
const SYNC_DIRECTORY_ENV: &str = "BLOG_SYNC_DIRECTORY";
const OCTO_STS_URL_ENV: &str = "BLOG_EXPORT_OCTO_STS_URL";
const OCTO_STS_IDENTITY_ENV: &str = "BLOG_EXPORT_OCTO_STS_IDENTITY";
const OCTO_STS_SA_TOKEN_PATH_ENV: &str = "BLOG_EXPORT_OCTO_STS_SA_TOKEN_PATH";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    pub bind_addr: SocketAddr,
    pub mcp_enabled: bool,
    pub database_url: Option<String>,
    pub allowed_hosts: Vec<String>,
    pub allowed_origins: Vec<String>,
    pub export: Option<ExportConfig>,
    pub sync_directory: Option<PathBuf>,
}

#[derive(Default)]
struct ConfigValues<'a> {
    bind_addr: Option<&'a str>,
    mcp_enabled: bool,
    database_url: Option<&'a str>,
    allowed_hosts: Option<&'a str>,
    allowed_origins: Option<&'a str>,
    export_destinations: Option<&'a str>,
    octo_sts_url: Option<&'a str>,
    octo_sts_identity: Option<&'a str>,
    octo_sts_sa_token_path: Option<&'a str>,
    export_images: Option<ExportImageConfig>,
    sync_directory: Option<&'a str>,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ConfigError {
    #[error("{BIND_ADDR_ENV} must be a valid socket address")]
    InvalidBindAddress,
    #[error("{BIND_ADDR_ENV} must contain valid Unicode")]
    NonUnicodeBindAddress,
    #[error("{DATABASE_URL_ENV} must contain valid Unicode")]
    NonUnicodeDatabaseUrl,
    #[error("{MCP_ENABLED_ENV} must contain valid Unicode")]
    NonUnicodeMcpEnabled,
    #[error("{MCP_ENABLED_ENV} must be one of 1, 0, true, or false")]
    InvalidMcpEnabled,
    #[error("{ALLOWED_HOSTS_ENV} must contain valid Unicode")]
    NonUnicodeAllowedHosts,
    #[error("{ALLOWED_ORIGINS_ENV} must contain valid Unicode")]
    NonUnicodeAllowedOrigins,
    #[error("{EXPORT_DESTINATIONS_ENV} must contain valid Unicode")]
    NonUnicodeExportDestinations,
    #[error("{SYNC_DIRECTORY_ENV} must contain valid Unicode")]
    NonUnicodeSyncDirectory,
    #[error("{SYNC_DIRECTORY_ENV} must be a non-empty path")]
    InvalidSyncDirectory,
    #[error("{OCTO_STS_URL_ENV} must contain valid Unicode")]
    NonUnicodeOctoStsUrl,
    #[error("{OCTO_STS_IDENTITY_ENV} must contain valid Unicode")]
    NonUnicodeOctoStsIdentity,
    #[error("{OCTO_STS_SA_TOKEN_PATH_ENV} must contain valid Unicode")]
    NonUnicodeOctoStsSaTokenPath,
    #[error("{EXPORT_DESTINATIONS_ENV} must be valid JSON with at least one destination")]
    InvalidExportDestinations,
    #[error(
        "all BLOG_EXPORT_OCTO_STS_* variables are required when {EXPORT_DESTINATIONS_ENV} is set"
    )]
    MissingOctoStsConfiguration,
    #[error("BLOG_EXPORT_IMAGE_* variables must contain valid Unicode")]
    NonUnicodeExportImage,
    #[error("either all or none of the BLOG_EXPORT_IMAGE_* variables must be set")]
    MissingExportImageConfiguration,
    #[error(
        "BLOG_EXPORT_IMAGE_ENDPOINT and BLOG_EXPORT_IMAGE_PUBLIC_URL must be HTTP(S) URLs without a query or fragment"
    )]
    InvalidExportImageUrl,
}

impl Config {
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_env_with(|name| env::var_os(name))
    }

    fn from_env_with(
        read_env_value: impl Fn(&str) -> Option<OsString>,
    ) -> Result<Self, ConfigError> {
        let value = read_env_value(BIND_ADDR_ENV)
            .map(|value| {
                value
                    .into_string()
                    .map_err(|_| ConfigError::NonUnicodeBindAddress)
            })
            .transpose()?;
        let database_url = read_env(
            DATABASE_URL_ENV,
            ConfigError::NonUnicodeDatabaseUrl,
            &read_env_value,
        )?;
        let mcp_enabled = read_env(
            MCP_ENABLED_ENV,
            ConfigError::NonUnicodeMcpEnabled,
            &read_env_value,
        )?
        .map(|value| match value.to_ascii_lowercase().as_str() {
            "1" | "true" => Ok(true),
            "0" | "false" => Ok(false),
            _ => Err(ConfigError::InvalidMcpEnabled),
        })
        .transpose()?
        .unwrap_or(false);
        let allowed_hosts = read_env(
            ALLOWED_HOSTS_ENV,
            ConfigError::NonUnicodeAllowedHosts,
            &read_env_value,
        )?;
        let allowed_origins = read_env(
            ALLOWED_ORIGINS_ENV,
            ConfigError::NonUnicodeAllowedOrigins,
            &read_env_value,
        )?;
        let export_destinations = read_env(
            EXPORT_DESTINATIONS_ENV,
            ConfigError::NonUnicodeExportDestinations,
            &read_env_value,
        )?;
        let sync_directory = read_env(
            SYNC_DIRECTORY_ENV,
            ConfigError::NonUnicodeSyncDirectory,
            &read_env_value,
        )?;
        let octo_sts_url = read_env(
            OCTO_STS_URL_ENV,
            ConfigError::NonUnicodeOctoStsUrl,
            &read_env_value,
        )?;
        let octo_sts_identity = read_env(
            OCTO_STS_IDENTITY_ENV,
            ConfigError::NonUnicodeOctoStsIdentity,
            &read_env_value,
        )?;
        let octo_sts_sa_token_path = read_env(
            OCTO_STS_SA_TOKEN_PATH_ENV,
            ConfigError::NonUnicodeOctoStsSaTokenPath,
            &read_env_value,
        )?;
        let export_images = ExportImageConfig::from_env(|name| {
            read_env(name, ConfigError::NonUnicodeExportImage, &read_env_value)
        })?;
        Self::from_values(ConfigValues {
            bind_addr: value.as_deref(),
            mcp_enabled,
            database_url: database_url.as_deref(),
            allowed_hosts: allowed_hosts.as_deref(),
            allowed_origins: allowed_origins.as_deref(),
            export_destinations: export_destinations.as_deref(),
            sync_directory: sync_directory.as_deref(),
            octo_sts_url: octo_sts_url.as_deref(),
            octo_sts_identity: octo_sts_identity.as_deref(),
            octo_sts_sa_token_path: octo_sts_sa_token_path.as_deref(),
            export_images,
        })
    }

    pub fn from_bind_addr(value: Option<&str>) -> Result<Self, ConfigError> {
        Self::from_values(ConfigValues {
            bind_addr: value,
            ..ConfigValues::default()
        })
    }

    fn from_values(values: ConfigValues<'_>) -> Result<Self, ConfigError> {
        let bind_addr = values.bind_addr.unwrap_or(DEFAULT_BIND_ADDR);
        let bind_addr: SocketAddr = bind_addr
            .parse()
            .map_err(|_| ConfigError::InvalidBindAddress)?;
        let port = bind_addr.port();
        let default_hosts = format!("localhost:{port},127.0.0.1:{port},[::1]:{port}");
        let default_origins =
            format!("http://localhost:{port},http://127.0.0.1:{port},http://[::1]:{port}");

        let sync_directory = values
            .sync_directory
            .map(|directory| {
                if directory.is_empty() {
                    Err(ConfigError::InvalidSyncDirectory)
                } else {
                    Ok(PathBuf::from(directory))
                }
            })
            .transpose()?;

        Ok(Self {
            bind_addr,
            mcp_enabled: values.mcp_enabled,
            database_url: values.database_url.map(str::to_owned),
            allowed_hosts: parse_list(values.allowed_hosts.unwrap_or(&default_hosts)),
            allowed_origins: parse_list(values.allowed_origins.unwrap_or(&default_origins)),
            export: ExportConfig::from_values(
                values.export_destinations,
                values.octo_sts_url,
                values.octo_sts_identity,
                values.octo_sts_sa_token_path,
                values.export_images,
            )?,
            sync_directory,
        })
    }
}

fn read_env(
    name: &str,
    error: ConfigError,
    read_env_value: &impl Fn(&str) -> Option<OsString>,
) -> Result<Option<String>, ConfigError> {
    read_env_value(name)
        .map(|value| value.into_string().map_err(|_| error))
        .transpose()
}

fn parse_list(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(str::to_owned)
        .collect()
}

#[cfg(test)]
mod tests {
    use std::{ffi::OsString, net::SocketAddr};

    use rstest::rstest;

    use super::{
        Config, ConfigError, ConfigValues, DATABASE_URL_ENV, MCP_ENABLED_ENV, SYNC_DIRECTORY_ENV,
    };

    #[rstest]
    #[case::default(
        None,
        Ok(Config {
            bind_addr: "127.0.0.1:3000".parse::<SocketAddr>().unwrap(),
            mcp_enabled: false,
            database_url: None,
            allowed_hosts: vec![
                "localhost:3000".to_owned(),
                "127.0.0.1:3000".to_owned(),
                "[::1]:3000".to_owned(),
            ],
            allowed_origins: vec![
                "http://localhost:3000".to_owned(),
                "http://127.0.0.1:3000".to_owned(),
                "http://[::1]:3000".to_owned(),
            ],
            export: None,
            sync_directory: None,
        })
    )]
    #[case::configured(
        Some("0.0.0.0:8080"),
        Ok(Config {
            bind_addr: "0.0.0.0:8080".parse::<SocketAddr>().unwrap(),
            mcp_enabled: false,
            database_url: None,
            allowed_hosts: vec![
                "localhost:8080".to_owned(),
                "127.0.0.1:8080".to_owned(),
                "[::1]:8080".to_owned(),
            ],
            allowed_origins: vec![
                "http://localhost:8080".to_owned(),
                "http://127.0.0.1:8080".to_owned(),
                "http://[::1]:8080".to_owned(),
            ],
            export: None,
            sync_directory: None,
        })
    )]
    #[case::invalid(Some("not-an-address"), Err(ConfigError::InvalidBindAddress))]
    fn parses_bind_address(
        #[case] value: Option<&str>,
        #[case] expected: Result<Config, ConfigError>,
    ) {
        let actual = Config::from_values(ConfigValues {
            bind_addr: value,
            ..ConfigValues::default()
        });

        assert_eq!(actual, expected);
    }

    #[test]
    fn reads_database_url_from_environment() {
        let actual = Config::from_env_with(|name| {
            (name == DATABASE_URL_ENV).then(|| OsString::from("sqlite://example.db"))
        })
        .map(|config| config.database_url);

        assert_eq!(actual, Ok(Some("sqlite://example.db".to_owned())));
    }

    #[rstest]
    #[case::unset(None, None)]
    #[case::configured(Some("/notes"), Some("/notes"))]
    fn reads_sync_directory_from_environment(
        #[case] value: Option<&str>,
        #[case] expected: Option<&str>,
    ) {
        let actual = Config::from_env_with(|name| {
            if name == SYNC_DIRECTORY_ENV {
                value.map(OsString::from)
            } else {
                None
            }
        })
        .map(|config| {
            config
                .sync_directory
                .map(|path| path.to_string_lossy().into_owned())
        });

        assert_eq!(actual, Ok(expected.map(str::to_owned)));
    }

    #[test]
    fn rejects_an_empty_sync_directory() {
        let actual = Config::from_env_with(|name| (name == SYNC_DIRECTORY_ENV).then(OsString::new));

        assert_eq!(actual, Err(ConfigError::InvalidSyncDirectory));
    }

    #[rstest]
    #[case::unset(None, Ok(false))]
    #[case::enabled_one(Some("1"), Ok(true))]
    #[case::enabled_true(Some("true"), Ok(true))]
    #[case::disabled_zero(Some("0"), Ok(false))]
    #[case::disabled_false(Some("false"), Ok(false))]
    #[case::invalid(Some("unexpected"), Err(ConfigError::InvalidMcpEnabled))]
    fn reads_mcp_enabled_from_environment(
        #[case] value: Option<&str>,
        #[case] expected: Result<bool, ConfigError>,
    ) {
        let actual = Config::from_env_with(|name| {
            if name == MCP_ENABLED_ENV {
                value.map(OsString::from)
            } else {
                None
            }
        })
        .map(|config| config.mcp_enabled);

        assert_eq!(actual, expected);
    }

    #[test]
    fn ignores_removed_llm_environment_variables() {
        let actual = Config::from_env_with(|name| match name {
            "ANTHROPIC_API_KEY"
            | "LLM_API_KEY"
            | "LLM_API_ONLY"
            | "LLM_BASE_URL"
            | "LLM_MODEL"
            | "LLM_PROVIDER"
            | "LLM_PROVIDER_LOCKED" => Some(OsString::from("invalid leftover setting")),
            _ => None,
        });

        assert_eq!(actual, Config::from_bind_addr(None));
    }

    #[rstest]
    #[case::comma_separated(
        Some("127.0.0.1:4312"),
        Some("editor.example, preview.example:4312"),
        Some("https://editor.example, http://preview.example:4312"),
        Ok(Config {
            bind_addr: "127.0.0.1:4312".parse::<SocketAddr>().unwrap(),
            mcp_enabled: false,
            database_url: None,
            allowed_hosts: vec!["editor.example".to_owned(), "preview.example:4312".to_owned()],
            allowed_origins: vec![
                "https://editor.example".to_owned(),
                "http://preview.example:4312".to_owned(),
            ],
            export: None,
            sync_directory: None,
        })
    )]
    #[case::empty_allow_lists(
        Some("127.0.0.1:4312"),
        Some(""),
        Some(""),
        Ok(Config {
            bind_addr: "127.0.0.1:4312".parse::<SocketAddr>().unwrap(),
            mcp_enabled: false,
            database_url: None,
            allowed_hosts: vec![],
            allowed_origins: vec![],
            export: None,
            sync_directory: None,
        })
    )]
    fn parses_allow_lists(
        #[case] bind_addr: Option<&str>,
        #[case] allowed_hosts: Option<&str>,
        #[case] allowed_origins: Option<&str>,
        #[case] expected: Result<Config, ConfigError>,
    ) {
        let actual = Config::from_values(ConfigValues {
            bind_addr,
            allowed_hosts,
            allowed_origins,
            ..ConfigValues::default()
        });

        assert_eq!(actual, expected);
    }
}
