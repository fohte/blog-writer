use yrs::types::ToJson;

use super::*;

fn metadata_proposal_id(request_id: &str) -> String {
    format!(
        "mcp-metadata-proposal-{}",
        sha256_hex(format!("blog-writer:mcp:propose-article-metadata:{request_id}").as_bytes())
    )
}

#[fixture]
async fn metadata_app_with_sync() -> TestResult<(Router, SyncService)> {
    make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await
}

async fn read_proposals_from_sync(sync: &SyncService, map_name: &str) -> TestResult<Value> {
    let document = sync.open_document(ARTICLE_ID.to_owned()).await?;
    let doc = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    doc.transact_mut()
        .apply_update(Update::decode_v1(&document.encode_state().await)?)?;
    let proposals = doc.get_or_insert_map(map_name);
    let mut value = serde_json::to_value(proposals.to_json(&doc.transact()))?;
    if let Some(proposals) = value.as_object_mut() {
        for proposal in proposals.values_mut() {
            if let Some(created_at) = proposal["createdAt"].as_str() {
                proposal["createdAt"] = json!(normalize_proposal_timestamp(created_at));
            }
        }
    }
    Ok(value)
}

async fn set_article_title(sync: &SyncService, title: &str) -> TestResult {
    update_document_map_string(
        sync,
        "article-index",
        "articles",
        ARTICLE_ID,
        "title",
        title,
        OffsetKind::Bytes,
    )
    .await
}

async fn set_article_slug(sync: &SyncService, slug: &str) -> TestResult {
    update_document_map_string(
        sync,
        "article-index",
        "articles",
        ARTICLE_ID,
        "exportSlug",
        slug,
        OffsetKind::Bytes,
    )
    .await
}

#[rstest]
#[case::title_only("設計メモ 😀", Some("新しい題名"), None, Some("existing-slug"))]
#[case::slug_only("設計メモ 😀", None, Some("new-slug"), None)]
#[case::both("設計メモ 😀", Some("新しい題名"), Some("new-slug"), Some("old-slug"))]
#[case::slug_with_existing_value("設計メモ 😀", None, Some("new-slug"), Some("old-slug"))]
#[case::empty_title("", Some("新しい題名"), None, Some("existing-slug"))]
#[case::empty_slug("設計メモ 😀", Some("新しい題名"), None, Some(""))]
#[tokio::test]
async fn mcp_http_proposes_article_metadata_without_changing_it(
    #[future] metadata_app_with_sync: TestResult<(Router, SyncService)>,
    #[case] current_title: &str,
    #[case] title: Option<&str>,
    #[case] slug: Option<&str>,
    #[case] current_slug: Option<&str>,
) -> TestResult {
    let (app, sync) = metadata_app_with_sync.await?;
    set_article_title(&sync, current_title).await?;
    if let Some(current_slug) = current_slug {
        set_article_slug(&sync, current_slug).await?;
    }
    let request_id = "request-metadata";
    let proposal_id = metadata_proposal_id(request_id);
    let mut arguments = json!({
        "id": ARTICLE_ID,
        "note": "Use a clear title and stable URL.",
        "request_id": request_id
    });
    if let Some(title) = title {
        arguments["title"] = json!(title);
    }
    if let Some(slug) = slug {
        arguments["slug"] = json!(slug);
    }

    let proposed = call_tool(&app, 1, "propose_article_metadata", arguments).await?;
    let article = call_tool(&app, 2, "get_article", json!({"id": ARTICLE_ID})).await?;
    let articles = call_tool(&app, 3, "list_articles", json!({})).await?;
    let mut expected_article = fixture_article_detail(vec![
        json!({"id": "fixture-adopted-memo", "title": "採用する", "character_count": 0}),
        json!({"id": "fixture-unorganized-memo", "title": "確認する", "character_count": 0}),
        json!({"id": "fixture-stale-anchor-memo", "title": "更新後の見出しを確認する", "character_count": 0}),
    ]);
    expected_article["title"] = json!(current_title);
    expected_article["slug"] = json!(current_slug.filter(|slug| !slug.is_empty()));
    expected_article["title_proposals"] = if let Some(title) = title {
        json!([{
            "id": proposal_id,
            "original": current_title,
            "replacement": title,
            "note": "Use a clear title and stable URL.",
            "status": "pending"
        }])
    } else {
        json!([])
    };
    expected_article["slug_proposals"] = if let Some(slug) = slug {
        json!([{
            "id": proposal_id,
            "original": current_slug.unwrap_or(""),
            "replacement": slug,
            "note": "Use a clear title and stable URL.",
            "status": "pending"
        }])
    } else {
        json!([])
    };
    let expected_title_proposals = if let Some(title) = title {
        json!({
            proposal_id.clone(): {
                "original": current_title,
                "replacement": title,
                "note": "Use a clear title and stable URL.",
                "status": "pending",
                "createdAt": "<timestamp>"
            }
        })
    } else {
        json!({})
    };
    let expected_slug_proposals = if let Some(slug) = slug {
        json!({
            proposal_id.clone(): {
                "original": current_slug.unwrap_or(""),
                "replacement": slug,
                "note": "Use a clear title and stable URL.",
                "status": "pending",
                "createdAt": "<timestamp>"
            }
        })
    } else {
        json!({})
    };

    assert_eq!(
        (
            normalize_tool_call_response(proposed)?,
            normalize_tool_call_response(article)?,
            normalize_article_update_timestamp(
                normalize_tool_call_response(articles)?,
                ARTICLE_ID,
                20
            ),
            read_proposals_from_sync(&sync, "titleProposals").await?,
            read_proposals_from_sync(&sync, "slugProposals").await?,
        ),
        (
            expected_tool_call_response(1, json!({"id": proposal_id})),
            expected_tool_call_response(2, expected_article),
            expected_tool_call_response(
                3,
                json!({
                    "articles": [
                        {"id": ARTICLE_ID, "title": current_title, "created_at": 10, "updated_at": "newer"},
                        {"id": SECOND_ARTICLE_ID, "title": "MCP Planning", "created_at": 30, "updated_at": null}
                    ]
                })
            ),
            expected_title_proposals,
            expected_slug_proposals,
        )
    );
    Ok(())
}

#[rstest]
#[case::accepted("accepted", "新しい題名", "new-slug")]
#[case::rejected("rejected", "設計メモ 😀", "old-slug")]
#[tokio::test]
async fn mcp_http_retries_a_closed_metadata_proposal_without_restoring_it(
    #[future] metadata_app_with_sync: TestResult<(Router, SyncService)>,
    #[case] status: &str,
    #[case] current_title: &str,
    #[case] current_slug: &str,
) -> TestResult {
    let (app, sync) = metadata_app_with_sync.await?;
    set_article_slug(&sync, "old-slug").await?;
    let request_id = "request-metadata-retry";
    let proposal_id = metadata_proposal_id(request_id);
    let arguments = json!({
        "id": ARTICLE_ID,
        "title": "新しい題名",
        "slug": "new-slug",
        "note": "Use a clear title and stable URL.",
        "request_id": request_id
    });

    let first = call_tool(&app, 1, "propose_article_metadata", arguments.clone()).await?;
    update_document_map_string(
        &sync,
        ARTICLE_ID,
        "titleProposals",
        &proposal_id,
        "status",
        status,
        OffsetKind::Utf16,
    )
    .await?;
    update_document_map_string(
        &sync,
        ARTICLE_ID,
        "slugProposals",
        &proposal_id,
        "status",
        status,
        OffsetKind::Utf16,
    )
    .await?;
    if status == "accepted" {
        set_article_title(&sync, current_title).await?;
        set_article_slug(&sync, current_slug).await?;
    }
    let retry = call_tool(&app, 2, "propose_article_metadata", arguments).await?;

    let expected_proposal = json!({
        proposal_id.clone(): {
            "original": "設計メモ 😀",
            "replacement": "新しい題名",
            "note": "Use a clear title and stable URL.",
            "status": status,
            "createdAt": "<timestamp>"
        }
    });
    assert_eq!(
        (
            normalize_tool_call_response(first)?,
            normalize_tool_call_response(retry)?,
            read_proposals_from_sync(&sync, "titleProposals").await?,
            read_proposals_from_sync(&sync, "slugProposals").await?,
        ),
        (
            expected_tool_call_response(1, json!({"id": proposal_id})),
            expected_tool_call_response(2, json!({"id": proposal_id})),
            expected_proposal.clone(),
            json!({
                proposal_id: {
                    "original": "old-slug",
                    "replacement": "new-slug",
                    "note": "Use a clear title and stable URL.",
                    "status": status,
                    "createdAt": "<timestamp>"
                }
            }),
        )
    );
    Ok(())
}

#[rstest]
#[case::missing_fields(None, None, None, "reason", "title or slug must be provided")]
#[case::empty_title(
    Some(""),
    None,
    None,
    "reason",
    "title must be a non-empty single line"
)]
#[case::blank_title(
    Some(" 　"),
    None,
    None,
    "reason",
    "title must be a non-empty single line"
)]
#[case::line_feed(
    Some("one\ntwo"),
    None,
    None,
    "reason",
    "title must be a non-empty single line"
)]
#[case::carriage_return(
    Some("one\rtwo"),
    None,
    None,
    "reason",
    "title must be a non-empty single line"
)]
#[case::current_title(
    Some("設計メモ 😀"),
    None,
    None,
    "reason",
    "title must differ from the current title"
)]
#[case::empty_slug(
    None,
    Some(""),
    None,
    "reason",
    "slug must start with a letter or digit and contain only ASCII letters, digits, dots, underscores, or hyphens"
)]
#[case::leading_underscore(
    None,
    Some("_slug"),
    None,
    "reason",
    "slug must start with a letter or digit and contain only ASCII letters, digits, dots, underscores, or hyphens"
)]
#[case::leading_hyphen(
    None,
    Some("-slug"),
    None,
    "reason",
    "slug must start with a letter or digit and contain only ASCII letters, digits, dots, underscores, or hyphens"
)]
#[case::leading_dot(
    None,
    Some(".slug"),
    None,
    "reason",
    "slug must start with a letter or digit and contain only ASCII letters, digits, dots, underscores, or hyphens"
)]
#[case::invalid_character(
    None,
    Some("bad/slug"),
    None,
    "reason",
    "slug must start with a letter or digit and contain only ASCII letters, digits, dots, underscores, or hyphens"
)]
#[case::current_slug(
    None,
    Some("existing-slug"),
    Some("existing-slug"),
    "reason",
    "slug must differ from the current slug"
)]
#[case::same_title_rejects_slug(
    Some("設計メモ 😀"),
    Some("new-slug"),
    None,
    "reason",
    "title must differ from the current title"
)]
#[case::same_slug_rejects_title(
    Some("新しい題名"),
    Some("existing-slug"),
    Some("existing-slug"),
    "reason",
    "slug must differ from the current slug"
)]
#[case::empty_note(Some("新しい題名"), None, None, "", "note must not be empty")]
#[case::blank_note(Some("新しい題名"), None, None, " ", "note must not be empty")]
#[tokio::test]
async fn mcp_http_rejects_invalid_metadata_proposals_without_writing(
    #[future] metadata_app_with_sync: TestResult<(Router, SyncService)>,
    #[case] title: Option<&str>,
    #[case] slug: Option<&str>,
    #[case] current_slug: Option<&str>,
    #[case] note: &str,
    #[case] message: &str,
) -> TestResult {
    let (app, sync) = metadata_app_with_sync.await?;
    if let Some(current_slug) = current_slug {
        set_article_slug(&sync, current_slug).await?;
    }
    let mut arguments = json!({
        "id": ARTICLE_ID,
        "note": note,
        "request_id": "request-invalid-metadata"
    });
    if let Some(title) = title {
        arguments["title"] = json!(title);
    }
    if let Some(slug) = slug {
        arguments["slug"] = json!(slug);
    }
    let response = call_tool(&app, 1, "propose_article_metadata", arguments).await?;

    assert_eq!(
        (
            response,
            read_proposals_from_sync(&sync, "titleProposals").await?,
            read_proposals_from_sync(&sync, "slugProposals").await?,
        ),
        (
            json!({"jsonrpc": "2.0", "id": 1, "error": {"code": -32602, "message": message}}),
            json!({}),
            json!({}),
        )
    );
    Ok(())
}

#[rstest]
#[case::missing_article("missing-fixture-article")]
#[case::trashed_article("fixture-trashed-article")]
#[tokio::test]
async fn mcp_http_rejects_metadata_proposals_for_missing_or_trashed_articles(
    #[case] article_id: &str,
) -> TestResult {
    let app = make_mcp_app(true).await?;
    let response = call_tool(
        &app,
        1,
        "propose_article_metadata",
        json!({"id": article_id, "title": "新しい題名", "note": "reason", "request_id": "request-missing-metadata-article"}),
    )
    .await?;
    assert_eq!(
        response,
        json!({"jsonrpc": "2.0", "id": 1, "error": {"code": -32002, "message": "article not found"}})
    );
    Ok(())
}

#[rstest]
#[tokio::test]
async fn mcp_http_treats_a_missing_title_as_the_default_title(
    #[future] metadata_app_with_sync: TestResult<(Router, SyncService)>,
) -> TestResult {
    let (app, sync) = metadata_app_with_sync.await?;
    sync.mutate_documents(
        vec![("article-index".to_owned(), OffsetKind::Bytes)],
        |documents| {
            let index = &documents[0].1;
            let articles = index.get_or_insert_map("articles");
            let transaction = index.transact();
            let entry = articles
                .get(&transaction, ARTICLE_ID)
                .and_then(|entry| MapRef::try_from(entry).ok())
                .ok_or("fixture entry is missing")?;
            drop(transaction);
            entry.remove(&mut index.transact_mut(), "title");
            Ok::<_, &str>(())
        },
    )
    .await
    .map_err(|_| "failed to remove the title")?;
    let request_id = "request-default-title";
    let proposal_id = metadata_proposal_id(request_id);

    let same = call_tool(
        &app,
        1,
        "propose_article_metadata",
        json!({"id": ARTICLE_ID, "title": "Untitled article", "note": "reason", "request_id": "request-same-as-default"}),
    )
    .await?;
    let proposed = call_tool(
        &app,
        2,
        "propose_article_metadata",
        json!({"id": ARTICLE_ID, "title": "新しい題名", "note": "reason", "request_id": request_id}),
    )
    .await?;

    assert_eq!(
        (
            same,
            normalize_tool_call_response(proposed)?,
            read_proposals_from_sync(&sync, "titleProposals").await?,
            read_proposals_from_sync(&sync, "slugProposals").await?,
        ),
        (
            json!({"jsonrpc": "2.0", "id": 1, "error": {"code": -32602, "message": "title must differ from the current title"}}),
            expected_tool_call_response(2, json!({"id": proposal_id})),
            json!({
                proposal_id.clone(): {
                    "original": "Untitled article",
                    "replacement": "新しい題名",
                    "note": "reason",
                    "status": "pending",
                    "createdAt": "<timestamp>"
                }
            }),
            json!({}),
        )
    );
    Ok(())
}
