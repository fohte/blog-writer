use utoipa_axum::{router::OpenApiRouter, routes};

use crate::{
    app::AppState,
    export::handler::{
        __path_get_article_file, __path_get_article_preview, __path_list_article_pulls,
        __path_list_destinations, __path_list_frontmatter_field_images, __path_publish_article,
        __path_start_article_publication, get_article_file, get_article_preview,
        list_article_pulls, list_destinations, list_frontmatter_field_images, publish_article,
        start_article_publication,
    },
};

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_destinations))
        .routes(routes!(list_article_pulls))
        .routes(routes!(list_frontmatter_field_images))
        .routes(routes!(get_article_file))
        .routes(routes!(get_article_preview))
        .routes(routes!(publish_article))
        .routes(routes!(start_article_publication))
}
