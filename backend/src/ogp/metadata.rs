use reqwest::Url;
use scraper::{Html, Selector};
use serde_json::Value;

use crate::ogp::OgpResponse;

const SUBJECT_TYPES: [&str; 11] = [
    "Product",
    "ProductGroup",
    "Book",
    "Article",
    "NewsArticle",
    "BlogPosting",
    "Recipe",
    "Movie",
    "VideoGame",
    "SoftwareApplication",
    "Event",
];

pub(super) fn extract(final_url: &Url, html: &str) -> OgpResponse {
    let document = Html::parse_document(html);
    if is_amazon_bot_challenge(final_url, &document) {
        return OgpResponse::unavailable();
    }

    let json_ld = json_ld_values(&document);
    let amazon_landing_image = is_amazon_retail_url(final_url)
        .then(|| landing_image_element(&document))
        .flatten();
    let title = meta_content(&document, &["property"], &["og:title"])
        .or_else(|| meta_content(&document, &["name", "property"], &["twitter:title"]))
        .or_else(|| element_text(&document, "title"));
    let description = meta_content(&document, &["property"], &["og:description"])
        .or_else(|| {
            amazon_landing_image
                .is_none()
                .then(|| meta_content(&document, &["name"], &["description"]))
                .flatten()
        })
        .or_else(|| meta_content(&document, &["name", "property"], &["twitter:description"]))
        .or_else(|| json_ld_description(&json_ld));
    let image = meta_contents(
        &document,
        &["property"],
        &["og:image", "og:image:url", "og:image:secure_url"],
    )
    .into_iter()
    .chain(meta_contents(
        &document,
        &["name", "property"],
        &["twitter:image", "twitter:image:src"],
    ))
    .find_map(|candidate| absolute_http_url(final_url, &candidate))
    .or_else(|| json_ld_image(final_url, &json_ld))
    .or_else(|| {
        amazon_landing_image.and_then(|element| {
            element
                .value()
                .attr("src")
                .and_then(|candidate| absolute_http_url(final_url, candidate))
                .or_else(|| {
                    element
                        .value()
                        .attr("data-old-hires")
                        .and_then(|candidate| absolute_http_url(final_url, candidate))
                })
        })
    });

    OgpResponse {
        available: true,
        final_url: Some(final_url.to_string()),
        title,
        description,
        image,
    }
}

fn meta_content(document: &Html, attributes: &[&str], expected: &[&str]) -> Option<String> {
    meta_contents(document, attributes, expected)
        .into_iter()
        .next()
}

fn meta_contents(document: &Html, attributes: &[&str], expected: &[&str]) -> Vec<String> {
    let Some(selector) = Selector::parse("meta").ok() else {
        return Vec::new();
    };

    expected
        .iter()
        .flat_map(|expected| {
            document.select(&selector).filter_map(move |element| {
                let value = element.value();
                let matches = attributes.iter().any(|attribute| {
                    value.attr(attribute).is_some_and(|attribute_value| {
                        attribute_value.eq_ignore_ascii_case(expected)
                    })
                });
                matches
                    .then(|| value.attr("content"))
                    .flatten()
                    .map(str::trim)
                    .filter(|content| !content.is_empty())
                    .map(str::to_owned)
            })
        })
        .collect()
}

fn element_text(document: &Html, selector: &str) -> Option<String> {
    let selector = Selector::parse(selector).ok()?;
    document
        .select(&selector)
        .next()
        .map(|element| element.text().collect::<String>())
        .map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty())
}

fn absolute_http_url(final_url: &Url, candidate: &str) -> Option<String> {
    let candidate = candidate.trim();
    if candidate.is_empty() {
        return None;
    }

    let url = final_url.join(candidate).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.to_string())
}

fn json_ld_values(document: &Html) -> Vec<Value> {
    let Ok(selector) = Selector::parse("script") else {
        return Vec::new();
    };
    let mut nodes = Vec::new();

    for script in document.select(&selector) {
        if !script.value().attr("type").is_some_and(|script_type| {
            script_type
                .trim()
                .eq_ignore_ascii_case("application/ld+json")
        }) {
            continue;
        }

        let text = script.text().collect::<String>();
        let Ok(value) = serde_json::from_str::<Value>(&text) else {
            continue;
        };
        nodes.push(value);
    }

    nodes
}

fn json_ld_objects(values: &[Value]) -> Vec<&Value> {
    fn append<'a>(value: &'a Value, objects: &mut Vec<&'a Value>) {
        match value {
            Value::Array(values) => values.iter().for_each(|value| append(value, objects)),
            Value::Object(_) => {
                objects.push(value);
                if let Some(graph) = value.get("@graph") {
                    append(graph, objects);
                }
            }
            _ => {}
        }
    }

    let mut objects = Vec::new();
    values.iter().for_each(|value| append(value, &mut objects));
    objects
}

fn json_ld_description(values: &[Value]) -> Option<String> {
    json_ld_objects(values).into_iter().find_map(|node| {
        is_subject(node)
            .then(|| node.get("description").and_then(Value::as_str))
            .flatten()
            .map(str::trim)
            .filter(|description| !description.is_empty())
            .map(str::to_owned)
    })
}

fn json_ld_image(final_url: &Url, values: &[Value]) -> Option<String> {
    for node in json_ld_objects(values)
        .into_iter()
        .filter(|node| is_subject(node))
    {
        let Some(image) = node.get("image") else {
            continue;
        };
        let mut candidates = Vec::new();
        append_image_candidates(image, &mut candidates);
        if let Some(image) = candidates
            .into_iter()
            .find_map(|candidate| absolute_http_url(final_url, &candidate))
        {
            return Some(image);
        }
    }
    None
}

fn append_image_candidates(value: &Value, candidates: &mut Vec<String>) {
    match value {
        Value::String(candidate) => candidates.push(candidate.clone()),
        Value::Array(values) => values
            .iter()
            .for_each(|value| append_image_candidates(value, candidates)),
        Value::Object(_) => {
            for key in ["url", "contentUrl"] {
                if let Some(value) = value.get(key) {
                    append_image_candidates(value, candidates);
                }
            }
        }
        _ => {}
    }
}

fn is_subject(node: &Value) -> bool {
    let Some(types) = node.get("@type") else {
        return false;
    };
    match types {
        Value::String(value) => is_subject_type(value),
        Value::Array(values) => values.iter().filter_map(Value::as_str).any(is_subject_type),
        _ => false,
    }
}

fn is_subject_type(value: &str) -> bool {
    let name = value
        .trim_end_matches('/')
        .rsplit(['/', '#', ':'])
        .next()
        .unwrap_or(value);
    SUBJECT_TYPES.contains(&name)
}

fn is_amazon_retail_url(url: &Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.strip_prefix("www.").unwrap_or(host);
    let Some(suffix) = host.strip_prefix("amazon.") else {
        return false;
    };
    let labels = suffix.split('.').collect::<Vec<_>>();

    match labels.as_slice() {
        [tld] => *tld == "com" || is_country_code(tld),
        [region, country] => matches!(*region, "co" | "com") && is_country_code(country),
        _ => false,
    }
}

fn is_country_code(value: &str) -> bool {
    value.len() == 2 && value.bytes().all(|byte| byte.is_ascii_lowercase())
}

fn landing_image_element(document: &Html) -> Option<scraper::ElementRef<'_>> {
    let selector = Selector::parse("#landingImage").ok()?;
    document.select(&selector).next()
}

fn is_amazon_bot_challenge(final_url: &Url, document: &Html) -> bool {
    if !is_amazon_retail_url(final_url) {
        return false;
    }
    let Ok(selector) = Selector::parse("form[action]") else {
        return false;
    };

    document.select(&selector).any(|form| {
        let Some(action) = form.value().attr("action") else {
            return false;
        };
        let Ok(action_url) = final_url.join(action) else {
            return false;
        };
        is_amazon_retail_url(&action_url)
            && matches!(
                action_url.path(),
                "/errors_page/validateCaptcha" | "/errors/validateCaptcha"
            )
    })
}

#[cfg(test)]
mod tests {
    use indoc::indoc;
    use reqwest::Url;
    use rstest::rstest;

    use super::extract;
    use crate::ogp::OgpResponse;

    #[rstest]
    #[case::open_graph_values_keep_their_existing_priority(
        "https://site.invalid/posts/one",
        indoc! {r#"
            <html><head>
              <meta property="og:title" content="A page title">
              <meta name="twitter:title" content="A fallback title">
              <meta property="og:description" content="A page description">
              <meta name="description" content="A fallback description">
              <meta property="og:image" content="../images/card.png">
              <meta property="og:image:url" content="https://cdn.invalid/alternate-card.png">
              <meta name="twitter:image" content="https://cdn.invalid/fallback.png">
              <title>Document title</title>
              <script type="application/ld+json">{"@type":"Product","description":"Structured description","image":"https://cdn.invalid/structured.png"}</script>
            </head></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/posts/one".to_owned()),
            title: Some("A page title".to_owned()),
            description: Some("A page description".to_owned()),
            image: Some("https://site.invalid/images/card.png".to_owned()),
        }
    )]
    #[case::twitter_name_metadata_fills_missing_fields(
        "https://site.invalid/posts/one",
        indoc! {r#"
            <html><head>
              <meta property="og:title" content="  ">
              <meta property="og:description" content="">
              <meta property="og:image" content="">
              <meta name="description" content=" ">
              <meta name="twitter:title" content="Twitter title">
              <meta name="twitter:description" content="Twitter description">
              <meta name="twitter:image" content="/twitter-card.png">
              <title>Document title</title>
            </head></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/posts/one".to_owned()),
            title: Some("Twitter title".to_owned()),
            description: Some("Twitter description".to_owned()),
            image: Some("https://site.invalid/twitter-card.png".to_owned()),
        }
    )]
    #[case::twitter_property_metadata_and_aliases_are_supported(
        "https://site.invalid/posts/one",
        indoc! {r#"
            <html><head>
              <meta property="twitter:title" content="Twitter property title">
              <meta property="twitter:description" content="Twitter property description">
              <meta property="twitter:image:src" content="//cdn.invalid/twitter-card.png">
            </head></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/posts/one".to_owned()),
            title: Some("Twitter property title".to_owned()),
            description: Some("Twitter property description".to_owned()),
            image: Some("https://cdn.invalid/twitter-card.png".to_owned()),
        }
    )]
    #[case::twitter_metadata_precedes_json_ld_when_other_description_sources_are_missing(
        "https://site.invalid/posts/one",
        indoc! {r#"
            <html><head>
              <meta name="twitter:description" content="Twitter description wins">
              <meta name="twitter:image" content="https://cdn.invalid/twitter-card.png">
              <script type="application/ld+json">
                {"@type":"Article","description":"Structured description loses","image":"https://cdn.invalid/structured.png"}
              </script>
            </head></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/posts/one".to_owned()),
            title: None,
            description: Some("Twitter description wins".to_owned()),
            image: Some("https://cdn.invalid/twitter-card.png".to_owned()),
        }
    )]
    #[case::document_title_and_meta_description_precede_later_fallbacks(
        "https://site.invalid/posts/one",
        indoc! {r#"
            <html><head>
              <meta name="description" content="Plain description">
              <meta name="twitter:description" content="Twitter description">
              <title>Document title</title>
              <script type="application/ld+json">{"@type":"Article","description":"Structured description"}</script>
            </head></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/posts/one".to_owned()),
            title: Some("Document title".to_owned()),
            description: Some("Plain description".to_owned()),
            image: None,
        }
    )]
    #[case::json_ld_object_and_full_type_url_are_supported(
        "https://site.invalid/books/sample",
        indoc! {r#"
            <html><head>
              <script type="application/ld+json">
                {"@type":"https://vocab.invalid/Book","description":"A structured book description","image":"/books/cover.png"}
              </script>
            </head></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/books/sample".to_owned()),
            title: None,
            description: Some("A structured book description".to_owned()),
            image: Some("https://site.invalid/books/cover.png".to_owned()),
        }
    )]
    #[case::json_ld_graph_and_type_array_are_supported(
        "https://site.invalid/items/sample",
        indoc! {r#"
            <html><head>
              <script type="application/ld+json">
                {"@context":"https://vocab.invalid","@graph":[{"@type":["Thing","Product"],"description":"A structured item description","image":{"contentUrl":"/items/cover.png"}}]}
              </script>
            </head></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/items/sample".to_owned()),
            title: None,
            description: Some("A structured item description".to_owned()),
            image: Some("https://site.invalid/items/cover.png".to_owned()),
        }
    )]
    #[case::json_ld_top_level_array_and_image_object_array_are_supported(
        "https://site.invalid/items/sample",
        indoc! {r#"
            <html><head>
              <script type="application/ld+json">
                [
                  {"@type":"Organization","image":"https://cdn.invalid/organization.png"},
                  {"@type":"ProductGroup","description":"A grouped item","image":[{"url":"data:image/png;base64,abc"},{"url":"mailto:image@invalid"},{"contentUrl":"https://cdn.invalid/group.png"}]}
                ]
              </script>
            </head></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/items/sample".to_owned()),
            title: None,
            description: Some("A grouped item".to_owned()),
            image: Some("https://cdn.invalid/group.png".to_owned()),
        }
    )]
    #[case::json_ld_image_object_url_is_used(
        "https://site.invalid/items/sample",
        indoc! {r#"
            <html><head>
              <script type="application/ld+json">
                {"@type":"Product","image":{"url":"https://cdn.invalid/fictional-product.png"}}
              </script>
            </head></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/items/sample".to_owned()),
            title: None,
            description: None,
            image: Some("https://cdn.invalid/fictional-product.png".to_owned()),
        }
    )]
    #[case::malformed_json_ld_does_not_block_later_blocks(
        "https://site.invalid/posts/sample",
        indoc! {r#"
            <html><head>
              <script type="application/ld+json">{"@type":</script>
              <script type="application/ld+json">{"@type":"BlogPosting","description":"A valid description","image":["data:image/png;base64,abc","/posts/card.png"]}</script>
            </head></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/posts/sample".to_owned()),
            title: None,
            description: Some("A valid description".to_owned()),
            image: Some("https://site.invalid/posts/card.png".to_owned()),
        }
    )]
    #[case::unrelated_json_ld_types_do_not_supply_metadata(
        "https://site.invalid/posts/sample",
        indoc! {r#"
            <html><head>
              <script type="application/ld+json">
                {"@graph":[{"@type":"Organization","description":"An unrelated description","image":"https://cdn.invalid/logo.png"},{"@type":"WebSite","description":"Another unrelated description","image":"https://cdn.invalid/site.png"}]}
              </script>
            </head></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/posts/sample".to_owned()),
            title: None,
            description: None,
            image: None,
        }
    )]
    #[case::open_graph_image_aliases_skip_invalid_values(
        "https://site.invalid/posts/sample",
        indoc! {r#"
            <html><head>
              <meta property="og:image" content="data:image/png;base64,abc">
              <meta property="og:image:url" content="mailto:image@invalid">
              <meta property="og:image:secure_url" content="/posts/secure.png">
              <meta name="twitter:image" content="https://cdn.invalid/twitter.png">
            </head></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/posts/sample".to_owned()),
            title: None,
            description: None,
            image: Some("https://site.invalid/posts/secure.png".to_owned()),
        }
    )]
    #[case::open_graph_image_url_alias_is_used(
        "https://site.invalid/posts/sample",
        indoc! {r#"
            <html><head>
              <meta property="og:image" content="data:image/png;base64,abc">
              <meta property="og:image:url" content="https://cdn.invalid/fictional-og-image.png">
              <meta property="og:image:secure_url" content="https://cdn.invalid/fictional-secure-image.png">
              <meta name="twitter:image" content="https://cdn.invalid/twitter.png">
            </head></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/posts/sample".to_owned()),
            title: None,
            description: None,
            image: Some("https://cdn.invalid/fictional-og-image.png".to_owned()),
        }
    )]
    #[case::json_ld_image_precedes_amazon_product_image(
        "https://www.amazon.zz/items/fake-item",
        indoc! {r#"
            <html><head>
              <script type="application/ld+json">{"@type":"Product","image":"https://cdn.invalid/structured.png"}</script>
            </head><body><img id="landingImage" src="https://images.invalid/product.png"></body></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://www.amazon.zz/items/fake-item".to_owned()),
            title: None,
            description: None,
            image: Some("https://cdn.invalid/structured.png".to_owned()),
        }
    )]
    #[case::amazon_uses_old_hires_when_landing_image_src_is_not_http(
        "https://www.amazon.co.zz/items/fake-book",
        indoc! {r#"
            <html><head>
              <meta name="description" content="Generic delivery text">
              <meta name="twitter:description" content="A fallback product description">
            </head><body>
              <img id="landingImage" src="data:image/gif;base64,abc" data-old-hires="https://images.invalid/fake-cover.png">
            </body></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://www.amazon.co.zz/items/fake-book".to_owned()),
            title: None,
            description: Some("A fallback product description".to_owned()),
            image: Some("https://images.invalid/fake-cover.png".to_owned()),
        }
    )]
    #[case::amazon_product_page_ignores_meta_description_without_other_description(
        "https://www.amazon.co.zz/items/fake-book",
        indoc! {r#"
            <html><head>
              <title>Fictional Book Name</title>
              <meta name="description" content="Fictional Book Name">
            </head><body>
              <img id="landingImage" src="https://images.invalid/fictional-cover.png">
            </body></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://www.amazon.co.zz/items/fake-book".to_owned()),
            title: Some("Fictional Book Name".to_owned()),
            description: None,
            image: Some("https://images.invalid/fictional-cover.png".to_owned()),
        }
    )]
    #[case::amazon_uses_src_before_old_hires_and_keeps_open_graph_description(
        "https://www.amazon.com.zz/items/fake-item",
        indoc! {r#"
            <html><head>
              <meta property="og:description" content="A useful product description">
              <meta name="description" content="Generic delivery text">
            </head><body>
              <img id="landingImage" src="/images/current.png" data-old-hires="https://images.invalid/large.png">
            </body></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://www.amazon.com.zz/items/fake-item".to_owned()),
            title: None,
            description: Some("A useful product description".to_owned()),
            image: Some("https://www.amazon.com.zz/images/current.png".to_owned()),
        }
    )]
    #[case::amazon_challenge_is_unavailable(
        "https://amazon.co.zz/items/fake-item",
        indoc! {r#"
            <html><head><title>Retail Store</title></head><body>
              <form action="https://www.amazon.co.zz/errors_page/validateCaptcha"><input name="answer"></form>
            </body></html>
        "#},
        OgpResponse {
            available: false,
            final_url: None,
            title: None,
            description: None,
            image: None,
        }
    )]
    #[case::amazon_alternate_challenge_path_is_unavailable(
        "https://amazon.zz/items/fake-item",
        indoc! {r#"
            <html><body><form action="/errors/validateCaptcha"><input name="answer"></form></body></html>
        "#},
        OgpResponse {
            available: false,
            final_url: None,
            title: None,
            description: None,
            image: None,
        }
    )]
    #[case::lookalike_domain_does_not_use_amazon_image(
        "https://amazon.zz.attacker.invalid/items/fake-item",
        indoc! {r#"
            <html><body><img id="landingImage" src="https://images.invalid/unrelated.png"></body></html>
        "#},
        OgpResponse {
            available: true,
            final_url: Some("https://amazon.zz.attacker.invalid/items/fake-item".to_owned()),
            title: None,
            description: None,
            image: None,
        }
    )]
    #[case::empty_metadata(
        "https://site.invalid/posts/one",
        "<html><head></head></html>",
        OgpResponse {
            available: true,
            final_url: Some("https://site.invalid/posts/one".to_owned()),
            title: None,
            description: None,
            image: None,
        }
    )]
    fn extracts_metadata_and_fallbacks(
        #[case] final_url: &str,
        #[case] html: &str,
        #[case] expected: OgpResponse,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let final_url = Url::parse(final_url)?;

        assert_eq!(extract(&final_url, html), expected);
        Ok(())
    }
}
