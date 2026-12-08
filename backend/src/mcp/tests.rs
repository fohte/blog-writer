use std::error::Error;

use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use indoc::indoc;
use serde_json::{Value, json};
use tower::ServiceExt;
use yrs::{Doc, Map, MapPrelim, OffsetKind, Options, ReadTxn, StateVector, Text, Transact};

use crate::{
    app::AppState, config::LlmConfig, host_origin::HostOriginPolicy, local_file_sync::sha256_hex,
    sync::SyncService,
};

const ARTICLE_ID: &str = "fixture-article";
const ARTICLE_BODY: &str = indoc! {"
    導入 😀
    # 見出し ☕️
    本文です。
    ```md
    # コード内
    ```
    ## 次の節
"};

#[tokio::test]
async fn mcp_http_reads_articles_with_search_headings_and_utf16_revision()
-> Result<(), Box<dyn Error + Send + Sync>> {
    let pool = crate::db::initialize(Some("sqlite::memory:")).await?;
    let state = AppState::new(None, LlmConfig::default(), Some(pool))?;
    let sync = state.sync.clone().ok_or("sync service is missing")?;
    seed_article(&sync).await?;
    let allowed_hosts = vec!["127.0.0.1:3000".to_owned()];
    let policy = HostOriginPolicy::new(allowed_hosts.clone(), vec![]);
    let app = crate::app_for_config(state.clone(), false, true, allowed_hosts, policy);

    let initialized = send_mcp(
        &app,
        "initialize",
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2026-07-28",
                "capabilities": {},
                "clientInfo": {"name": "fixture-client", "version": "1"}
            }
        }),
        None,
    )
    .await?;
    assert_eq!(initialized["result"]["protocolVersion"], "2026-07-28");
    assert_eq!(initialized["result"]["capabilities"]["tools"], json!({}));

    let listed_tools = send_mcp(
        &app,
        "tools/list",
        json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}),
        None,
    )
    .await?;
    let mut actual_annotations = listed_tools["result"]["tools"]
        .as_array()
        .ok_or_else(|| format!("tools/list did not return tools: {listed_tools}"))?
        .iter()
        .map(|tool| {
            (
                tool["name"].as_str().unwrap_or_default().to_owned(),
                tool["annotations"]["readOnlyHint"]
                    .as_bool()
                    .unwrap_or(false),
            )
        })
        .collect::<Vec<_>>();
    actual_annotations.sort();
    assert_eq!(
        actual_annotations,
        vec![
            ("get_article".to_owned(), true),
            ("get_body".to_owned(), true),
            ("list_articles".to_owned(), true),
        ]
    );

    let all_articles = send_mcp(
        &app,
        "tools/call",
        json!({
            "jsonrpc": "2.0",
            "id": 8,
            "method": "tools/call",
            "params": {"name": "list_articles", "arguments": {}}
        }),
        Some("tools/call"),
    )
    .await?;
    assert_eq!(
        all_articles["result"]["structuredContent"],
        json!([{
            "id": ARTICLE_ID,
            "title": "設計メモ 😀",
            "created_at": 10,
            "updated_at": 20
        }])
    );

    let search_result = send_mcp(
        &app,
        "tools/call",
        json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "list_articles", "arguments": {"query": "☕️"}}
        }),
        Some("tools/call"),
    )
    .await?;
    assert_eq!(
        search_result["result"]["structuredContent"],
        json!([{
            "id": ARTICLE_ID,
            "title": "設計メモ 😀",
            "created_at": 10,
            "updated_at": 20
        }]),
        "{search_result}"
    );

    let article_result = send_mcp(
        &app,
        "tools/call",
        json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {"name": "get_article", "arguments": {"id": ARTICLE_ID}}
        }),
        Some("tools/call"),
    )
    .await?;
    assert_eq!(
        article_result["result"]["structuredContent"],
        json!({
            "id": ARTICLE_ID,
            "title": "設計メモ 😀",
            "premise": {"audience": "読者", "purpose": "要点を整理", "claim": "確認可能な主張"},
            "headings": [
                {
                    "level": 1,
                    "text": "見出し ☕️",
                    "from": 6,
                    "to": 14,
                    "children": [{
                        "level": 2,
                        "text": "次の節",
                        "from": 38,
                        "to": 44,
                        "children": []
                    }]
                }
            ],
            "memos": [{
                "id": "fixture-memo",
                "text": "確認する",
                "order": 1.0,
                "state": "unorganized",
                "heading": null
            }],
            "sources": [{
                "id": "fixture-source",
                "kind": "url",
                "title": "参考資料",
                "url": "https://example.invalid/source",
                "file_name": null,
                "checked_at": "2026-01-02T00:00:00.000Z",
                "published_at": null,
                "status": "ready",
                "summary": "概要",
                "added_at": "2026-01-02T00:00:00.000Z"
            }],
            "findings": [{
                "id": "fixture-finding",
                "source_id": "fixture-source",
                "researched_heading": "見出し ☕️",
                "text": "要点",
                "quote": "短い引用"
            }]
        })
    );

    let body_result = send_mcp(
        &app,
        "tools/call",
        json!({
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {"name": "get_body", "arguments": {"id": ARTICLE_ID}}
        }),
        Some("tools/call"),
    )
    .await?;
    assert_eq!(
        body_result["result"]["structuredContent"],
        json!({
            "body": ARTICLE_BODY,
            "revision": sha256_hex(ARTICLE_BODY.as_bytes())
        })
    );

    let invalid_id = send_mcp(
        &app,
        "tools/call",
        json!({
            "jsonrpc": "2.0",
            "id": 6,
            "method": "tools/call",
            "params": {"name": "get_body", "arguments": {"id": " "}}
        }),
        Some("tools/call"),
    )
    .await?;
    assert_eq!(invalid_id["error"]["code"], -32602);

    let missing_article = send_mcp(
        &app,
        "tools/call",
        json!({
            "jsonrpc": "2.0",
            "id": 7,
            "method": "tools/call",
            "params": {"name": "get_body", "arguments": {"id": "missing-fixture"}}
        }),
        Some("tools/call"),
    )
    .await?;
    assert_eq!(missing_article["error"]["code"], -32002);

    let disabled_app = crate::app::router(
        state.clone(),
        HostOriginPolicy::new(vec!["127.0.0.1:3000".to_owned()], vec![]),
    );
    let disabled = disabled_app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/mcp")
                .header("host", "127.0.0.1:3000")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(disabled.status(), StatusCode::METHOD_NOT_ALLOWED);

    let api_only = crate::app_for_config(
        state,
        true,
        true,
        vec!["127.0.0.1:3000".to_owned()],
        HostOriginPolicy::new(vec!["127.0.0.1:3000".to_owned()], vec![]),
    );
    let hidden_mcp = api_only
        .oneshot(
            Request::builder()
                .uri("/mcp")
                .header("host", "127.0.0.1:3000")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(hidden_mcp.status(), StatusCode::NOT_FOUND);
    Ok(())
}

async fn send_mcp(
    app: &axum::Router,
    method: &str,
    mut payload: Value,
    mcp_method: Option<&str>,
) -> Result<Value, Box<dyn Error + Send + Sync>> {
    if method != "initialize"
        && let Some(params) = payload.get_mut("params").and_then(Value::as_object_mut)
    {
        params.insert(
            "_meta".to_owned(),
            json!({
                "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                "io.modelcontextprotocol/clientCapabilities": {}
            }),
        );
    }
    let mut builder = Request::builder()
        .method("POST")
        .uri("/mcp")
        .header("host", "127.0.0.1:3000")
        .header("content-type", "application/json")
        .header("accept", "application/json, text/event-stream")
        .header("mcp-protocol-version", "2026-07-28");
    if let Some(mcp_method) = mcp_method {
        builder = builder.header("mcp-method", mcp_method);
    } else {
        builder = builder.header("mcp-method", method);
    }
    if method == "tools/call"
        && let Some(name) = payload["params"]["name"].as_str()
    {
        builder = builder.header("mcp-name", name);
    }
    let response = app
        .clone()
        .oneshot(builder.body(Body::from(serde_json::to_vec(&payload)?))?)
        .await?;
    let bytes = to_bytes(response.into_body(), usize::MAX).await?;
    let text = std::str::from_utf8(&bytes)?;
    if let Some(data) = text.lines().find_map(|line| line.strip_prefix("data: ")) {
        Ok(serde_json::from_str(data)?)
    } else {
        Ok(serde_json::from_str(text)?)
    }
}

async fn seed_article(sync: &SyncService) -> Result<(), Box<dyn Error + Send + Sync>> {
    let index_document = sync.open_document("article-index").await?;
    let index = Doc::new();
    let articles = index.get_or_insert_map("articles");
    let entry = articles.insert(&mut index.transact_mut(), ARTICLE_ID, MapPrelim::default());
    entry.insert(&mut index.transact_mut(), "title", "設計メモ 😀");
    entry.insert(&mut index.transact_mut(), "createdAt", 10_i64);
    entry.insert(&mut index.transact_mut(), "updatedAt", 20_i64);

    let trashed = articles.insert(
        &mut index.transact_mut(),
        "trashed-fixture",
        MapPrelim::default(),
    );
    trashed.insert(&mut index.transact_mut(), "title", "破棄済みの記事");
    trashed.insert(&mut index.transact_mut(), "trashedAt", 30_i64);
    let update = index
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    index_document.apply_update(&update).await?;

    let article_document = sync.open_document(ARTICLE_ID).await?;
    let article = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    article
        .get_or_insert_text("body")
        .insert(&mut article.transact_mut(), 0, ARTICLE_BODY);
    let premise = article.get_or_insert_map("premise");
    premise.insert(&mut article.transact_mut(), "audience", "読者");
    premise.insert(&mut article.transact_mut(), "purpose", "要点を整理");
    premise.insert(&mut article.transact_mut(), "claim", "確認可能な主張");
    let memos = article.get_or_insert_map("memos");
    let memo = memos.insert(
        &mut article.transact_mut(),
        "fixture-memo",
        MapPrelim::default(),
    );
    memo.insert(&mut article.transact_mut(), "text", "確認する");
    memo.insert(&mut article.transact_mut(), "order", 1_i64);
    let sources = article.get_or_insert_map("sources");
    let source = sources.insert(
        &mut article.transact_mut(),
        "fixture-source",
        MapPrelim::default(),
    );
    source.insert(&mut article.transact_mut(), "kind", "url");
    source.insert(&mut article.transact_mut(), "title", "参考資料");
    source.insert(
        &mut article.transact_mut(),
        "url",
        "https://example.invalid/source",
    );
    source.insert(
        &mut article.transact_mut(),
        "checkedAt",
        "2026-01-02T00:00:00.000Z",
    );
    source.insert(&mut article.transact_mut(), "status", "ready");
    source.insert(&mut article.transact_mut(), "summary", "概要");
    source.insert(
        &mut article.transact_mut(),
        "addedAt",
        "2026-01-02T00:00:00.000Z",
    );
    let findings = article.get_or_insert_map("findings");
    let finding = findings.insert(
        &mut article.transact_mut(),
        "fixture-finding",
        MapPrelim::default(),
    );
    finding.insert(&mut article.transact_mut(), "sourceId", "fixture-source");
    finding.insert(
        &mut article.transact_mut(),
        "researchedHeading",
        "見出し ☕️",
    );
    finding.insert(&mut article.transact_mut(), "text", "要点");
    finding.insert(&mut article.transact_mut(), "quote", "短い引用");
    let update = article
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    article_document.apply_update(&update).await?;
    Ok(())
}
