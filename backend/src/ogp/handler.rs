use axum::{Json, extract::State};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{app::AppState, error::ApiJson, html, ogp::metadata, safe_fetch::SafeFetchError};

#[derive(Debug, Deserialize, Serialize, ToSchema)]
pub struct FetchOgpRequest {
    pub url: String,
}

#[derive(Debug, Serialize, ToSchema, PartialEq, Eq)]
pub struct OgpResponse {
    pub available: bool,
    #[schema(required = true)]
    pub final_url: Option<String>,
    #[schema(required = true)]
    pub title: Option<String>,
    #[schema(required = true)]
    pub description: Option<String>,
    #[schema(required = true)]
    pub image: Option<String>,
}

impl OgpResponse {
    pub(super) fn unavailable() -> Self {
        Self {
            available: false,
            final_url: None,
            title: None,
            description: None,
            image: None,
        }
    }
}

#[utoipa::path(
    post,
    path = "/ogp",
    request_body = FetchOgpRequest,
    responses(
        (status = 200, description = "Open Graph metadata or an unavailable result", body = OgpResponse),
        (status = 400, description = "Invalid request body", body = crate::error::ErrorResponse)
    )
)]
pub async fn fetch_ogp(
    State(state): State<AppState>,
    ApiJson(request): ApiJson<FetchOgpRequest>,
) -> Json<OgpResponse> {
    Json(fetch_metadata(state.safe_fetch.as_ref(), &request.url).await)
}

pub(crate) async fn fetch_metadata(
    safe_fetch: &dyn crate::safe_fetch::SafeFetchService,
    url: &str,
) -> OgpResponse {
    response_for_fetch(safe_fetch.fetch(url).await, url)
}

fn response_for_fetch(
    result: Result<crate::safe_fetch::FetchResponse, SafeFetchError>,
    request_url: &str,
) -> OgpResponse {
    match result {
        Ok(response) if html::is_html_content_type(response.content_type.as_deref()) => {
            let document = html::decode_html(&response.body, response.content_type.as_deref());
            let result = metadata::extract(&response.final_url, &document);
            let host = response.final_url.host_str().unwrap_or("unknown");
            if !result.available {
                tracing::warn!(host = %host, reason = "bot_challenge", "OGP page is unavailable");
            } else if result.image.is_none() {
                tracing::warn!(host = %host, reason = "image_missing", "OGP image is unavailable");
            }
            result
        }
        Ok(response) => {
            let host = response.final_url.host_str().unwrap_or("unknown");
            tracing::warn!(host = %host, reason = "not_html", "OGP page is unavailable");
            OgpResponse::unavailable()
        }
        Err(error) => {
            let host = reqwest::Url::parse(request_url)
                .ok()
                .and_then(|url| url.host_str().map(str::to_owned))
                .unwrap_or_else(|| "unknown".to_owned());
            tracing::warn!(host = %host, reason = error.code(), "OGP page is unavailable");
            OgpResponse::unavailable()
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::{Router, body::Body, http::Request};
    use encoding_rs::Encoding;
    use rstest::rstest;
    use serde_json::{Value, json};
    use tower::ServiceExt;

    use crate::{
        app::AppState,
        ogp::{FetchOgpRequest, OgpResponse, router},
        safe_fetch::{FetchResponse, SafeFetchError, SafeFetchFuture, SafeFetchService},
        test_support::LogBuffer,
    };

    use super::response_for_fetch;

    struct TestFetcher(Option<FetchResponse>);

    impl SafeFetchService for TestFetcher {
        fn fetch<'a>(&'a self, _url: &'a str) -> SafeFetchFuture<'a> {
            let response = self.0.clone().ok_or(SafeFetchError::DisallowedAddress);
            Box::pin(async move { response })
        }
    }

    fn test_state(response: Option<FetchResponse>) -> AppState {
        AppState {
            export: None,
            image_publisher: None,
            database: None,
            sync: None,
            file_sync: None,
            safe_fetch: Arc::new(TestFetcher(response)),
        }
    }

    async fn post_ogp(
        state: AppState,
        url: &str,
    ) -> Result<(u16, Value), Box<dyn std::error::Error>> {
        let api: Router = router().split_for_parts().0.with_state(state);
        let response = api
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/ogp")
                    .header("content-type", "application/json")
                    .body(Body::from(serde_json::to_vec(&FetchOgpRequest {
                        url: url.to_owned(),
                    })?))?,
            )
            .await?;
        let status = response.status().as_u16();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX).await?;
        Ok((status, serde_json::from_slice(&bytes)?))
    }

    #[tokio::test]
    async fn returns_an_unavailable_result_for_a_disallowed_address()
    -> Result<(), Box<dyn std::error::Error>> {
        let state = test_state(None);

        let actual = post_ogp(state, "http://127.0.0.1/article").await?;

        assert_eq!(
            actual,
            (
                200,
                json!({
                    "available": false,
                    "final_url": null,
                    "title": null,
                    "description": null,
                    "image": null
                })
            )
        );
        Ok(())
    }

    #[tokio::test]
    async fn returns_extracted_metadata_from_the_api() -> Result<(), Box<dyn std::error::Error>> {
        let state = test_state(Some(FetchResponse {
            final_url: reqwest::Url::parse("http://site.test/article")?,
            body: br#"<meta property="og:title" content="Card title"><meta property="og:image" content="/card.png">"#.to_vec(),
            content_type: Some("text/html".to_owned()),
        }));

        let actual = post_ogp(state, "http://site.test/article").await?;

        assert_eq!(
            actual,
            (
                200,
                json!({
                    "available": true,
                    "final_url": "http://site.test/article",
                    "title": "Card title",
                    "description": null,
                    "image": "http://site.test/card.png"
                })
            )
        );
        Ok(())
    }

    #[rstest]
    #[case::content_type_charset(
        "Shift_JIS",
        Some("text/html; charset=Shift_JIS"),
        "<meta charset=\"EUC-JP\">"
    )]
    #[case::meta_charset("EUC-JP", Some("text/html"), "<meta charset=\"EUC-JP\">")]
    #[case::legacy_meta_http_equiv(
        "Shift_JIS",
        Some("text/html"),
        "<meta http-equiv=\"Content-Type\" content=\"text/html; charset=Shift_JIS\">"
    )]
    #[test_attr(tokio::test)]
    async fn decodes_legacy_html_charsets(
        #[case] label: &str,
        #[case] content_type: Option<&str>,
        #[case] charset_meta: &str,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let html = format!("{charset_meta}<meta property=\"og:title\" content=\"日本語の記事\">");
        let encoding = Encoding::for_label(label.as_bytes()).ok_or("unknown charset")?;
        let body = encoding.encode(&html).0.into_owned();
        let state = test_state(Some(FetchResponse {
            final_url: reqwest::Url::parse("http://site.test/article")?,
            body,
            content_type: content_type.map(str::to_owned),
        }));

        let actual = post_ogp(state, "http://site.test/article").await?;

        assert_eq!(
            actual,
            (
                200,
                json!({
                    "available": true,
                    "final_url": "http://site.test/article",
                    "title": "日本語の記事",
                    "description": null,
                    "image": null
                })
            )
        );
        Ok(())
    }

    #[tokio::test]
    async fn prefers_a_byte_order_mark_over_the_response_charset()
    -> Result<(), Box<dyn std::error::Error>> {
        let mut body = vec![0xef, 0xbb, 0xbf];
        body.extend_from_slice(b"<meta property=\"og:title\" content=\"");
        body.extend_from_slice("日本語の記事".as_bytes());
        body.extend_from_slice(b"\">");
        let state = test_state(Some(FetchResponse {
            final_url: reqwest::Url::parse("http://site.test/article")?,
            body,
            content_type: Some("text/html; charset=Shift_JIS".to_owned()),
        }));

        let actual = post_ogp(state, "http://site.test/article").await?;

        assert_eq!(
            actual,
            (
                200,
                json!({
                    "available": true,
                    "final_url": "http://site.test/article",
                    "title": "日本語の記事",
                    "description": null,
                    "image": null
                })
            )
        );
        Ok(())
    }

    #[rstest]
    #[case::image("image/png")]
    #[case::pdf("application/pdf")]
    #[test_attr(tokio::test)]
    async fn returns_unavailable_for_non_html_content(
        #[case] content_type: &str,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let state = test_state(Some(FetchResponse {
            final_url: reqwest::Url::parse("http://site.test/article")?,
            body: b"not HTML".to_vec(),
            content_type: Some(content_type.to_owned()),
        }));

        let actual = post_ogp(state, "http://site.test/article").await?;

        assert_eq!(
            actual,
            (
                200,
                json!({
                    "available": false,
                    "final_url": null,
                    "title": null,
                    "description": null,
                    "image": null
                })
            )
        );
        Ok(())
    }

    #[rstest]
    #[case::not_html(
        "https://requested.invalid/private/fake?token=hidden",
        Some("https://resolved.invalid/redirected/fake?token=hidden"),
        Some("application/pdf"),
        "not HTML",
        false,
        OgpResponse {
            available: false,
            final_url: None,
            title: None,
            description: None,
            image: None,
        },
        "OGP page is unavailable host=resolved.invalid reason=\"not_html\"\n"
    )]
    #[case::bot_challenge(
        "https://amazon.zz/items/fake?token=hidden",
        Some("https://www.amazon.zz/items/fake?token=hidden"),
        Some("text/html"),
        "<form action=\"/errors/validateCaptcha\"></form>",
        false,
        OgpResponse {
            available: false,
            final_url: None,
            title: None,
            description: None,
            image: None,
        },
        "OGP page is unavailable host=www.amazon.zz reason=\"bot_challenge\"\n"
    )]
    #[case::image_missing(
        "https://site.invalid/posts/fake?token=hidden",
        Some("https://site.invalid/posts/fake?token=hidden"),
        Some("text/html"),
        "<html><head><title>Fictional Page</title></head></html>",
        false,
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/posts/fake?token=hidden".to_owned()),
            title: Some("Fictional Page".to_owned()),
            description: None,
            image: None,
        },
        "OGP image is unavailable host=site.invalid reason=\"image_missing\"\n"
    )]
    #[case::fetch_error(
        "https://fetch.invalid/private/fake?token=hidden",
        None,
        None,
        "",
        true,
        OgpResponse {
            available: false,
            final_url: None,
            title: None,
            description: None,
            image: None,
        },
        "OGP page is unavailable host=fetch.invalid reason=\"disallowed_address\"\n"
    )]
    fn logs_unavailable_reasons_without_url_path_or_query(
        #[case] request_url: &str,
        #[case] response_url: Option<&str>,
        #[case] content_type: Option<&str>,
        #[case] body: &str,
        #[case] fetch_error: bool,
        #[case] expected_response: OgpResponse,
        #[case] expected_log: &str,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let _second_dispatcher =
            tracing::Dispatch::new(tracing::subscriber::NoSubscriber::default());
        let logs = LogBuffer::default();
        let subscriber = tracing_subscriber::fmt()
            .with_writer(logs.clone())
            .without_time()
            .with_ansi(false)
            .with_level(false)
            .with_target(false)
            .finish();
        let result = if fetch_error {
            Err(SafeFetchError::DisallowedAddress)
        } else {
            Ok(FetchResponse {
                final_url: reqwest::Url::parse(response_url.ok_or("missing response URL")?)?,
                body: body.as_bytes().to_vec(),
                content_type: content_type.map(str::to_owned),
            })
        };

        let actual = tracing::subscriber::with_default(subscriber, || {
            response_for_fetch(result, request_url)
        });

        assert_eq!(
            (actual, logs.contents()),
            (expected_response, expected_log.to_owned())
        );
        Ok(())
    }
}
