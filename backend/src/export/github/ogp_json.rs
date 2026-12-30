use std::{collections::HashMap, sync::Arc};

use base64::{Engine, engine::general_purpose::STANDARD};
use pulldown_cmark::{CodeBlockKind, Event, Parser, Tag};
use reqwest::Url;
use tokio::task::JoinSet;

use crate::{
    config::ExportDestination,
    ogp::{self, OgpResponse},
    safe_fetch::SafeFetchService,
};

use super::{ExportError, ExportService, PutContentsRequest};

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

pub(super) fn card_links(content: &str) -> Vec<CardLink> {
    let code_ranges = Parser::new(content)
        .into_offset_iter()
        .filter_map(|(event, range)| {
            matches!(
                event,
                Event::Code(_) | Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(_)))
            )
            .then_some(range)
        })
        .collect::<Vec<_>>();
    let mut links = Vec::new();
    let mut seen = HashMap::new();
    let mut segment_start = 0;
    for range in code_ranges {
        if segment_start < range.start {
            scan_card_link_tags(&content[segment_start..range.start], &mut links, &mut seen);
        }
        segment_start = range.end;
    }
    if segment_start < content.len() {
        scan_card_link_tags(&content[segment_start..], &mut links, &mut seen);
    }
    links
}

fn scan_card_link_tags(
    content: &str,
    links: &mut Vec<CardLink>,
    seen: &mut HashMap<String, usize>,
) {
    let mut search_from = 0;
    while let Some(relative_start) = content[search_from..].find("<CardLink") {
        let tag_start = search_from + relative_start;
        let attributes_start = tag_start + "<CardLink".len();
        let bytes = content.as_bytes();
        if bytes
            .get(attributes_start)
            .is_some_and(|byte| !byte.is_ascii_whitespace() && !matches!(byte, b'/' | b'>'))
        {
            search_from = attributes_start;
            continue;
        }

        let mut quote = None;
        let mut tag_end = None;
        for (offset, byte) in bytes.iter().enumerate().skip(attributes_start) {
            match (quote, byte) {
                (Some(active), current) if *current == active => quote = None,
                (None, b'\'' | b'"') => quote = Some(*byte),
                (None, b'>') => {
                    tag_end = Some(offset);
                    break;
                }
                _ => {}
            }
        }
        let Some(tag_end) = tag_end else {
            tracing::warn!("CardLink tag is not closed");
            break;
        };
        let attributes = &content[attributes_start..tag_end];
        match quoted_attribute(attributes, "href") {
            Some(href) if !href.is_empty() && is_http_url(&href) => {
                let index = *seen.entry(href.clone()).or_insert_with(|| {
                    links.push(CardLink {
                        href: href.clone(),
                        overrides: CardLinkOverrides::default(),
                    });
                    links.len() - 1
                });
                let overrides = card_link_overrides(attributes);
                merge_first_value(&mut links[index].overrides.title, overrides.title);
                merge_first_value(
                    &mut links[index].overrides.description,
                    overrides.description,
                );
                merge_first_value(&mut links[index].overrides.image, overrides.image);
            }
            Some(href) if href.is_empty() => {
                tracing::warn!("CardLink href is empty");
            }
            None => tracing::warn!("CardLink href is missing or not quoted"),
            Some(_) => {}
        }
        search_from = tag_end + 1;
    }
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
    use std::{collections::HashMap, path::PathBuf, sync::Arc};

    use base64::{Engine, engine::general_purpose::STANDARD};
    use indoc::indoc;
    use reqwest::Url;
    use rstest::rstest;
    use serde_json::{Map, json};
    use wiremock::{
        Mock, MockServer, ResponseTemplate,
        matchers::{body_json, method, path},
    };

    use crate::{
        config::{ExportConfig, ExportDestination, ExportFormat},
        safe_fetch::{FetchResponse, SafeFetchError, SafeFetchFuture, SafeFetchService},
    };

    use super::{
        CardLink, CardLinkOverrides, OgpEntriesPlan, PreparedOgpJson, apply_card_link_overrides,
        card_links, prepare_ogp_entries,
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

    struct AvailableFetcher;

    impl SafeFetchService for AvailableFetcher {
        fn fetch<'a>(&'a self, url: &'a str) -> SafeFetchFuture<'a> {
            let response = Url::parse(url)
                .map(|final_url| FetchResponse {
                    final_url,
                    body: br#"<meta property="og:title" content="Card title"><meta property="og:description" content="Card description"><meta property="og:image" content="https://example.test/card.png">"#.to_vec(),
                    content_type: Some("text/html".to_owned()),
                })
                .map_err(|_| SafeFetchError::InvalidUrl);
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
    #[case::code_blocks_and_inline_code_are_ignored(
        indoc! {r#"
            ```mdx
            <CardLink href="https://example.test/fenced" title="Hidden" />
            ```

            `<CardLink href="https://example.test/inline" title="Hidden" />`

            <CardLink href="https://example.test/visible" title="Visible" />
        "#},
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    )]
    #[case::indented_card_link_inside_jsx_is_included(
        indoc! {r#"
            <Tabs>

                <CardLink href="https://example.test/indented" title="Visible" />

            </Tabs>
        "#},
        vec![card_link(
            "https://example.test/indented",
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

    #[tokio::test]
    async fn commits_explicit_fields_after_fetching_metadata_for_a_new_href()
    -> Result<(), ExportError> {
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
        let href = "https://example.test/guide";
        let Some(plan) = prepare_ogp_entries(
            Map::new(),
            card_links("<CardLink href=\"https://example.test/guide\" title=\"Written title\" />"),
        )?
        else {
            return Err(ExportError::InvalidResponse);
        };
        let prepared = PreparedOgpJson {
            path: "data/card-links.json".to_owned(),
            sha: Some("ogp-sha".to_owned()),
            entries: plan.entries,
            missing_hrefs: plan.missing_hrefs,
            overrides: plan.overrides,
        };
        let branch = "blog-writer/example-article";
        let mut expected_content = serde_json::to_string_pretty(&json!({
            href: {
                "title": "Written title",
                "description": "Card description",
                "image": "https://example.test/card.png",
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
                "sha": "ogp-sha",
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
                Arc::new(AvailableFetcher),
            )
            .await;

        assert_eq!(actual, Ok(()));
        github.verify().await;
        Ok(())
    }
}
