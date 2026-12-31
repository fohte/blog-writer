use std::path::PathBuf;

use reqwest::Url;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use utoipa::ToSchema;

use super::{ConfigError, ExportImageConfig};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportConfig {
    pub destinations: Vec<ExportDestination>,
    pub octo_sts_url: String,
    pub octo_sts_identity: String,
    pub octo_sts_sa_token_path: PathBuf,
    pub images: Option<ExportImageConfig>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ExportDestination {
    pub id: String,
    pub repository: String,
    pub base_branch: String,
    pub path_template: String,
    #[serde(default)]
    pub article_url_template: Option<String>,
    pub format: ExportFormat,
    pub frontmatter_template: String,
    #[serde(default)]
    pub frontmatter_fields: Vec<FrontmatterField>,
    #[serde(default)]
    pub ogp_json_path: Option<String>,
    #[serde(default)]
    pub generated_paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct FrontmatterField {
    pub key: String,
    pub label: String,
    #[serde(rename = "type")]
    pub field_type: FrontmatterFieldType,
    #[serde(default)]
    pub directory: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum FrontmatterFieldType {
    Text,
    List,
    Image,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    Markdown,
    Mdx,
}

impl ExportConfig {
    pub(super) fn from_values(
        raw_destinations: Option<&str>,
        octo_sts_url: Option<&str>,
        octo_sts_identity: Option<&str>,
        octo_sts_sa_token_path: Option<&str>,
        images: Option<ExportImageConfig>,
    ) -> Result<Option<Self>, ConfigError> {
        let Some(raw_destinations) = raw_destinations else {
            return Ok(None);
        };

        let destinations: Vec<ExportDestination> = serde_json::from_str(raw_destinations)
            .map_err(|_| ConfigError::InvalidExportDestinations)?;
        validate_destinations(&destinations).map_err(|_| ConfigError::InvalidExportDestinations)?;

        let (Some(octo_sts_url), Some(octo_sts_identity), Some(octo_sts_sa_token_path)) =
            (octo_sts_url, octo_sts_identity, octo_sts_sa_token_path)
        else {
            return Err(ConfigError::MissingOctoStsConfiguration);
        };

        if octo_sts_url.trim().is_empty()
            || octo_sts_identity.trim().is_empty()
            || octo_sts_sa_token_path.trim().is_empty()
        {
            return Err(ConfigError::MissingOctoStsConfiguration);
        }

        Ok(Some(Self {
            destinations,
            octo_sts_url: octo_sts_url.to_owned(),
            octo_sts_identity: octo_sts_identity.to_owned(),
            octo_sts_sa_token_path: PathBuf::from(octo_sts_sa_token_path),
            images,
        }))
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
enum DestinationValidationError {
    #[error("at least one destination is required")]
    Empty,
    #[error("destination values must be valid")]
    InvalidValue,
    #[error("destination IDs must be unique")]
    DuplicateId,
}

fn validate_destinations(
    destinations: &[ExportDestination],
) -> Result<(), DestinationValidationError> {
    if destinations.is_empty() {
        return Err(DestinationValidationError::Empty);
    }

    for (index, destination) in destinations.iter().enumerate() {
        if destinations[..index]
            .iter()
            .any(|previous| previous.id == destination.id)
        {
            return Err(DestinationValidationError::DuplicateId);
        }
        if destination.id.trim().is_empty()
            || destination.base_branch.trim().is_empty()
            || !valid_repository(&destination.repository)
            || !valid_path_template(&destination.path_template)
            || destination
                .article_url_template
                .as_deref()
                .is_some_and(|template| {
                    !valid_article_url_template(template, &destination.path_template)
                })
            || destination
                .ogp_json_path
                .as_deref()
                .is_some_and(|path| !valid_repository_path(path))
            || destination
                .generated_paths
                .iter()
                .any(|path| !valid_repository_path(path))
            || !valid_frontmatter_fields(&destination.frontmatter_fields)
        {
            return Err(DestinationValidationError::InvalidValue);
        }
    }

    Ok(())
}

fn valid_frontmatter_fields(fields: &[FrontmatterField]) -> bool {
    fields.iter().enumerate().all(|(index, field)| {
        !field.key.trim().is_empty()
            && !field.label.trim().is_empty()
            && !fields[..index]
                .iter()
                .any(|previous| previous.key == field.key)
            && (field.field_type != FrontmatterFieldType::Image || field.directory.is_some())
            && field.directory.as_deref().is_none_or(valid_repository_path)
    })
}

fn valid_repository_path(path: &str) -> bool {
    !path.starts_with('/')
        && path
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
}

fn valid_repository(repository: &str) -> bool {
    let mut parts = repository.split('/');
    matches!((parts.next(), parts.next(), parts.next()), (Some(owner), Some(repo), None) if !owner.is_empty() && !repo.is_empty())
}

fn valid_path_template(path_template: &str) -> bool {
    path_template.matches("{slug}").count() == 1
        && path_template.matches("{date}").count() <= 1
        && !path_template.starts_with('/')
        && path_template
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
}

fn valid_article_url_template(url_template: &str, path_template: &str) -> bool {
    const SLUG_MARKER: &str = "article-slug-marker";
    const DATE_MARKER: &str = "article-date-marker";

    let slug_count = url_template.matches("{slug}").count();
    let date_count = url_template.matches("{date}").count();
    if slug_count != 1 || date_count > 1 || (date_count == 1 && !path_template.contains("{date}")) {
        return false;
    }

    let candidate = url_template
        .replace("{date}", DATE_MARKER)
        .replace("{slug}", SLUG_MARKER);
    let Ok(url) = Url::parse(&candidate) else {
        return false;
    };

    matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some()
        && url.path().matches(SLUG_MARKER).count() == 1
        && (date_count == 0 || url.path().matches(DATE_MARKER).count() == 1)
}

impl ExportDestination {
    pub fn file_path(&self, date: Option<&str>, slug: &str) -> String {
        self.path_template
            .replace("{date}", date.unwrap_or_default())
            .replace("{slug}", slug)
    }

    pub fn repository_parts(&self) -> Option<(&str, &str)> {
        self.repository.split_once('/')
    }

    pub(crate) fn matches_file_path(&self, file_path: &str) -> bool {
        self.file_path_parameters(file_path).is_some()
    }

    pub(crate) fn file_path_parameters(&self, file_path: &str) -> Option<(Option<String>, String)> {
        let (date, slug) =
            capture_path_template(self.path_template.as_bytes(), file_path.as_bytes())?;
        Some((date, slug?))
    }

    pub(crate) fn is_generated_path(&self, file_path: &str) -> bool {
        self.generated_paths.iter().any(|generated_path| {
            file_path == generated_path
                || file_path
                    .strip_prefix(generated_path)
                    .is_some_and(|suffix| suffix.starts_with('/'))
        })
    }
}

fn capture_path_template(template: &[u8], path: &[u8]) -> Option<(Option<String>, Option<String>)> {
    if template.is_empty() {
        return path.is_empty().then_some((None, None));
    }

    if let Some(remaining_template) = template.strip_prefix(b"{date}") {
        let date = std::str::from_utf8(path.get(..10)?).ok()?;
        if !valid_export_date(date) {
            return None;
        }
        let (_, slug) = capture_path_template(remaining_template, &path[10..])?;
        return Some((Some(date.to_owned()), slug));
    }

    if let Some(remaining_template) = template.strip_prefix(b"{slug}") {
        for length in (1..=path.len()).rev() {
            let candidate = &path[..length];
            let Ok(candidate) = std::str::from_utf8(candidate) else {
                continue;
            };
            if !valid_export_slug(candidate) {
                continue;
            }
            if let Some((date, _)) = capture_path_template(remaining_template, &path[length..]) {
                return Some((date, Some(candidate.to_owned())));
            }
        }
        return None;
    }

    if !path.is_empty() && template[0] == path[0] {
        capture_path_template(&template[1..], &path[1..])
    } else {
        None
    }
}

pub(crate) fn valid_export_date(date: &str) -> bool {
    let bytes = date.as_bytes();
    bytes.len() == 10
        && bytes[..4].iter().all(u8::is_ascii_digit)
        && bytes[4] == b'-'
        && bytes[5..7].iter().all(u8::is_ascii_digit)
        && bytes[7] == b'-'
        && bytes[8..].iter().all(u8::is_ascii_digit)
}

pub(crate) fn valid_export_slug(slug: &str) -> bool {
    let Some(first) = slug.bytes().next() else {
        return false;
    };
    first.is_ascii_alphanumeric()
        && slug
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

#[cfg(test)]
mod tests {
    use rstest::rstest;

    use super::{ExportConfig, FrontmatterField, FrontmatterFieldType};
    use crate::config::{ConfigError, ExportFormat};

    const DESTINATIONS: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":"title: {{ title }}"}]"#;
    const DESTINATIONS_WITH_ARTICLE_URL_TEMPLATE: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{date}-{slug}.mdx","article_url_template":"https://writer.example/posts/{date}-{slug}","format":"mdx","frontmatter_template":"title: {{ title }}"}]"#;
    const DESTINATIONS_WITH_HTTP_ARTICLE_URL_TEMPLATE: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","article_url_template":"http://writer.example/posts/{slug}","format":"mdx","frontmatter_template":"title: {{ title }}"}]"#;
    const DESTINATIONS_WITHOUT_PATH_DATE_AND_URL_DATE: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","article_url_template":"https://writer.example/posts/{date}-{slug}","format":"mdx","frontmatter_template":""}]"#;
    const DESTINATIONS_WITH_MULTIPLE_URL_SLUGS: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","article_url_template":"https://writer.example/{slug}/{slug}","format":"mdx","frontmatter_template":""}]"#;
    const DESTINATIONS_WITHOUT_URL_SLUG: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","article_url_template":"https://writer.example/posts", "format":"mdx","frontmatter_template":""}]"#;
    const DESTINATIONS_WITH_INVALID_URL_SCHEME: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","article_url_template":"ftp://writer.example/posts/{slug}","format":"mdx","frontmatter_template":""}]"#;
    const DESTINATIONS_WITH_URL_SLUG_IN_QUERY: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","article_url_template":"https://writer.example/posts?slug={slug}","format":"mdx","frontmatter_template":""}]"#;
    const DESTINATIONS_WITH_MULTIPLE_URL_DATES: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{date}-{slug}.mdx","article_url_template":"https://writer.example/{date}/{date}/{slug}","format":"mdx","frontmatter_template":""}]"#;
    const DESTINATIONS_WITH_OGP_PATH: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":"title: {{ title }}","ogp_json_path":"data/link-cards.json"}]"#;
    const DESTINATIONS_WITH_GENERATED_PATHS: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":"title: {{ title }}","generated_paths":["src/data/embeddings"]}]"#;
    const DESTINATIONS_WITH_INVALID_GENERATED_PATH: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":"","generated_paths":["src/data/embeddings/"]}]"#;
    const DESTINATIONS_WITH_INVALID_OGP_PATH: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":"","ogp_json_path":"../cards.json"}]"#;
    const DESTINATIONS_WITH_FRONTMATTER_FIELDS: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":"title: {{ title }}","frontmatter_fields":[{"key":"sample-field-one","label":"Sample field one","type":"text"},{"key":"sample-field-two","label":"Sample field two","type":"list"},{"key":"sample-image","label":"Sample image","type":"image","directory":"sample/media"}]}]"#;
    const DESTINATIONS_WITH_EMPTY_FRONTMATTER_KEY: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":"","frontmatter_fields":[{"key":" ","label":"Sample field one","type":"text"}]}]"#;
    const DESTINATIONS_WITH_EMPTY_FRONTMATTER_LABEL: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":"","frontmatter_fields":[{"key":"sample-field-one","label":" ","type":"text"}]}]"#;
    const DESTINATIONS_WITH_DUPLICATE_FRONTMATTER_KEYS: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":"","frontmatter_fields":[{"key":"sample-field-one","label":"Sample field one","type":"text"},{"key":"sample-field-one","label":"Another sample field","type":"list"}]}]"#;
    const DESTINATIONS_WITH_UNSUPPORTED_FRONTMATTER_TYPE: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":"","frontmatter_fields":[{"key":"sample-field-one","label":"Sample field one","type":"choice"}]}]"#;
    const DESTINATIONS_WITH_IMAGE_WITHOUT_DIRECTORY: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":"","frontmatter_fields":[{"key":"sample-image","label":"Sample image","type":"image"}]}]"#;
    const DESTINATIONS_WITH_INVALID_FRONTMATTER_DIRECTORY: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":"","frontmatter_fields":[{"key":"sample-image","label":"Sample image","type":"image","directory":"sample/../media"}]}]"#;
    const DUPLICATE_ID_DESTINATIONS: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":""},{"id":"site-one","repository":"writer/other","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":""}]"#;
    const TRAVERSAL_PATH_DESTINATIONS: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/../{slug}.mdx","format":"mdx","frontmatter_template":""}]"#;
    const PATH_WITHOUT_SLUG_DESTINATIONS: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/article.mdx","format":"mdx","frontmatter_template":""}]"#;
    const PATH_WITH_MULTIPLE_SLUGS_DESTINATIONS: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}/{slug}.mdx","format":"mdx","frontmatter_template":""}]"#;
    const PATH_WITH_MULTIPLE_DATES_DESTINATIONS: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{date}/{date}-{slug}.mdx","format":"mdx","frontmatter_template":""}]"#;
    const DATE_PATH_DESTINATIONS: &str = r#"[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{date}-{slug}.mdx","format":"mdx","frontmatter_template":""}]"#;
    const MALFORMED_REPOSITORY_DESTINATIONS: &str = r#"[{"id":"site-one","repository":"writer/notes/archive","base_branch":"main","path_template":"posts/{slug}.mdx","format":"mdx","frontmatter_template":""}]"#;

    #[rstest]
    #[case::disabled(None, None, None, None, Ok(None))]
    #[case::missing_sts_url(
        Some(DESTINATIONS),
        None,
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::MissingOctoStsConfiguration)
    )]
    #[case::invalid_json(
        Some("not-json"),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::empty_destination_list(
        Some("[]"),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::duplicate_destination_id(
        Some(DUPLICATE_ID_DESTINATIONS),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::path_template_traversal(
        Some(TRAVERSAL_PATH_DESTINATIONS),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::path_template_without_slug(
        Some(PATH_WITHOUT_SLUG_DESTINATIONS),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::path_template_with_multiple_slugs(
        Some(PATH_WITH_MULTIPLE_SLUGS_DESTINATIONS),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::path_template_with_multiple_dates(
        Some(PATH_WITH_MULTIPLE_DATES_DESTINATIONS),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::article_url_date_requires_path_date(
        Some(DESTINATIONS_WITHOUT_PATH_DATE_AND_URL_DATE),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::article_url_with_multiple_slugs(
        Some(DESTINATIONS_WITH_MULTIPLE_URL_SLUGS),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::article_url_without_slug(
        Some(DESTINATIONS_WITHOUT_URL_SLUG),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::article_url_with_invalid_scheme(
        Some(DESTINATIONS_WITH_INVALID_URL_SCHEME),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::article_url_slug_outside_path(
        Some(DESTINATIONS_WITH_URL_SLUG_IN_QUERY),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::article_url_with_multiple_dates(
        Some(DESTINATIONS_WITH_MULTIPLE_URL_DATES),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::malformed_repository(
        Some(MALFORMED_REPOSITORY_DESTINATIONS),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::ogp_path_traversal(
        Some(DESTINATIONS_WITH_INVALID_OGP_PATH),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::generated_path_trailing_slash(
        Some(DESTINATIONS_WITH_INVALID_GENERATED_PATH),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::empty_frontmatter_key(
        Some(DESTINATIONS_WITH_EMPTY_FRONTMATTER_KEY),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::empty_frontmatter_label(
        Some(DESTINATIONS_WITH_EMPTY_FRONTMATTER_LABEL),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::duplicate_frontmatter_key(
        Some(DESTINATIONS_WITH_DUPLICATE_FRONTMATTER_KEYS),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::unsupported_frontmatter_type(
        Some(DESTINATIONS_WITH_UNSUPPORTED_FRONTMATTER_TYPE),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::image_frontmatter_field_without_directory(
        Some(DESTINATIONS_WITH_IMAGE_WITHOUT_DIRECTORY),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    #[case::invalid_frontmatter_directory(
        Some(DESTINATIONS_WITH_INVALID_FRONTMATTER_DIRECTORY),
        Some("https://sts.example"),
        Some("writer-export"),
        Some("/var/run/token"),
        Err(ConfigError::InvalidExportDestinations)
    )]
    fn parses_export_configuration(
        #[case] destinations: Option<&str>,
        #[case] octo_sts_url: Option<&str>,
        #[case] identity: Option<&str>,
        #[case] token_path: Option<&str>,
        #[case] expected: Result<Option<ExportConfig>, ConfigError>,
    ) {
        let actual =
            ExportConfig::from_values(destinations, octo_sts_url, identity, token_path, None);

        assert_eq!(actual, expected);
    }

    #[rstest]
    #[case::without_optional_paths(DESTINATIONS, "posts/{slug}.mdx", None, None, Vec::new())]
    #[case::with_ogp_path(
        DESTINATIONS_WITH_OGP_PATH,
        "posts/{slug}.mdx",
        Some("data/link-cards.json"),
        None,
        Vec::new()
    )]
    #[case::with_article_url_template(
        DESTINATIONS_WITH_ARTICLE_URL_TEMPLATE,
        "posts/{date}-{slug}.mdx",
        None,
        Some("https://writer.example/posts/{date}-{slug}"),
        Vec::new()
    )]
    #[case::with_http_article_url_template(
        DESTINATIONS_WITH_HTTP_ARTICLE_URL_TEMPLATE,
        "posts/{slug}.mdx",
        None,
        Some("http://writer.example/posts/{slug}"),
        Vec::new()
    )]
    #[case::with_frontmatter_fields(
        DESTINATIONS_WITH_FRONTMATTER_FIELDS,
        "posts/{slug}.mdx",
        None,
        None,
        vec![
            FrontmatterField {
                key: "sample-field-one".to_owned(),
                label: "Sample field one".to_owned(),
                field_type: FrontmatterFieldType::Text,
                directory: None,
            },
            FrontmatterField {
                key: "sample-field-two".to_owned(),
                label: "Sample field two".to_owned(),
                field_type: FrontmatterFieldType::List,
                directory: None,
            },
            FrontmatterField {
                key: "sample-image".to_owned(),
                label: "Sample image".to_owned(),
                field_type: FrontmatterFieldType::Image,
                directory: Some("sample/media".to_owned()),
            },
        ]
    )]
    fn parses_valid_destination(
        #[case] raw_destinations: &str,
        #[case] path_template: &str,
        #[case] ogp_json_path: Option<&str>,
        #[case] article_url_template: Option<&str>,
        #[case] frontmatter_fields: Vec<FrontmatterField>,
    ) {
        let actual = ExportConfig::from_values(
            Some(raw_destinations),
            Some("https://sts.example"),
            Some("writer-export"),
            Some("/var/run/token"),
            None,
        );

        assert_eq!(
            actual,
            Ok(Some(ExportConfig {
                destinations: vec![super::ExportDestination {
                    id: "site-one".to_owned(),
                    repository: "writer/notes".to_owned(),
                    base_branch: "main".to_owned(),
                    path_template: path_template.to_owned(),
                    article_url_template: article_url_template.map(str::to_owned),
                    format: ExportFormat::Mdx,
                    frontmatter_template: "title: {{ title }}".to_owned(),
                    frontmatter_fields,
                    ogp_json_path: ogp_json_path.map(str::to_owned),
                    generated_paths: Vec::new(),
                }],
                octo_sts_url: "https://sts.example".to_owned(),
                octo_sts_identity: "writer-export".to_owned(),
                octo_sts_sa_token_path: "/var/run/token".into(),
                images: None,
            }))
        );
    }

    #[test]
    fn parses_generated_paths() {
        let actual = ExportConfig::from_values(
            Some(DESTINATIONS_WITH_GENERATED_PATHS),
            Some("https://sts.example"),
            Some("writer-export"),
            Some("/var/run/token"),
            None,
        );

        assert_eq!(
            actual,
            Ok(Some(ExportConfig {
                destinations: vec![super::ExportDestination {
                    id: "site-one".to_owned(),
                    repository: "writer/notes".to_owned(),
                    base_branch: "main".to_owned(),
                    path_template: "posts/{slug}.mdx".to_owned(),
                    article_url_template: None,
                    format: ExportFormat::Mdx,
                    frontmatter_template: "title: {{ title }}".to_owned(),
                    frontmatter_fields: Vec::new(),
                    ogp_json_path: None,
                    generated_paths: vec!["src/data/embeddings".to_owned()],
                }],
                octo_sts_url: "https://sts.example".to_owned(),
                octo_sts_identity: "writer-export".to_owned(),
                octo_sts_sa_token_path: "/var/run/token".into(),
                images: None,
            }))
        );
    }

    #[test]
    fn resolves_date_and_slug_in_path_template() {
        let destination = ExportConfig::from_values(
            Some(DATE_PATH_DESTINATIONS),
            Some("https://sts.example"),
            Some("writer-export"),
            Some("/var/run/token"),
            None,
        )
        .unwrap()
        .unwrap()
        .destinations
        .remove(0);

        assert_eq!(
            destination.file_path(Some("2031-04-07"), "article"),
            "posts/2031-04-07-article.mdx"
        );
    }

    #[rstest]
    #[case::date_and_slug("posts/{date}-{slug}.mdx", "posts/2031-04-07-sample-entry.mdx", true)]
    #[case::invalid_date("posts/{date}-{slug}.mdx", "posts/2031-4-07-sample-entry.mdx", false)]
    #[case::fixed_suffix_after_slug(
        "content/{slug}/index.md",
        "content/sample-entry/index.md",
        true
    )]
    #[case::wrong_literal_suffix("content/{slug}/index.md", "content/sample-entry/page.md", false)]
    fn matches_article_paths(
        #[case] path_template: &str,
        #[case] file_path: &str,
        #[case] expected: bool,
    ) {
        let destination = super::ExportDestination {
            id: "site-one".to_owned(),
            repository: "writer/notes".to_owned(),
            base_branch: "main".to_owned(),
            path_template: path_template.to_owned(),
            article_url_template: None,
            format: ExportFormat::Mdx,
            frontmatter_template: String::new(),
            frontmatter_fields: Vec::new(),
            ogp_json_path: None,
            generated_paths: Vec::new(),
        };

        assert_eq!(destination.matches_file_path(file_path), expected);
    }
    #[rstest]
    #[case::dated_path(
        "posts/{date}-{slug}.mdx",
        "posts/2031-04-07-actual-entry.mdx",
        Some((Some("2031-04-07".to_owned()), "actual-entry".to_owned()))
    )]
    #[case::undated_path(
        "posts/{slug}.mdx",
        "posts/actual-entry.mdx",
        Some((None, "actual-entry".to_owned()))
    )]
    #[case::nonmatching_path("posts/{slug}.mdx", "posts/.mdx", None)]
    fn extracts_article_path_parameters(
        #[case] path_template: &str,
        #[case] file_path: &str,
        #[case] expected: Option<(Option<String>, String)>,
    ) {
        let destination = super::ExportDestination {
            id: "site-one".to_owned(),
            repository: "writer/notes".to_owned(),
            base_branch: "main".to_owned(),
            path_template: path_template.to_owned(),
            article_url_template: None,
            format: ExportFormat::Mdx,
            frontmatter_template: String::new(),
            frontmatter_fields: Vec::new(),
            ogp_json_path: None,
            generated_paths: Vec::new(),
        };
        assert_eq!(destination.file_path_parameters(file_path), expected);
    }

    #[rstest]
    #[case::configured_path("src/data/embeddings", true)]
    #[case::file_below_configured_path("src/data/embeddings/article.json", true)]
    #[case::sibling_path("src/data/embeddings-old/article.json", false)]
    #[case::unconfigured_path("src/data/other.json", false)]
    fn matches_generated_paths(#[case] file_path: &str, #[case] expected: bool) {
        let destination = super::ExportDestination {
            id: "site-one".to_owned(),
            repository: "writer/notes".to_owned(),
            base_branch: "main".to_owned(),
            path_template: "posts/{slug}.mdx".to_owned(),
            article_url_template: None,
            format: ExportFormat::Mdx,
            frontmatter_template: String::new(),
            frontmatter_fields: Vec::new(),
            ogp_json_path: None,
            generated_paths: vec!["src/data/embeddings".to_owned()],
        };

        assert_eq!(destination.is_generated_path(file_path), expected);
    }
}
