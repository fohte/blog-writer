use super::*;
use indoc::indoc;

#[tokio::test]
async fn mcp_memo_tools_create_and_read_the_exact_memo_with_a_lightweight_article_summary()
-> TestResult {
    let app = make_mcp_app(true).await?;
    let request_id = "request-create-memo-exact-content";
    let memo_id = format!(
        "mcp-memo-{}",
        sha256_hex(format!("blog-writer:mcp:create-memo:{request_id}").as_bytes())
    );
    let created = call_tool(
        &app,
        1,
        "create_memo",
        json!({
            "id": ARTICLE_ID,
            "title": "# 調査メモ 😀",
            "content": indoc! {"
                日本語 😀
                本文"},
            "request_id": request_id
        }),
    )
    .await?;
    let article = call_tool(&app, 2, "get_article", json!({"id": ARTICLE_ID})).await?;
    let memo = call_tool(
        &app,
        3,
        "get_memo",
        json!({"id": ARTICLE_ID, "memo_id": memo_id}),
    )
    .await?;

    assert_eq!(
        (
            normalize_tool_call_response(created)?,
            normalize_tool_call_response(article)?,
            normalize_tool_call_response(memo)?,
        ),
        (
            expected_tool_call_response(1, json!({"id": memo_id})),
            {
                let mut detail = fixture_article_detail(vec![
                    memo_json("fixture-adopted-memo", "採用する"),
                    memo_json("fixture-unorganized-memo", "確認する"),
                    memo_json("fixture-stale-anchor-memo", "更新後の見出しを確認する"),
                ]);
                detail["memos"]
                    .as_array_mut()
                    .ok_or("memo summary is not an array")?
                    .push(json!({"id": memo_id, "title": "# 調査メモ 😀", "character_count": 8}));
                expected_tool_call_response(2, detail)
            },
            expected_tool_call_response(
                3,
                json!({
                    "id": memo_id,
                    "title": "# 調査メモ 😀",
                    "content": indoc! {"
                        日本語 😀
                        本文"}
                }),
            ),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_update_memo_replaces_then_appends_and_allows_an_empty_title() -> TestResult {
    let app = make_mcp_app(true).await?;
    let memo_id = create_test_memo(
        &app,
        "request-update-replace-and-append",
        "元の題",
        "始点 😀 / 対象 / 終点",
    )
    .await?;
    let updated = call_tool(
        &app,
        4,
        "update_memo",
        json!({
            "id": ARTICLE_ID,
            "memo_id": memo_id,
            "request_id": "request-update-replace-and-append-result",
            "title": "",
            "replace": {"original": "対象", "replacement": "更新"},
            "append": "追記"
        }),
    )
    .await?;
    let memo = call_tool(
        &app,
        5,
        "get_memo",
        json!({"id": ARTICLE_ID, "memo_id": memo_id}),
    )
    .await?;

    assert_eq!(
        (
            normalize_tool_call_response(updated)?,
            normalize_tool_call_response(memo)?,
        ),
        (
            expected_tool_call_response(4, json!({"id": memo_id})),
            expected_tool_call_response(
                5,
                json!({
                    "id": memo_id,
                    "title": "",
                    "content": indoc! {"
                        始点 😀 / 更新 / 終点

                        追記"}
                }),
            ),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_update_memo_retries_do_not_overwrite_later_edits() -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let memo_id = create_test_memo(
        &app,
        "request-create-for-retry",
        "Initial",
        "alpha body omega",
    )
    .await?;
    let request_id = "request-update-memo-once";
    let first = call_tool(
        &app,
        6,
        "update_memo",
        json!({
            "id": ARTICLE_ID,
            "memo_id": memo_id,
            "request_id": request_id,
            "title": "First update",
            "replace": {"original": "body", "replacement": "section"},
            "append": "tail"
        }),
    )
    .await?;
    update_document_map_string(
        &sync,
        ARTICLE_ID,
        "memos",
        &memo_id,
        "title",
        "UI title",
        OffsetKind::Utf16,
    )
    .await?;
    let retried = call_tool(
        &app,
        7,
        "update_memo",
        json!({
            "id": ARTICLE_ID,
            "memo_id": memo_id,
            "request_id": request_id,
            "title": "Retry title",
            "replace": {"original": "missing", "replacement": "ignored"},
            "append": "ignored"
        }),
    )
    .await?;
    let memo = call_tool(
        &app,
        8,
        "get_memo",
        json!({"id": ARTICLE_ID, "memo_id": memo_id}),
    )
    .await?;

    assert_eq!(
        (
            normalize_tool_call_response(first)?,
            normalize_tool_call_response(retried)?,
            normalize_tool_call_response(memo)?,
        ),
        (
            expected_tool_call_response(6, json!({"id": memo_id})),
            expected_tool_call_response(7, json!({"id": memo_id})),
            expected_tool_call_response(
                8,
                json!({
                    "id": memo_id,
                    "title": "UI title",
                    "content": indoc! {"
                        alpha section omega

                        tail"}
                }),
            ),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_update_memo_merges_a_concurrent_utf16_text_edit() -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let memo_id =
        create_test_memo(&app, "request-create-for-merge", "Merge", "前 😀 middle 後").await?;
    let article = sync.open_document(ARTICLE_ID.to_owned()).await?;
    let client = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    client
        .transact_mut()
        .apply_update(Update::decode_v1(&article.encode_state().await)?)?;
    let client_state = client.transact().state_vector();
    let memos = client.get_or_insert_map("memos");
    let memo = memos
        .get(&client.transact(), &memo_id)
        .and_then(|value| MapRef::try_from(value).ok())
        .ok_or("created memo is missing from the client copy")?;
    let content = memo
        .get(&client.transact(), "content")
        .and_then(|value| yrs::TextRef::try_from(value).ok())
        .ok_or("created memo content is missing from the client copy")?;
    content.insert(&mut client.transact_mut(), 1, "UI");
    let concurrent_update = client.transact().encode_diff_v1(&client_state);

    let updated = call_tool(
        &app,
        9,
        "update_memo",
        json!({
            "id": ARTICLE_ID,
            "memo_id": memo_id,
            "request_id": "request-replace-middle",
            "replace": {"original": "middle", "replacement": "updated"}
        }),
    )
    .await?;
    article.apply_update(&concurrent_update).await?;
    let memo_result = call_tool(
        &app,
        10,
        "get_memo",
        json!({"id": ARTICLE_ID, "memo_id": memo_id}),
    )
    .await?;

    assert_eq!(
        (
            normalize_tool_call_response(updated)?,
            normalize_tool_call_response(memo_result)?,
        ),
        (
            expected_tool_call_response(9, json!({"id": memo_id})),
            expected_tool_call_response(
                10,
                json!({"id": memo_id, "title": "Merge", "content": "前UI 😀 updated 後"}),
            ),
        )
    );
    Ok(())
}

#[rstest]
#[case::no_changes(json!({}), -32602, "at least one memo change must be provided")]
#[case::title_with_newline(json!({"title": indoc! {"
    two
    lines"}}), -32602, "memo title must not contain newline characters")]
#[case::unicode_line_separator(json!({"title": "two\u{2028}lines"}), -32602, "memo title must not contain newline characters")]
#[case::empty_original(json!({"replace": {"original": "", "replacement": "text"}}), -32602, "memo replacement original must not be empty")]
#[case::blank_append(json!({"append": "  "}), -32602, "memo append must not be blank")]
#[case::missing_original(json!({"title": "Changed", "replace": {"original": "absent", "replacement": "value"}}), -32010, "memo replacement text was not found; reread the memo and retry with its current text")]
#[case::ambiguous_original(json!({"title": "Changed", "replace": {"original": "cat", "replacement": "value"}}), -32011, "memo replacement text occurs more than once; reread the memo and choose unique text")]
#[tokio::test]
async fn mcp_update_memo_rejects_invalid_changes_without_partial_updates(
    #[case] changes: Value,
    #[case] code: i64,
    #[case] message: &str,
) -> TestResult {
    let app = make_mcp_app(true).await?;
    let memo_id = create_test_memo(
        &app,
        "request-invalid-update-source",
        "Original",
        "alpha cat scatter",
    )
    .await?;
    let mut arguments = json!({
        "id": ARTICLE_ID,
        "memo_id": memo_id,
        "request_id": "request-invalid-memo-change"
    });
    arguments
        .as_object_mut()
        .ok_or("update arguments are not an object")?
        .extend(
            changes
                .as_object()
                .ok_or("change arguments are not an object")?
                .clone(),
        );
    let response = call_tool(&app, 11, "update_memo", arguments).await?;
    let memo = call_tool(
        &app,
        12,
        "get_memo",
        json!({"id": ARTICLE_ID, "memo_id": memo_id}),
    )
    .await?;

    assert_eq!(
        (response, normalize_tool_call_response(memo)?),
        (
            json!({"jsonrpc": "2.0", "id": 11, "error": {"code": code, "message": message}}),
            expected_tool_call_response(
                12,
                json!({"id": memo_id, "title": "Original", "content": "alpha cat scatter"}),
            ),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_get_and_update_memo_use_the_same_not_found_error_for_missing_or_dismissed_memos()
-> TestResult {
    let app = make_mcp_app(true).await?;
    let missing = call_tool(
        &app,
        13,
        "get_memo",
        json!({"id": ARTICLE_ID, "memo_id": "missing-memo"}),
    )
    .await?;
    let dismissed = call_tool(
        &app,
        14,
        "get_memo",
        json!({"id": ARTICLE_ID, "memo_id": "fixture-dismissed-memo"}),
    )
    .await?;
    let update_dismissed = call_tool(
        &app,
        15,
        "update_memo",
        json!({
            "id": ARTICLE_ID,
            "memo_id": "fixture-dismissed-memo",
            "request_id": "request-update-dismissed",
            "title": "Changed"
        }),
    )
    .await?;

    assert_eq!(
        (missing, dismissed, update_dismissed),
        (
            json!({"jsonrpc": "2.0", "id": 13, "error": {"code": -32002, "message": "memo not found"}}),
            json!({"jsonrpc": "2.0", "id": 14, "error": {"code": -32002, "message": "memo not found"}}),
            json!({"jsonrpc": "2.0", "id": 15, "error": {"code": -32002, "message": "memo not found"}}),
        )
    );
    Ok(())
}

#[rstest]
#[case::empty_content("", "next", "next")]
#[case::one_trailing_newline(
    indoc! {"
        line
    "},
    "next",
    indoc! {"
        line

        next"}
)]
#[case::leading_newline_in_append(
    "line",
    indoc! {"

        next"},
    indoc! {"
        line

        next"}
)]
#[case::existing_blank_line(
    indoc! {"
        line

    "},
    "next",
    indoc! {"
        line

        next"}
)]
#[tokio::test]
async fn mcp_update_memo_append_adds_only_the_missing_blank_line(
    #[case] content: &str,
    #[case] append: &str,
    #[case] expected: &str,
) -> TestResult {
    let app = make_mcp_app(true).await?;
    let memo_id =
        create_test_memo(&app, "request-create-append-boundary", "Append", content).await?;
    let updated = call_tool(
        &app,
        16,
        "update_memo",
        json!({
            "id": ARTICLE_ID,
            "memo_id": memo_id,
            "request_id": "request-append-boundary",
            "append": append
        }),
    )
    .await?;
    let memo = call_tool(
        &app,
        17,
        "get_memo",
        json!({"id": ARTICLE_ID, "memo_id": memo_id}),
    )
    .await?;

    assert_eq!(
        (
            normalize_tool_call_response(updated)?,
            normalize_tool_call_response(memo)?,
        ),
        (
            expected_tool_call_response(16, json!({"id": memo_id})),
            expected_tool_call_response(
                17,
                json!({
                    "id": memo_id,
                    "title": "Append",
                    "content": expected
                }),
            ),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_update_memo_updates_the_article_timestamp() -> TestResult {
    let app = make_mcp_app(true).await?;
    let memo_id =
        create_test_memo(&app, "request-create-for-timestamp", "Timestamp", "body").await?;
    let articles_before =
        normalize_tool_call_response(call_tool(&app, 19, "list_articles", json!({})).await?)?;
    let previous_updated_at = articles_before["result"]["structuredContent"]["articles"]
        .as_array()
        .and_then(|articles| articles.iter().find(|article| article["id"] == ARTICLE_ID))
        .and_then(|article| article["updated_at"].as_i64())
        .ok_or("created memo article has no update timestamp")?;
    let updated = call_tool(
        &app,
        20,
        "update_memo",
        json!({
            "id": ARTICLE_ID,
            "memo_id": memo_id,
            "request_id": "request-update-for-timestamp",
            "title": "Updated"
        }),
    )
    .await?;
    let articles_after = normalize_article_update_timestamp(
        normalize_tool_call_response(call_tool(&app, 21, "list_articles", json!({})).await?)?,
        ARTICLE_ID,
        previous_updated_at,
    );

    assert_eq!(
        (normalize_tool_call_response(updated)?, articles_after),
        (
            expected_tool_call_response(20, json!({"id": memo_id})),
            expected_tool_call_response(
                21,
                json!({
                    "articles": [
                        {"id": ARTICLE_ID, "title": "設計メモ 😀", "created_at": 10, "updated_at": "newer"},
                        {"id": SECOND_ARTICLE_ID, "title": "MCP Planning", "created_at": 30, "updated_at": null}
                    ]
                }),
            ),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_update_memo_allows_an_empty_replacement_to_delete_text() -> TestResult {
    let app = make_mcp_app(true).await?;
    let memo_id = create_test_memo(
        &app,
        "request-create-for-deletion",
        "Delete",
        "keep remove keep",
    )
    .await?;
    let updated = call_tool(
        &app,
        22,
        "update_memo",
        json!({
            "id": ARTICLE_ID,
            "memo_id": memo_id,
            "request_id": "request-delete-memo-text",
            "replace": {"original": "remove ", "replacement": ""}
        }),
    )
    .await?;
    let memo = call_tool(
        &app,
        23,
        "get_memo",
        json!({"id": ARTICLE_ID, "memo_id": memo_id}),
    )
    .await?;

    assert_eq!(
        (
            normalize_tool_call_response(updated)?,
            normalize_tool_call_response(memo)?,
        ),
        (
            expected_tool_call_response(22, json!({"id": memo_id})),
            expected_tool_call_response(
                23,
                json!({"id": memo_id, "title": "Delete", "content": "keep keep"}),
            ),
        )
    );
    Ok(())
}

async fn create_test_memo(
    app: &axum::Router,
    request_id: &str,
    title: &str,
    content: &str,
) -> TestResult<String> {
    let memo_id = format!(
        "mcp-memo-{}",
        sha256_hex(format!("blog-writer:mcp:create-memo:{request_id}").as_bytes())
    );
    let response = call_tool(
        app,
        18,
        "create_memo",
        json!({
            "id": ARTICLE_ID,
            "title": title,
            "content": content,
            "request_id": request_id
        }),
    )
    .await?;
    assert_eq!(
        normalize_tool_call_response(response)?,
        expected_tool_call_response(18, json!({"id": memo_id}))
    );
    Ok(memo_id)
}
