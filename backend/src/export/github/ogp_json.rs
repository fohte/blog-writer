use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use tokio::task::JoinSet;

use crate::{
    config::ExportDestination,
    ogp::{self, OgpResponse},
    safe_fetch::SafeFetchService,
};

use super::{ExportError, ExportService, PutContentsRequest};

mod card_link_scan;
pub(super) use card_link_scan::{CardLink, CardLinkOverrides, card_links};

const MAX_CONCURRENT_OGP_FETCHES: usize = 4;
const MAX_OGP_HREFS_PER_ARTICLE: usize = 50;

#[derive(Debug, Eq, PartialEq)]
struct OgpEntriesPlan {
    original_entries: serde_json::Map<String, serde_json::Value>,
    entries: serde_json::Map<String, serde_json::Value>,
    missing_hrefs: Vec<String>,
    hrefs_to_fetch: Vec<String>,
    refresh_hrefs: HashSet<String>,
    overrides: HashMap<String, CardLinkOverrides>,
}

pub(super) struct PreparedOgpJson {
    path: String,
    sha: Option<String>,
    original_entries: serde_json::Map<String, serde_json::Value>,
    entries: serde_json::Map<String, serde_json::Value>,
    hrefs_to_fetch: Vec<String>,
    refresh_hrefs: HashSet<String>,
    overrides: HashMap<String, CardLinkOverrides>,
}

impl ExportService {
    pub(super) async fn prepare_ogp_json(
        &self,
        destination: &ExportDestination,
        json_path: &str,
        reference: &str,
        base_reference: Option<&str>,
        card_links: Vec<CardLink>,
        token: &str,
    ) -> Result<Option<PreparedOgpJson>, ExportError> {
        let remote_file = self
            .get_contents_file(destination, json_path, reference, token)
            .await?;
        let entries = parse_ogp_entries(remote_file.as_ref())?;
        let base_entries =
            match base_reference.filter(|base_reference| *base_reference != reference) {
                Some(base_reference) => {
                    let base_file = self
                        .get_contents_file(destination, json_path, base_reference, token)
                        .await?;
                    parse_ogp_entries(base_file.as_ref())?
                }
                None => entries.clone(),
            };

        let Some(plan) = prepare_ogp_entries(entries, base_entries, card_links)? else {
            return Ok(None);
        };

        Ok(Some(PreparedOgpJson {
            path: json_path.to_owned(),
            sha: remote_file.map(|file| file.sha),
            original_entries: plan.original_entries,
            entries: plan.entries,
            hrefs_to_fetch: plan.hrefs_to_fetch,
            refresh_hrefs: plan.refresh_hrefs,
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
        let mut refreshed_hrefs = HashSet::new();
        for (href, metadata) in fetch_ogp_entries(&prepared.hrefs_to_fetch, safe_fetch).await? {
            if prepared.refresh_hrefs.contains(&href) {
                if metadata.available {
                    replace_ogp_metadata(&mut prepared.entries, &href, &metadata);
                    refreshed_hrefs.insert(href);
                } else {
                    tracing::warn!(href = %href, "OGP metadata refresh is unavailable");
                }
            } else {
                let value = ogp_metadata_entry(&metadata);
                prepared.entries.insert(href, value);
            }
        }
        let overrides = prepared
            .overrides
            .iter()
            .filter(|(href, _)| {
                !prepared.refresh_hrefs.contains(*href) || refreshed_hrefs.contains(*href)
            })
            .map(|(href, fields)| (href.clone(), fields.clone()))
            .collect();
        apply_card_link_overrides(&mut prepared.entries, &overrides);

        if prepared.entries == prepared.original_entries {
            return Ok(());
        }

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

fn parse_ogp_entries(
    remote_file: Option<&super::RemoteFile>,
) -> Result<serde_json::Map<String, serde_json::Value>, ExportError> {
    match remote_file {
        Some(file) => {
            serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&file.content)
                .map_err(|_| ExportError::InvalidResponse)
        }
        None => Ok(serde_json::Map::new()),
    }
}

fn prepare_ogp_entries(
    original_entries: serde_json::Map<String, serde_json::Value>,
    base_entries: serde_json::Map<String, serde_json::Value>,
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

    let mut entries = original_entries.clone();
    let mut missing_hrefs = Vec::new();
    let mut hrefs_to_fetch = Vec::new();
    let mut refresh_hrefs = HashSet::new();
    let mut seen_hrefs = HashSet::new();
    for href in hrefs {
        if !seen_hrefs.insert(href.clone()) {
            continue;
        }
        if !original_entries.contains_key(&href) {
            missing_hrefs.push(href.clone());
            if let Some(base_entry) = base_entries.get(&href) {
                entries.insert(href, base_entry.clone());
            } else {
                hrefs_to_fetch.push(href);
            }
        } else if !base_entries.contains_key(&href) {
            hrefs_to_fetch.push(href.clone());
            refresh_hrefs.insert(href);
        }
    }
    if missing_hrefs.len() > MAX_OGP_HREFS_PER_ARTICLE {
        return Err(ExportError::TooManyOgpHrefs);
    }

    let mut entries_with_overrides = entries.clone();
    apply_card_link_overrides(&mut entries_with_overrides, &overrides);
    if missing_hrefs.is_empty() && refresh_hrefs.is_empty() && entries_with_overrides == entries {
        return Ok(None);
    }

    Ok(Some(OgpEntriesPlan {
        original_entries,
        entries,
        missing_hrefs,
        hrefs_to_fetch,
        refresh_hrefs,
        overrides,
    }))
}

async fn fetch_ogp_entries(
    hrefs: &[String],
    safe_fetch: Arc<dyn SafeFetchService>,
) -> Result<Vec<(String, OgpResponse)>, ExportError> {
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
        .map(|(_, href, metadata)| (href, metadata))
        .collect();
    Ok(entries)
}

fn ogp_metadata_entry(metadata: &OgpResponse) -> serde_json::Value {
    if !metadata.available {
        return serde_json::json!({ "title": "", "description": "", "image": "" });
    }
    serde_json::json!({
        "title": metadata.title.as_deref().unwrap_or_default(),
        "description": metadata.description.as_deref().unwrap_or_default(),
        "image": metadata.image.as_deref().unwrap_or_default(),
    })
}

fn replace_ogp_metadata(
    entries: &mut serde_json::Map<String, serde_json::Value>,
    href: &str,
    metadata: &OgpResponse,
) {
    let value = ogp_metadata_entry(metadata);
    let Some(entry) = entries.get_mut(href) else {
        return;
    };
    let Some(entry_object) = entry.as_object_mut() else {
        *entry = value;
        return;
    };
    let Some(metadata_object) = value.as_object() else {
        return;
    };
    for field in ["title", "description", "image"] {
        if let Some(value) = metadata_object.get(field) {
            entry_object.insert(field.to_owned(), value.clone());
        }
    }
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

#[cfg(test)]
mod tests {
    use std::{
        collections::{HashMap, HashSet},
        path::PathBuf,
        sync::Arc,
    };

    use base64::{Engine, engine::general_purpose::STANDARD};
    use reqwest::Url;
    use rstest::rstest;
    use serde_json::{Map, json};
    use wiremock::{
        Mock, MockServer, ResponseTemplate,
        matchers::{body_json, method, path, query_param},
    };

    use crate::{
        config::{ExportConfig, ExportDestination, ExportFormat},
        ogp::OgpResponse,
        safe_fetch::{FetchResponse, SafeFetchError, SafeFetchFuture, SafeFetchService},
    };

    use super::card_link_scan::test_support::card_link;
    use super::{
        CardLink, CardLinkOverrides, OgpEntriesPlan, apply_card_link_overrides, card_links,
        ogp_metadata_entry, prepare_ogp_entries, replace_ogp_metadata,
    };

    use super::super::{ExportError, ExportService};

    struct SelectiveFetcher {
        unavailable_href: String,
    }

    impl SafeFetchService for SelectiveFetcher {
        fn fetch<'a>(&'a self, url: &'a str) -> SafeFetchFuture<'a> {
            let response = if url == self.unavailable_href {
                Err(SafeFetchError::DisallowedAddress)
            } else {
                Url::parse(url)
                    .map(|_| FetchResponse {
                        final_url: Url::parse("https://redirected.example/landing").unwrap(),
                        body: br#"<meta property="og:title" content="Fetched title"><meta property="og:description" content="Fetched description"><meta property="og:image" content="https://example.test/fetched.png">"#.to_vec(),
                        content_type: Some("text/html".to_owned()),
                    })
                    .map_err(|_| SafeFetchError::InvalidUrl)
            };
            Box::pin(async move { response })
        }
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
    #[case::object_preserves_unrelated_fields(
        json!({
            "title": "Previous title",
            "description": "Previous description",
            "image": "https://example.test/previous.png",
            "provider": "Fictional publisher"
        }),
        json!({
            "title": "",
            "description": "Fetched description",
            "image": "",
            "provider": "Fictional publisher"
        }),
    )]
    #[case::non_object_is_replaced(
        json!("Previous value"),
        json!({
            "title": "",
            "description": "Fetched description",
            "image": ""
        }),
    )]
    fn refresh_replaces_only_ogp_fields(
        #[case] entry: serde_json::Value,
        #[case] expected_entry: serde_json::Value,
    ) {
        let href = "https://example.test/guide";
        let mut entries = Map::from_iter([(href.to_owned(), entry)]);
        let metadata = OgpResponse {
            available: true,
            final_url: Some("https://redirected.example/page".to_owned()),
            title: None,
            description: Some("Fetched description".to_owned()),
            image: None,
        };
        replace_ogp_metadata(&mut entries, href, &metadata);

        assert_eq!(entries, Map::from_iter([(href.to_owned(), expected_entry)]));
    }

    #[test]
    fn missing_fields_from_available_metadata_become_empty_strings() {
        let metadata = OgpResponse {
            available: true,
            final_url: Some("https://redirected.example/page".to_owned()),
            title: None,
            description: None,
            image: None,
        };

        assert_eq!(
            ogp_metadata_entry(&metadata),
            json!({ "title": "", "description": "", "image": "" })
        );
    }

    #[rstest]
    #[case::existing_entry_without_overrides(
        Map::from_iter([(
            "https://example.test/guide".to_owned(),
            json!({ "title": "Automatic title", "provider": "Example publisher" }),
        )]),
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
        Map::from_iter([(
            "https://example.test/guide".to_owned(),
            json!({ "title": "Automatic title", "provider": "Example publisher" }),
        )]),
        vec![card_link("https://example.test/guide", Some("Written title"), None, None)],
        Some(OgpEntriesPlan {
            original_entries: Map::from_iter([(
                "https://example.test/guide".to_owned(),
                json!({ "title": "Automatic title", "provider": "Example publisher" }),
            )]),
            entries: Map::from_iter([(
                "https://example.test/guide".to_owned(),
                json!({ "title": "Automatic title", "provider": "Example publisher" }),
            )]),
            missing_hrefs: vec![],
            hrefs_to_fetch: vec![],
            refresh_hrefs: HashSet::new(),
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
        Map::from_iter([(
            "https://example.test/guide".to_owned(),
            json!({ "title": "Written title", "provider": "Example publisher" }),
        )]),
        vec![card_link("https://example.test/guide", Some("Written title"), None, None)],
        None,
    )]
    #[case::new_entry_is_scheduled_for_fetch(
        Map::new(),
        Map::new(),
        vec![card_link("https://example.test/guide", Some("Written title"), None, None)],
        Some(OgpEntriesPlan {
            original_entries: Map::new(),
            entries: Map::new(),
            missing_hrefs: vec!["https://example.test/guide".to_owned()],
            hrefs_to_fetch: vec!["https://example.test/guide".to_owned()],
            refresh_hrefs: HashSet::new(),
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
        #[case] base_entries: Map<String, serde_json::Value>,
        #[case] links: Vec<CardLink>,
        #[case] expected: Option<OgpEntriesPlan>,
    ) {
        let result = prepare_ogp_entries(entries, base_entries, links);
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

        let actual = prepare_ogp_entries(entries.clone(), Map::new(), links).unwrap();
        let expected = Some(OgpEntriesPlan {
            original_entries: entries.clone(),
            entries,
            missing_hrefs: missing_hrefs.clone(),
            hrefs_to_fetch: existing_hrefs
                .iter()
                .chain(&missing_hrefs)
                .cloned()
                .collect(),
            refresh_hrefs: existing_hrefs.into_iter().collect(),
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
                None,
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
