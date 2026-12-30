use std::{collections::HashMap, sync::Arc};

use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::Url;
use tokio::task::JoinSet;

use crate::{
    config::ExportDestination,
    ogp::{self, OgpResponse},
    safe_fetch::SafeFetchService,
};

use super::{ExportError, ExportService, PutContentsRequest};

mod card_link_scan;
pub(super) use card_link_scan::card_links;

const MAX_CONCURRENT_OGP_FETCHES: usize = 4;
const MAX_OGP_HREFS_PER_ARTICLE: usize = 50;

#[derive(Debug, Default, Eq, PartialEq)]
struct CardLinkOverrides {
    title: Option<String>,
    description: Option<String>,
    image: Option<String>,
}

impl CardLinkOverrides {
    fn is_empty(&self) -> bool {
        self.title.is_none() && self.description.is_none() && self.image.is_none()
    }
}

#[derive(Debug, Eq, PartialEq)]
pub(super) struct CardLink {
    href: String,
    overrides: CardLinkOverrides,
}

#[derive(Debug, Eq, PartialEq)]
struct OgpEntriesPlan {
    entries: serde_json::Map<String, serde_json::Value>,
    missing_hrefs: Vec<String>,
    overrides: HashMap<String, CardLinkOverrides>,
}

pub(super) struct PreparedOgpJson {
    path: String,
    sha: Option<String>,
    entries: serde_json::Map<String, serde_json::Value>,
    missing_hrefs: Vec<String>,
    overrides: HashMap<String, CardLinkOverrides>,
}

impl ExportService {
    pub(super) async fn prepare_ogp_json(
        &self,
        destination: &ExportDestination,
        json_path: &str,
        reference: &str,
        card_links: Vec<CardLink>,
        token: &str,
    ) -> Result<Option<PreparedOgpJson>, ExportError> {
        let remote_file = self
            .get_contents_file(destination, json_path, reference, token)
            .await?;
        let entries = match remote_file.as_ref() {
            Some(file) => {
                serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&file.content)
                    .map_err(|_| ExportError::InvalidResponse)?
            }
            None => serde_json::Map::new(),
        };

        let Some(plan) = prepare_ogp_entries(entries, card_links)? else {
            return Ok(None);
        };

        Ok(Some(PreparedOgpJson {
            path: json_path.to_owned(),
            sha: remote_file.map(|file| file.sha),
            entries: plan.entries,
            missing_hrefs: plan.missing_hrefs,
            overrides: plan.overrides,
        }))
    }

    pub(super) async fn commit_ogp_json(
        &self,
        destination: &ExportDestination,
        branch: &str,
        token: &str,
        mut prepared: PreparedOgpJson,
        safe_fetch: Arc<dyn SafeFetchService>,
    ) -> Result<(), ExportError> {
        for (href, value) in fetch_ogp_entries(&prepared.missing_hrefs, safe_fetch).await? {
            prepared.entries.insert(href, value);
        }
        apply_card_link_overrides(&mut prepared.entries, &prepared.overrides);

        let mut content = serde_json::to_string_pretty(&prepared.entries)
            .map_err(|_| ExportError::InvalidResponse)?;
        content.push('\n');
        self.put_raw_contents(
            destination,
            &prepared.path,
            PutContentsRequest {
                message: format!("Update {}", prepared.path),
                content: STANDARD.encode(content.as_bytes()),
                branch,
                sha: prepared.sha.as_deref(),
            },
            token,
        )
        .await
    }
}

fn prepare_ogp_entries(
    mut entries: serde_json::Map<String, serde_json::Value>,
    card_links: Vec<CardLink>,
) -> Result<Option<OgpEntriesPlan>, ExportError> {
    let mut hrefs = Vec::with_capacity(card_links.len());
    let mut overrides = HashMap::new();
    for card_link in card_links {
        hrefs.push(card_link.href.clone());
        if !card_link.overrides.is_empty() {
            overrides.insert(card_link.href, card_link.overrides);
        }
    }

    let missing_hrefs: Vec<_> = hrefs
        .into_iter()
        .filter(|href| !entries.contains_key(href))
        .collect();
    if missing_hrefs.len() > MAX_OGP_HREFS_PER_ARTICLE {
        return Err(ExportError::TooManyOgpHrefs);
    }

    let overrides_changed_entries = apply_card_link_overrides(&mut entries, &overrides);
    if missing_hrefs.is_empty() && !overrides_changed_entries {
        return Ok(None);
    }

    Ok(Some(OgpEntriesPlan {
        entries,
        missing_hrefs,
        overrides,
    }))
}

async fn fetch_ogp_entries(
    hrefs: &[String],
    safe_fetch: Arc<dyn SafeFetchService>,
) -> Result<Vec<(String, serde_json::Value)>, ExportError> {
    let mut pending = hrefs.iter().enumerate();
    let mut fetches = JoinSet::new();
    for _ in 0..MAX_CONCURRENT_OGP_FETCHES {
        let Some((index, href)) = pending.next() else {
            break;
        };
        spawn_ogp_fetch(&mut fetches, Arc::clone(&safe_fetch), index, href.clone());
    }

    let mut results = Vec::with_capacity(hrefs.len());
    while let Some(result) = fetches.join_next().await {
        let result = result.map_err(|_| ExportError::OgpFetchTask)?;
        results.push(result);
        if let Some((index, href)) = pending.next() {
            spawn_ogp_fetch(&mut fetches, Arc::clone(&safe_fetch), index, href.clone());
        }
    }
    results.sort_by_key(|(index, _, _)| *index);

    let entries = results
        .into_iter()
        .map(|(_, href, metadata)| {
            let value = if metadata.available {
                serde_json::json!({
                    "title": metadata.title.unwrap_or_default(),
                    "description": metadata.description.unwrap_or_default(),
                    "image": metadata.image.unwrap_or_default(),
                })
            } else {
                tracing::warn!(href = %href, "OGP metadata is unavailable");
                serde_json::json!({ "title": "", "description": "", "image": "" })
            };
            (href, value)
        })
        .collect();
    Ok(entries)
}

fn spawn_ogp_fetch(
    fetches: &mut JoinSet<(usize, String, OgpResponse)>,
    safe_fetch: Arc<dyn SafeFetchService>,
    index: usize,
    href: String,
) {
    fetches.spawn(async move {
        let metadata = ogp::fetch_metadata(safe_fetch.as_ref(), &href).await;
        (index, href, metadata)
    });
}

fn card_link_overrides(attributes: &str) -> CardLinkOverrides {
    CardLinkOverrides {
        title: decoded_non_empty_attribute(attributes, "title"),
        description: decoded_non_empty_attribute(attributes, "description"),
        image: decoded_non_empty_attribute(attributes, "image").and_then(|image| {
            if is_http_url(&image) {
                Some(image)
            } else {
                tracing::warn!(image = %image, "CardLink image is not an absolute HTTP URL");
                None
            }
        }),
    }
}

fn decoded_non_empty_attribute(attributes: &str, name: &str) -> Option<String> {
    quoted_attribute(attributes, name)
        .map(|value| decode_attribute_entities(&value))
        .filter(|value| !value.is_empty())
}

fn decode_attribute_entities(value: &str) -> String {
    value
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn merge_first_value(target: &mut Option<String>, value: Option<String>) {
    if target.is_none() {
        *target = value;
    }
}

fn apply_card_link_overrides(
    entries: &mut serde_json::Map<String, serde_json::Value>,
    overrides: &HashMap<String, CardLinkOverrides>,
) -> bool {
    let before = entries.clone();
    for (href, fields) in overrides {
        let Some(entry) = entries.get_mut(href) else {
            continue;
        };
        if !entry.is_object() {
            *entry = serde_json::json!({});
        }
        let Some(object) = entry.as_object_mut() else {
            continue;
        };
        for (field, value) in [
            ("title", fields.title.as_ref()),
            ("description", fields.description.as_ref()),
            ("image", fields.image.as_ref()),
        ] {
            if let Some(value) = value {
                object.insert(field.to_owned(), serde_json::Value::String(value.clone()));
            }
        }
    }
    *entries != before
}

fn is_http_url(href: &str) -> bool {
    Url::parse(href).is_ok_and(|url| matches!(url.scheme(), "http" | "https"))
}

fn quoted_attribute(attributes: &str, expected_name: &str) -> Option<String> {
    let bytes = attributes.as_bytes();
    let mut cursor = 0;
    while cursor < bytes.len() {
        while cursor < bytes.len() && (bytes[cursor].is_ascii_whitespace() || bytes[cursor] == b'/')
        {
            cursor += 1;
        }
        let name_start = cursor;
        while cursor < bytes.len()
            && !bytes[cursor].is_ascii_whitespace()
            && !matches!(bytes[cursor], b'=' | b'/' | b'>')
        {
            cursor += 1;
        }
        if name_start == cursor {
            cursor += 1;
            continue;
        }
        let name = &attributes[name_start..cursor];
        while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if cursor >= bytes.len() || bytes[cursor] != b'=' {
            continue;
        }
        cursor += 1;
        while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if cursor >= bytes.len() || !matches!(bytes[cursor], b'\'' | b'"') {
            continue;
        }
        let quote = bytes[cursor];
        cursor += 1;
        let value_start = cursor;
        while cursor < bytes.len() && bytes[cursor] != quote {
            cursor += 1;
        }
        if name == expected_name {
            return Some(attributes[value_start..cursor].to_owned());
        }
        cursor += usize::from(cursor < bytes.len());
    }
    None
}

#[cfg(test)]
mod tests {
    use std::{collections::HashMap, path::PathBuf, sync::Arc, sync::Mutex};

    use base64::{Engine, engine::general_purpose::STANDARD};
    use indoc::indoc;
    use reqwest::Url;
    use rstest::rstest;
    use serde_json::{Map, json};
    use wiremock::{
        Mock, MockServer, ResponseTemplate,
        matchers::{body_json, method, path, query_param},
    };

    use crate::{
        config::{ExportConfig, ExportDestination, ExportFormat},
        safe_fetch::{FetchResponse, SafeFetchError, SafeFetchFuture, SafeFetchService},
    };

    use super::{
        CardLink, CardLinkOverrides, OgpEntriesPlan, apply_card_link_overrides, card_links,
        prepare_ogp_entries,
    };

    use super::super::{ExportError, ExportService};

    fn card_link(
        href: &str,
        title: Option<&str>,
        description: Option<&str>,
        image: Option<&str>,
    ) -> CardLink {
        CardLink {
            href: href.to_owned(),
            overrides: CardLinkOverrides {
                title: title.map(str::to_owned),
                description: description.map(str::to_owned),
                image: image.map(str::to_owned),
            },
        }
    }

    #[derive(Clone, Default)]
    struct LogBuffer(Arc<Mutex<Vec<u8>>>);

    impl std::io::Write for LogBuffer {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    impl<'writer> tracing_subscriber::fmt::MakeWriter<'writer> for LogBuffer {
        type Writer = Self;

        fn make_writer(&'writer self) -> Self::Writer {
            self.clone()
        }
    }

    impl LogBuffer {
        fn contents(&self) -> String {
            String::from_utf8(
                self.0
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .clone(),
            )
            .unwrap()
        }
    }

    struct SelectiveFetcher {
        unavailable_href: String,
    }

    impl SafeFetchService for SelectiveFetcher {
        fn fetch<'a>(&'a self, url: &'a str) -> SafeFetchFuture<'a> {
            let response = if url == self.unavailable_href {
                Err(SafeFetchError::DisallowedAddress)
            } else {
                Url::parse(url)
                    .map(|final_url| FetchResponse {
                        final_url,
                        body: br#"<meta property="og:title" content="Fetched title"><meta property="og:description" content="Fetched description"><meta property="og:image" content="https://example.test/fetched.png">"#.to_vec(),
                        content_type: Some("text/html".to_owned()),
                    })
                    .map_err(|_| SafeFetchError::InvalidUrl)
            };
            Box::pin(async move { response })
        }
    }

    #[rstest]
    #[case::double_quoted(
        "<CardLink href=\"https://example.test/guide\" />",
        vec![card_link("https://example.test/guide", None, None, None)]
    )]
    #[case::single_quoted(
        "<CardLink href='https://example.test/guide' />",
        vec![card_link("https://example.test/guide", None, None, None)]
    )]
    #[case::attribute_order(
        "<CardLink title=\"Guide\" href=\"https://example.test/guide\" />",
        vec![card_link("https://example.test/guide", Some("Guide"), None, None)]
    )]
    #[case::multiline_tag(
        indoc! {r#"
            <CardLink
                title="Guide"
                href="https://example.test/guide"
            />
        "#},
        vec![card_link("https://example.test/guide", Some("Guide"), None, None)]
    )]
    #[case::duplicate_hrefs(
        "<CardLink href=\"https://example.test/guide\" /><CardLink href='https://example.test/guide' />",
        vec![card_link("https://example.test/guide", None, None, None)]
    )]
    #[case::card_link_prefix_is_not_a_tag(
        "<CardLinkFoo href=\"https://example.test/guide\" />",
        vec![]
    )]
    #[case::jsx_expression_is_not_quoted(
        "<CardLink href={\"https://example.test/guide\"} />",
        vec![]
    )]
    #[case::relative_href_is_ignored("<CardLink href=\"/guide\" />", vec![])]
    #[case::mailto_href_is_ignored("<CardLink href=\"mailto:reader@example.test\" />", vec![])]
    #[case::decodes_one_layer_of_entities(
        "<CardLink href=\"https://example.test/a&amp;b\" title=\"A &quot;quote&quot; &amp; B\" description=\"&lt;first&gt; &apos;second&apos; &#39;third&#39;\" image=\"https://example.test/image.png?first=a&amp;second=b\" />",
        vec![card_link(
            "https://example.test/a&amp;b",
            Some("A \"quote\" & B"),
            Some("<first> 'second' 'third'"),
            Some("https://example.test/image.png?first=a&second=b"),
        )]
    )]
    #[case::does_not_decode_entities_twice(
        "<CardLink href=\"https://example.test/guide\" title=\"&amp;quot;\" description=\"&amp;lt;\" />",
        vec![card_link(
            "https://example.test/guide",
            Some("&quot;"),
            Some("&lt;"),
            None,
        )]
    )]
    #[case::fence_after_tag_only_line_is_ignored(
        indoc! {r#"
            <CardLink href="https://example.test/before" title="Visible" />
            ```mdx
            <CardLink href="https://example.test/fenced" title="Hidden" />
            ```
            <CardLink href="https://example.test/after" title="After" />
        "#},
        vec![
            card_link("https://example.test/before", Some("Visible"), None, None),
            card_link("https://example.test/after", Some("After"), None, None),
        ]
    )]
    #[case::inline_code_on_next_line_is_ignored(
        indoc! {r#"
            <CardLink href="https://example.test/before" title="Before" />
            `<CardLink href="https://example.test/inline" title="Hidden" />`
            <CardLink href="https://example.test/after" title="After" />
        "#},
        vec![
            card_link("https://example.test/before", Some("Before"), None, None),
            card_link("https://example.test/after", Some("After"), None, None),
        ]
    )]
    #[case::code_inside_note_and_details_is_ignored(
        indoc! {r#"
            <Note>
            ```mdx
            <CardLink href="https://example.test/note-fenced" title="Hidden" />
            ```
            </Note>
            <details>
            `<CardLink href="https://example.test/details-inline" title="Hidden" />`
            </details>
            <CardLink href="https://example.test/visible" title="Visible" />
        "#},
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::indented_fence_inside_jsx_is_ignored(
        indoc! {r#"
            <Note>
                ~~~mdx
                <CardLink href="https://example.test/fenced" title="Hidden" />
                ~~~
            </Note>
            <CardLink href="https://example.test/visible" title="Visible" />
        "#},
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::quoted_and_list_fences_are_ignored(
        indoc! {r#"
            > ```mdx
            > <CardLink href="https://example.test/quoted" title="Hidden" />
            > ```
            - ```mdx
              <CardLink href="https://example.test/list" title="Hidden" />
              ```
            1. ~~~mdx
               <CardLink href="https://example.test/ordered-list" title="Hidden" />
               ~~~
            <CardLink href="https://example.test/visible" title="Visible" />
        "#},
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::shorter_fence_does_not_close_tilde_fence(
        indoc! {r#"
            ~~~mdx
            <CardLink href="https://example.test/first-hidden" />
            ~~
            <CardLink href="https://example.test/second-hidden" />
            ~~~~
            <CardLink href="https://example.test/visible" title="Visible" />
        "#},
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::different_fence_marker_does_not_close_block(
        indoc! {r#"
            ```mdx
            <CardLink href="https://example.test/first-hidden" />
            ~~~
            <CardLink href="https://example.test/second-hidden" />
            ```
            <CardLink href="https://example.test/visible" title="Visible" />
        "#},
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::fence_in_another_quote_or_list_does_not_close_block(
        indoc! {r#"
            ```mdx
            <CardLink href="https://example.test/first-hidden" />
            > ```
            <CardLink href="https://example.test/second-hidden" />
            - ```
            <CardLink href="https://example.test/third-hidden" />
            ```
            <CardLink href="https://example.test/visible" title="Visible" />
        "#},
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::text_after_fence_run_does_not_close_block(
        indoc! {r#"
            ~~~mdx
            <CardLink href="https://example.test/first-hidden" />
            ~~~not-a-closer
            <CardLink href="https://example.test/second-hidden" />
            ~~~
            <CardLink href="https://example.test/visible" title="Visible" />
        "#},
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::backtick_in_fence_info_does_not_open_block(
        indoc! {r#"
            ```md`x
            <CardLink href="https://example.test/visible" title="Visible" />
        "#},
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::unclosed_fence_hides_rest_of_article(
        indoc! {r#"
            <CardLink href="https://example.test/visible" title="Visible" />
            ```mdx
            <CardLink href="https://example.test/hidden" title="Hidden" />
        "#},
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::mdx_comments_are_ignored(
        indoc! {r#"
            {/*
            <CardLink href="https://example.test/commented" title="Hidden" />
            */}
            <CardLink href="https://example.test/visible" title="Visible" />
        "#},
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::backticks_in_card_link_attribute_do_not_start_code(
        "<CardLink href=\"https://example.test/expression\" title={`x`} /><CardLink href=\"https://example.test/visible\" title=\"Visible\" />",
        vec![
            card_link("https://example.test/expression", None, None, None),
            card_link("https://example.test/visible", Some("Visible"), None, None),
        ]
    )]
    #[case::escaped_backtick_does_not_start_code(
        r#"\`<CardLink href="https://example.test/visible" title="Visible" />"#,
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::multiline_code_span_requires_exact_delimiter_length(
        indoc! {r#"
            ``<CardLink href="https://example.test/hidden" title="Hidden" />
            `<CardLink href="https://example.test/also-hidden" />` ``
            <CardLink href="https://example.test/visible" title="Visible" />
        "#},
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::backslash_before_inline_closer_is_code_content(
        "`<CardLink href=\"https://example.test/hidden\" />\\`\n<CardLink href=\"https://example.test/visible\" title=\"Visible\" />",
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::unclosed_inline_code_is_not_ignored(
        "`<CardLink href=\"https://example.test/visible\" title=\"Visible\" />",
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::inline_code_does_not_cross_a_blank_line(
        indoc! {r#"
            `an unclosed span

            <CardLink href="https://example.test/visible" title="Visible" />
        "#},
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::duplicate_hrefs_choose_first_non_empty_value_per_field(
        "<CardLink href=\"https://example.test/guide\" title=\"\" description=\"First description\" image=\"/relative.png\" /><CardLink href=\"https://example.test/guide\" title=\"First title\" description=\"Second description\" image=\"https://example.test/first.png\" /><CardLink href=\"https://example.test/guide\" title=\"Later title\" image=\"https://example.test/later.png\" />",
        vec![card_link(
            "https://example.test/guide",
            Some("First title"),
            Some("First description"),
            Some("https://example.test/first.png"),
        )]
    )]
    fn extracts_distinct_card_links_and_overrides(
        #[case] content: &str,
        #[case] expected: Vec<CardLink>,
    ) {
        assert_eq!(card_links(content), expected);
    }

    #[test]
    fn ignores_invalid_image_overrides_and_logs_a_warning() {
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
        let links = tracing::subscriber::with_default(subscriber, || {
            card_links(
                "<CardLink href=\"https://example.test/guide\" title=\"Visible\" image=\"/relative.png\" />",
            )
        });

        assert_eq!(
            (links, logs.contents()),
            (
                vec![card_link(
                    "https://example.test/guide",
                    Some("Visible"),
                    None,
                    None
                )],
                "CardLink image is not an absolute HTTP URL image=/relative.png\n".to_owned(),
            )
        );
    }

    #[rstest]
    #[case::existing_metadata_keeps_unoverridden_and_unknown_fields(
        json!({
            "title": "Automatic title",
            "description": "Automatic description",
            "image": "https://example.test/automatic.png",
            "provider": "Example publisher",
        }),
        CardLinkOverrides {
            title: Some("Written title".to_owned()),
            description: None,
            image: None,
        },
        json!({
            "title": "Written title",
            "description": "Automatic description",
            "image": "https://example.test/automatic.png",
            "provider": "Example publisher",
        }),
        true,
    )]
    #[case::unavailable_metadata_still_gets_explicit_values(
        json!({ "title": "", "description": "", "image": "" }),
        CardLinkOverrides {
            title: Some("Written title".to_owned()),
            description: Some("Written description".to_owned()),
            image: Some("https://example.test/written.png".to_owned()),
        },
        json!({
            "title": "Written title",
            "description": "Written description",
            "image": "https://example.test/written.png",
        }),
        true,
    )]
    #[case::matching_value_does_not_report_change(
        json!({ "title": "Written title", "provider": "Example publisher" }),
        CardLinkOverrides {
            title: Some("Written title".to_owned()),
            description: None,
            image: None,
        },
        json!({ "title": "Written title", "provider": "Example publisher" }),
        false,
    )]
    fn applies_only_explicit_fields_to_an_entry(
        #[case] entry: serde_json::Value,
        #[case] fields: CardLinkOverrides,
        #[case] expected_entry: serde_json::Value,
        #[case] expected_changed: bool,
    ) {
        let href = "https://example.test/guide".to_owned();
        let mut entries = Map::from_iter([(href.clone(), entry)]);
        let overrides = HashMap::from([(href.clone(), fields)]);
        let changed = apply_card_link_overrides(&mut entries, &overrides);
        let expected = Map::from_iter([(href, expected_entry)]);

        assert_eq!((entries, changed), (expected, expected_changed));
    }

    #[rstest]
    #[case::existing_entry_without_overrides(
        Map::from_iter([(
            "https://example.test/guide".to_owned(),
            json!({ "title": "Automatic title", "provider": "Example publisher" }),
        )]),
        vec![card_link("https://example.test/guide", None, None, None)],
        None,
    )]
    #[case::existing_entry_with_changed_override(
        Map::from_iter([(
            "https://example.test/guide".to_owned(),
            json!({ "title": "Automatic title", "provider": "Example publisher" }),
        )]),
        vec![card_link("https://example.test/guide", Some("Written title"), None, None)],
        Some(OgpEntriesPlan {
            entries: Map::from_iter([(
                "https://example.test/guide".to_owned(),
                json!({ "title": "Written title", "provider": "Example publisher" }),
            )]),
            missing_hrefs: vec![],
            overrides: HashMap::from([(
                "https://example.test/guide".to_owned(),
                CardLinkOverrides {
                    title: Some("Written title".to_owned()),
                    description: None,
                    image: None,
                },
            )]),
        }),
    )]
    #[case::matching_override_does_not_require_a_commit(
        Map::from_iter([(
            "https://example.test/guide".to_owned(),
            json!({ "title": "Written title", "provider": "Example publisher" }),
        )]),
        vec![card_link("https://example.test/guide", Some("Written title"), None, None)],
        None,
    )]
    #[case::new_entry_is_scheduled_for_fetch(
        Map::new(),
        vec![card_link("https://example.test/guide", Some("Written title"), None, None)],
        Some(OgpEntriesPlan {
            entries: Map::new(),
            missing_hrefs: vec!["https://example.test/guide".to_owned()],
            overrides: HashMap::from([(
                "https://example.test/guide".to_owned(),
                CardLinkOverrides {
                    title: Some("Written title".to_owned()),
                    description: None,
                    image: None,
                },
            )]),
        }),
    )]
    fn plans_only_missing_fetches_and_changed_overrides(
        #[case] entries: Map<String, serde_json::Value>,
        #[case] links: Vec<CardLink>,
        #[case] expected: Option<OgpEntriesPlan>,
    ) {
        let result = prepare_ogp_entries(entries, links);
        let actual = match result {
            Ok(plan) => (true, plan),
            Err(_) => (false, None),
        };

        assert_eq!(actual, (true, expected));
    }

    #[test]
    fn fetch_limit_counts_only_unregistered_hrefs() {
        let existing_hrefs = (0..51)
            .map(|index| format!("https://example.test/cached-{index}"))
            .collect::<Vec<_>>();
        let missing_hrefs = (0..50)
            .map(|index| format!("https://example.test/new-{index}"))
            .collect::<Vec<_>>();
        let entries = Map::from_iter(
            existing_hrefs
                .iter()
                .map(|href| (href.clone(), json!({ "title": "Cached title" }))),
        );
        let links = existing_hrefs
            .iter()
            .chain(&missing_hrefs)
            .map(|href| card_link(href, None, None, None))
            .collect();

        let actual = prepare_ogp_entries(entries.clone(), links).unwrap();
        let expected = Some(OgpEntriesPlan {
            entries,
            missing_hrefs,
            overrides: HashMap::new(),
        });

        assert_eq!(actual, expected);
    }

    #[tokio::test]
    async fn commits_attribute_overrides_after_fetching_new_hrefs() -> Result<(), ExportError> {
        let github = MockServer::start().await;
        let destination = ExportDestination {
            id: "example-site".to_owned(),
            repository: "example-owner/example-repo".to_owned(),
            base_branch: "main".to_owned(),
            path_template: "posts/{slug}.mdx".to_owned(),
            format: ExportFormat::Mdx,
            frontmatter_template: String::new(),
            ogp_json_path: Some("data/card-links.json".to_owned()),
        };
        let service = ExportService::with_github_api_url(
            ExportConfig {
                destinations: vec![destination.clone()],
                octo_sts_url: "https://sts.example.test".to_owned(),
                octo_sts_identity: "example-identity".to_owned(),
                octo_sts_sa_token_path: PathBuf::new(),
                images: None,
            },
            github.uri(),
        )?;
        let available_href = "https://example.test/available";
        let unavailable_href = "https://example.test/unavailable";
        let article = format!(
            "<CardLink href=\"{available_href}\" title=\"Written title\" /><CardLink href=\"{unavailable_href}\" title=\"Fallback title\" description=\"Fallback description\" image=\"https://example.test/fallback.png\" />"
        );
        let branch = "blog-writer/example-article";
        Mock::given(method("GET"))
            .and(path(
                "/repos/example-owner/example-repo/contents/data/card-links.json",
            ))
            .and(query_param("ref", "main"))
            .respond_with(ResponseTemplate::new(404))
            .expect(1)
            .mount(&github)
            .await;
        let prepared = service
            .prepare_ogp_json(
                &destination,
                "data/card-links.json",
                "main",
                card_links(&article),
                "example-token",
            )
            .await?
            .ok_or(ExportError::InvalidResponse)?;
        let mut expected_content = serde_json::to_string_pretty(&json!({
            (available_href): {
                "title": "Written title",
                "description": "Fetched description",
                "image": "https://example.test/fetched.png",
            },
            (unavailable_href): {
                "title": "Fallback title",
                "description": "Fallback description",
                "image": "https://example.test/fallback.png",
            }
        }))
        .map_err(|_| ExportError::InvalidResponse)?;
        expected_content.push('\n');
        Mock::given(method("PUT"))
            .and(path(
                "/repos/example-owner/example-repo/contents/data/card-links.json",
            ))
            .and(body_json(json!({
                "message": "Update data/card-links.json",
                "content": STANDARD.encode(expected_content.as_bytes()),
                "branch": branch,
            })))
            .respond_with(ResponseTemplate::new(200))
            .expect(1)
            .mount(&github)
            .await;

        let actual = service
            .commit_ogp_json(
                &destination,
                branch,
                "example-token",
                prepared,
                Arc::new(SelectiveFetcher {
                    unavailable_href: unavailable_href.to_owned(),
                }),
            )
            .await;

        assert_eq!(actual, Ok(()));
        github.verify().await;
        Ok(())
    }
}
