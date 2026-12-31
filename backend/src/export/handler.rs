use std::sync::Arc;

use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::{
    app::AppState,
    config::{ExportDestination, ExportFormat, FrontmatterFieldType},
    error::{ApiJson, AppError, ErrorResponse},
    export::PublicationStartError,
    export::github::{
        ArticleContent, ArticleFilePullRequest, ArticlePreview, ArticlePull, ExportError,
        FrontmatterFieldImage, PublishedArticle, validate_article_target,
    },
    images,
};

#[derive(Debug, Serialize, ToSchema)]
pub struct DestinationListResponse {
    pub destinations: Vec<DestinationResponse>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DestinationResponse {
    pub id: String,
    pub repository: String,
    pub base_branch: String,
    /// Path inside the repository, where `{slug}` stands for the article slug and optional `{date}` stands for the publication date.
    pub path_template: String,
    /// Full HTTP(S) article URL template with one `{slug}` in its path and an optional `{date}` in its path. `{date}` is allowed only when `path_template` contains it.
    #[schema(required = true)]
    pub article_url_template: Option<String>,
    pub format: ExportFormat,
    pub frontmatter_template: String,
    pub frontmatter_fields: Vec<DestinationFrontmatterFieldResponse>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DestinationFrontmatterFieldResponse {
    pub key: String,
    pub label: String,
    #[serde(rename = "type")]
    pub field_type: FrontmatterFieldType,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ArticlePullListResponse {
    pub pulls: Vec<ArticlePull>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct FrontmatterFieldImageListResponse {
    pub directory: String,
    pub images: Vec<FrontmatterFieldImage>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct SlugQuery {
    /// Slug that starts with an ASCII letter or digit and contains only ASCII letters, digits, dots, underscores, or hyphens.
    #[param(pattern = "^[A-Za-z0-9][A-Za-z0-9._-]*$")]
    pub slug: String,
    /// Publication date in YYYY-MM-DD format, required when the path template contains `{date}`.
    #[param(pattern = "^\\d{4}-\\d{2}-\\d{2}$")]
    pub date: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ArticleFileResponse {
    /// Current article file path, or null when no file exists.
    #[schema(required = true)]
    pub path: Option<String>,
    #[schema(required = true)]
    pub content: Option<String>,
    #[schema(required = true)]
    pub sha: Option<String>,
    /// Timestamp of the latest commit that changed this article file, or null when no file exists.
    #[schema(required = true, format = DateTime)]
    pub updated_at: Option<String>,
    /// Open pull request, or the merged pull request that published this article.
    #[schema(required = true)]
    pub pull_request: Option<ArticleFilePullRequest>,
    /// Published path and frontmatter date, or null when the article has not been published.
    #[schema(required = true)]
    pub published: Option<PublishedArticleResponse>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PublishedArticleResponse {
    /// Path of the article file on the base branch.
    pub path: String,
    /// Frontmatter date with surrounding quotes removed, or null when it is absent.
    #[schema(required = true)]
    pub date: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ArticlePreviewResponse {
    #[schema(required = true)]
    pub preview: Option<ArticlePreview>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct PublishArticleRequest {
    /// Slug that starts with an ASCII letter or digit and contains only ASCII letters, digits, dots, underscores, or hyphens.
    #[schema(pattern = "^[A-Za-z0-9][A-Za-z0-9._-]*$")]
    pub slug: String,
    /// Publication date in YYYY-MM-DD format, required when the path template contains `{date}`.
    #[schema(pattern = "^\\d{4}-\\d{2}-\\d{2}$")]
    pub date: Option<String>,
    pub content: String,
    pub sha: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PublishArticleResponse {
    pub url: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct StartPublicationRequest {
    /// Slug that starts with an ASCII letter or digit and contains only ASCII letters, digits, dots, underscores, or hyphens.
    #[schema(pattern = "^[A-Za-z0-9][A-Za-z0-9._-]*$")]
    pub slug: String,
    /// Publication date and time with an explicit numeric UTC offset.
    #[schema(pattern = "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?[+-]\\d{2}:\\d{2}$")]
    pub published_at: String,
    /// GitHub blob SHA for the article file shown by the client.
    pub sha: String,
}

#[utoipa::path(
    get,
    path = "/export/destinations",
    responses(
        (status = 200, description = "Available export destinations", body = DestinationListResponse),
        (status = 503, description = "Export publishing is not configured", body = ErrorResponse)
    )
)]
pub async fn list_destinations(
    State(state): State<AppState>,
) -> Result<Json<DestinationListResponse>, AppError> {
    let export = state.export.as_ref().ok_or(AppError::ExportUnavailable)?;
    let destinations = export
        .destinations()
        .iter()
        .map(to_destination_response)
        .collect();

    Ok(Json(DestinationListResponse { destinations }))
}

#[utoipa::path(
    get,
    path = "/export/{destination_id}/pulls",
    params(
        ("destination_id" = String, Path, description = "Configured export destination ID")
    ),
    responses(
        (status = 200, description = "Newest pull request of each article among the 100 newest pull requests of the destination, with whether any pull request for the article among those 100 newest repository pull requests has been merged", body = ArticlePullListResponse),
        (status = 404, description = "Destination not found", body = ErrorResponse),
        (status = 503, description = "Export publishing is not configured", body = ErrorResponse)
    )
)]
pub async fn list_article_pulls(
    State(state): State<AppState>,
    Path(destination_id): Path<String>,
) -> Result<Json<ArticlePullListResponse>, AppError> {
    let export = state.export.as_ref().ok_or(AppError::ExportUnavailable)?;
    let destination = find_destination(export.destinations(), &destination_id)?;
    let pulls = export
        .list_article_pulls(destination)
        .await
        .map_err(map_export_error)?;

    Ok(Json(ArticlePullListResponse { pulls }))
}

#[utoipa::path(
    get,
    path = "/export/{destination_id}/frontmatter-fields/{key}/images",
    params(
        ("destination_id" = String, Path, description = "Configured export destination ID"),
        ("key" = String, Path, description = "Configured image frontmatter field key")
    ),
    responses(
        (status = 200, description = "Image files in the configured field directory on the destination base branch; limited to 1,000 directory entries", body = FrontmatterFieldImageListResponse),
        (status = 404, description = "Destination or image frontmatter field not found", body = ErrorResponse),
        (status = 500, description = "GitHub image list request failed", body = ErrorResponse),
        (status = 503, description = "Export publishing is not configured", body = ErrorResponse)
    )
)]
pub async fn list_frontmatter_field_images(
    State(state): State<AppState>,
    Path((destination_id, key)): Path<(String, String)>,
) -> Result<Json<FrontmatterFieldImageListResponse>, AppError> {
    let export = state.export.as_ref().ok_or(AppError::ExportUnavailable)?;
    let destination = find_destination(export.destinations(), &destination_id)?;
    let field = destination
        .frontmatter_fields
        .iter()
        .find(|field| field.key == key)
        .ok_or(AppError::NotFound)?;
    if field.field_type != FrontmatterFieldType::Image {
        return Err(AppError::NotFound);
    }
    let directory = field
        .directory
        .as_deref()
        .ok_or_else(|| map_export_error(ExportError::InvalidConfiguration))?;
    let images = export
        .list_frontmatter_field_images(destination, directory)
        .await
        .map_err(map_export_error)?;

    Ok(Json(FrontmatterFieldImageListResponse {
        directory: directory.to_owned(),
        images,
    }))
}

#[utoipa::path(
    get,
    path = "/export/{destination_id}/articles/{article_id}",
    params(
        ("destination_id" = String, Path, description = "Configured export destination ID"),
        ("article_id" = String, Path, description = "Article ID"),
        SlugQuery
    ),
    responses(
        (status = 200, description = "Current article file path and contents, its last update time and pull request, with the published path and frontmatter date when the article has been published", body = ArticleFileResponse),
        (status = 400, description = "Invalid article ID, slug, or date", body = ErrorResponse),
        (status = 404, description = "Destination not found", body = ErrorResponse),
        (status = 503, description = "Export publishing is not configured", body = ErrorResponse)
    )
)]
pub async fn get_article_file(
    State(state): State<AppState>,
    Path((destination_id, article_id)): Path<(String, String)>,
    Query(query): Query<SlugQuery>,
) -> Result<Json<ArticleFileResponse>, AppError> {
    let export = state.export.as_ref().ok_or(AppError::ExportUnavailable)?;
    let destination = find_destination(export.destinations(), &destination_id)?;
    let article = export
        .get_article_file(destination, &article_id, query.date.as_deref(), &query.slug)
        .await
        .map_err(map_export_error)?;
    let (content, sha) = match article.file {
        Some(file) => (
            Some(images::restore_draft_links(&state, file.content).await?),
            Some(file.sha),
        ),
        None => (None, None),
    };

    Ok(Json(ArticleFileResponse {
        path: article.path,
        content,
        sha,
        updated_at: article.updated_at,
        pull_request: article.pull_request,
        published: article.published.map(to_published_article_response),
    }))
}

#[utoipa::path(
    get,
    path = "/export/{destination_id}/articles/{article_id}/preview",
    params(
        ("destination_id" = String, Path, description = "Configured export destination ID"),
        ("article_id" = String, Path, description = "Article ID"),
        SlugQuery
    ),
    responses(
        (status = 200, description = "Preview status and article URL derived from the current article file path; null when the destination has no article URL template, no open article pull request, or no article file", body = ArticlePreviewResponse),
        (status = 400, description = "Invalid article ID, slug, or date", body = ErrorResponse),
        (status = 404, description = "Destination not found", body = ErrorResponse),
        (status = 500, description = "GitHub preview status lookup failed", body = ErrorResponse),
        (status = 503, description = "Export publishing is not configured", body = ErrorResponse)
    )
)]
pub async fn get_article_preview(
    State(state): State<AppState>,
    Path((destination_id, article_id)): Path<(String, String)>,
    Query(query): Query<SlugQuery>,
) -> Result<Json<ArticlePreviewResponse>, AppError> {
    let export = state.export.as_ref().ok_or(AppError::ExportUnavailable)?;
    let destination = find_destination(export.destinations(), &destination_id)?;
    let preview = export
        .article_preview(destination, &article_id, query.date.as_deref(), &query.slug)
        .await
        .map_err(map_export_error)?;

    Ok(Json(ArticlePreviewResponse { preview }))
}

#[utoipa::path(
    post,
    path = "/export/{destination_id}/articles/{article_id}",
    params(
        ("destination_id" = String, Path, description = "Configured export destination ID"),
        ("article_id" = String, Path, description = "Article ID")
    ),
    request_body = PublishArticleRequest,
    responses(
        (status = 200, description = "Pull request URL", body = PublishArticleResponse),
        (status = 400, description = "Invalid article ID, slug, or date; an occupied article path; a change to a published article path or to its date when frontmatter has one; no changes to publish; or more than 50 unregistered HTTP(S) CardLink hrefs", body = ErrorResponse),
        (status = 404, description = "Destination not found", body = ErrorResponse),
        (status = 409, description = "Remote file changed; fetch its current version before retrying", body = ErrorResponse),
        (status = 423, description = "Article publication is already running", body = ErrorResponse),
        (status = 422, description = "The article links to an image that is not stored", body = ErrorResponse),
        (status = 500, description = "Export failed, including a GitHub API or image upload failure", body = ErrorResponse),
        (status = 503, description = "Export publishing or, for an article with images, image publishing is not configured", body = ErrorResponse)
    )
)]
pub async fn publish_article(
    State(state): State<AppState>,
    Path((destination_id, article_id)): Path<(String, String)>,
    ApiJson(request): ApiJson<PublishArticleRequest>,
) -> Result<Json<PublishArticleResponse>, AppError> {
    let export = state.export.as_ref().ok_or(AppError::ExportUnavailable)?;
    let destination = find_destination(export.destinations(), &destination_id)?;
    let _publication_guard = if let Some(publication) = state.publication.as_ref() {
        let guard = publication.article_guard(&article_id).await;
        if publication
            .is_running(&article_id)
            .await
            .map_err(|error| AppError::Internal(error.to_string()))?
        {
            return Err(AppError::Client {
                status: StatusCode::LOCKED,
                message: "Article publication is already running".to_owned(),
            });
        }
        Some(guard)
    } else {
        None
    };
    // Rejected input must not make the draft's images public.
    validate_article_target(
        destination,
        &article_id,
        request.date.as_deref(),
        &request.slug,
    )
    .map_err(map_export_error)?;
    let article = ArticleContent {
        date: request.date,
        slug: request.slug,
        content: images::publish_draft_images(&state, request.content).await?,
        sha: request.sha,
    };
    let url = export
        .publish_article(
            destination,
            &article_id,
            &article,
            Arc::clone(&state.safe_fetch),
        )
        .await
        .map_err(map_export_error)?;

    Ok(Json(PublishArticleResponse { url }))
}

#[utoipa::path(
    post,
    path = "/export/{destination_id}/articles/{article_id}/publication",
    params(
        ("destination_id" = String, Path, description = "Configured export destination ID"),
        ("article_id" = String, Path, description = "Article ID")
    ),
    request_body = StartPublicationRequest,
    responses(
        (status = 202, description = "Publication accepted and continues in the background"),
        (status = 400, description = "Invalid slug, publication date, open pull request, article file, or frontmatter; or the target article path is occupied", body = ErrorResponse),
        (status = 404, description = "Destination not found", body = ErrorResponse),
        (status = 409, description = "The article file SHA differs from the version shown by the client", body = ErrorResponse),
        (status = 423, description = "Publication is already running for this article", body = ErrorResponse),
        (status = 500, description = "Publication could not be started", body = ErrorResponse),
        (status = 503, description = "Export publishing is not configured", body = ErrorResponse)
    )
)]
pub async fn start_article_publication(
    State(state): State<AppState>,
    Path((destination_id, article_id)): Path<(String, String)>,
    ApiJson(request): ApiJson<StartPublicationRequest>,
) -> Result<StatusCode, AppError> {
    let export = state.export.as_ref().ok_or(AppError::ExportUnavailable)?;
    let publication = state
        .publication
        .as_ref()
        .ok_or(AppError::ExportUnavailable)?;
    let destination = find_destination(export.destinations(), &destination_id)?;
    publication
        .start_publication(
            destination,
            &article_id,
            &request.slug,
            &request.published_at,
            &request.sha,
        )
        .await
        .map_err(map_publication_start_error)?;

    Ok(StatusCode::ACCEPTED)
}

fn find_destination<'a>(
    destinations: &'a [ExportDestination],
    id: &str,
) -> Result<&'a ExportDestination, AppError> {
    destinations
        .iter()
        .find(|destination| destination.id == id)
        .ok_or(AppError::NotFound)
}

fn to_destination_response(destination: &ExportDestination) -> DestinationResponse {
    DestinationResponse {
        id: destination.id.clone(),
        repository: destination.repository.clone(),
        base_branch: destination.base_branch.clone(),
        path_template: destination.path_template.clone(),
        article_url_template: destination.article_url_template.clone(),
        format: destination.format,
        frontmatter_template: destination.frontmatter_template.clone(),
        frontmatter_fields: destination
            .frontmatter_fields
            .iter()
            .map(|field| DestinationFrontmatterFieldResponse {
                key: field.key.clone(),
                label: field.label.clone(),
                field_type: field.field_type,
            })
            .collect(),
    }
}

fn map_export_error(error: ExportError) -> AppError {
    match error {
        ExportError::InvalidInput => AppError::Client {
            status: axum::http::StatusCode::BAD_REQUEST,
            message: "Invalid article ID, slug, or date".to_owned(),
        },
        ExportError::ArticlePathOccupied => AppError::Client {
            status: axum::http::StatusCode::BAD_REQUEST,
            message: "The requested article path already contains another file".to_owned(),
        },
        ExportError::PublishedArticleConflict { path, date } => {
            let message = match date {
                Some(date) => format!(
                    "Published article is at `{path}` with date `{date}`. Use that path and date to update it"
                ),
                None => format!("Published article is at `{path}`. Use that path to update it"),
            };
            AppError::Client {
                status: axum::http::StatusCode::BAD_REQUEST,
                message,
            }
        }
        ExportError::NoChanges => AppError::Client {
            status: axum::http::StatusCode::BAD_REQUEST,
            message: "There are no changes to publish".to_owned(),
        },
        ExportError::TooManyOgpHrefs => AppError::Client {
            status: axum::http::StatusCode::BAD_REQUEST,
            message: "Article contains more than 50 unregistered HTTP(S) CardLink hrefs".to_owned(),
        },
        ExportError::RemoteConflict => AppError::Client {
            status: axum::http::StatusCode::CONFLICT,
            message: "The remote file changed. Fetch its current version before publishing again."
                .to_owned(),
        },
        other => AppError::Internal(other.to_string()),
    }
}

fn map_publication_start_error(error: PublicationStartError) -> AppError {
    match error {
        PublicationStartError::Running => AppError::Client {
            status: StatusCode::LOCKED,
            message: "Article publication is already running".to_owned(),
        },
        PublicationStartError::InvalidInput => AppError::Client {
            status: StatusCode::BAD_REQUEST,
            message: "Invalid publication slug, date, article file, or frontmatter".to_owned(),
        },
        PublicationStartError::RemoteConflict => AppError::Client {
            status: StatusCode::CONFLICT,
            message:
                "The remote file changed. Fetch its current version before starting publication."
                    .to_owned(),
        },
        PublicationStartError::ArticlePathOccupied => AppError::Client {
            status: StatusCode::BAD_REQUEST,
            message: "The requested article path already contains another file".to_owned(),
        },
        error @ (PublicationStartError::State | PublicationStartError::GitHub(_)) => {
            AppError::Internal(error.to_string())
        }
    }
}

fn to_published_article_response(published: PublishedArticle) -> PublishedArticleResponse {
    PublishedArticleResponse {
        path: published.path,
        date: published.date,
    }
}
