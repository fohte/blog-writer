use yrs::types::ToJson;

use super::*;

fn title_proposal_id(request_id: &str) -> String {
    format!(
        "mcp-title-proposal-{}",
        sha256_hex(format!("blog-writer:mcp:propose-title:{request_id}").as_bytes())
    )
}

/// The stored map exactly as the editor reads it.
async fn read_title_proposals_from_sync(sync: &SyncService) -> TestResult<Value> {
    let document = sync.open_document(ARTICLE_ID.to_owned()).await?;
    let doc = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    doc.transact_mut()
        .apply_update(Update::decode_v1(&document.encode_state().await)?)?;
    let proposals = doc.get_or_insert_map("titleProposals");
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

#[rstest]
#[case::titled("設計メモ 😀")]
#[case::empty_title("")]
#[tokio::test]
async fn mcp_http_proposes_a_title_without_changing_it(#[case] current: &str) -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    set_article_title(&sync, current).await?;
    let proposal_id = title_proposal_id("request-title");

    let proposed = call_tool(
        &app,
        1,
        "propose_title",
        json!({"id": ARTICLE_ID, "title": "新しい題名", "note": "Say what it covers.", "request_id": "request-title"}),
    )
    .await?;
    let article = call_tool(&app, 2, "get_article", json!({"id": ARTICLE_ID})).await?;
    let articles = call_tool(&app, 3, "list_articles", json!({})).await?;

    let mut expected_article = fixture_article_detail(vec![
        json!({"id": "fixture-adopted-memo", "text": "採用する", "order": 1.0, "state": "adopted", "heading": "見出し ☕️"}),
        json!({"id": "fixture-dismissed-memo", "text": "保留する", "order": 2.0, "state": "dismissed", "heading": null}),
        json!({"id": "fixture-unorganized-memo", "text": "確認する", "order": 3.0, "state": "unorganized", "heading": null}),
        json!({"id": "fixture-stale-anchor-memo", "text": "更新後の見出しを確認する", "order": 4.0, "state": "unorganized", "heading": null}),
    ]);
    expected_article["title"] = json!(current);
    expected_article["title_proposals"] = json!([{
        "id": proposal_id,
        "original": current,
        "replacement": "新しい題名",
        "note": "Say what it covers.",
        "status": "pending"
    }]);
    assert_eq!(
        (
            normalize_tool_call_response(proposed)?,
            normalize_tool_call_response(article)?,
            normalize_article_update_timestamp(
                normalize_tool_call_response(articles)?,
                ARTICLE_ID,
                20
            ),
            read_title_proposals_from_sync(&sync).await?,
        ),
        (
            expected_tool_call_response(1, json!({"id": proposal_id})),
            expected_tool_call_response(2, expected_article),
            expected_tool_call_response(
                3,
                json!({
                    "articles": [
                        {"id": ARTICLE_ID, "title": current, "created_at": 10, "updated_at": "newer"},
                        {"id": SECOND_ARTICLE_ID, "title": "MCP Planning", "created_at": 30, "updated_at": null}
                    ]
                })
            ),
            json!({
                proposal_id.clone(): {
                    "original": current,
                    "replacement": "新しい題名",
                    "note": "Say what it covers.",
                    "status": "pending",
                    "createdAt": "<timestamp>"
                }
            }),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_retries_an_accepted_title_proposal_without_restoring_it() -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let proposal_id = title_proposal_id("request-title-retry");
    let arguments = json!({"id": ARTICLE_ID, "title": "新しい題名", "note": "Say what it covers.", "request_id": "request-title-retry"});

    let first = call_tool(&app, 1, "propose_title", arguments.clone()).await?;
    update_document_map_string(
        &sync,
        ARTICLE_ID,
        "titleProposals",
        &proposal_id,
        "status",
        "accepted",
        OffsetKind::Utf16,
    )
    .await?;
    set_article_title(&sync, "新しい題名").await?;
    let retry = call_tool(&app, 2, "propose_title", arguments).await?;

    assert_eq!(
        (
            normalize_tool_call_response(first)?,
            normalize_tool_call_response(retry)?,
            read_title_proposals_from_sync(&sync).await?,
        ),
        (
            expected_tool_call_response(1, json!({"id": proposal_id})),
            expected_tool_call_response(2, json!({"id": proposal_id})),
            json!({
                proposal_id.clone(): {
                    "original": "設計メモ 😀",
                    "replacement": "新しい題名",
                    "note": "Say what it covers.",
                    "status": "accepted",
                    "createdAt": "<timestamp>"
                }
            }),
        )
    );
    Ok(())
}

#[rstest]
#[case::empty_title("", "reason", "title must be a non-empty single line")]
#[case::blank_title(" 　", "reason", "title must be a non-empty single line")]
#[case::line_feed("one\ntwo", "reason", "title must be a non-empty single line")]
#[case::carriage_return("one\rtwo", "reason", "title must be a non-empty single line")]
#[case::current_title("設計メモ 😀", "reason", "title must differ from the current title")]
#[case::empty_note("新しい題名", "", "note must not be empty")]
#[case::blank_note("新しい題名", " ", "note must not be empty")]
#[tokio::test]
async fn mcp_http_rejects_invalid_title_proposals_without_writing(
    #[case] title: &str,
    #[case] note: &str,
    #[case] message: &str,
) -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let response = call_tool(
        &app,
        1,
        "propose_title",
        json!({"id": ARTICLE_ID, "title": title, "note": note, "request_id": "request-invalid-title"}),
    )
    .await?;
    assert_eq!(
        (response, read_title_proposals_from_sync(&sync).await?),
        (
            json!({"jsonrpc": "2.0", "id": 1, "error": {"code": -32602, "message": message}}),
            json!({}),
        )
    );
    Ok(())
}

#[rstest]
#[case::missing_article("missing-fixture-article")]
#[case::trashed_article("fixture-trashed-article")]
#[tokio::test]
async fn mcp_http_rejects_title_proposals_for_missing_or_trashed_articles(
    #[case] article_id: &str,
) -> TestResult {
    let app = make_mcp_app(true).await?;
    let response = call_tool(
        &app,
        1,
        "propose_title",
        json!({"id": article_id, "title": "新しい題名", "note": "reason", "request_id": "request-missing-title-article"}),
    )
    .await?;
    assert_eq!(
        response,
        json!({"jsonrpc": "2.0", "id": 1, "error": {"code": -32002, "message": "article not found"}})
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_treats_a_missing_title_as_the_default_title() -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    sync.mutate_documents(
        vec![("article-index".to_owned(), OffsetKind::Bytes)],
        |documents| {
            let index = &documents[0].1;
            let articles = index.get_or_insert_map("articles");
            let entry = articles
                .get(&index.transact(), ARTICLE_ID)
                .and_then(|entry| MapRef::try_from(entry).ok())
                .ok_or("fixture entry is missing")?;
            entry.remove(&mut index.transact_mut(), "title");
            Ok::<_, &str>(())
        },
    )
    .await
    .map_err(|_| "failed to remove the title")?;
    let proposal_id = title_proposal_id("request-default-title");

    let same = call_tool(
        &app,
        1,
        "propose_title",
        json!({"id": ARTICLE_ID, "title": "Untitled article", "note": "reason", "request_id": "request-same-as-default"}),
    )
    .await?;
    let proposed = call_tool(
        &app,
        2,
        "propose_title",
        json!({"id": ARTICLE_ID, "title": "新しい題名", "note": "reason", "request_id": "request-default-title"}),
    )
    .await?;

    assert_eq!(
        (
            same,
            normalize_tool_call_response(proposed)?,
            read_title_proposals_from_sync(&sync).await?,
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
        )
    );
    Ok(())
}
