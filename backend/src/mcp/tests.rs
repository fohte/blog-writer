use std::error::Error;

use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use indoc::indoc;
use rstest::rstest;
use serde_json::{Value, json};
use tower::ServiceExt;
use yrs::{
    Any, Assoc, ClientID, Doc, IndexedSequence, Map, MapPrelim, MapRef, OffsetKind, Options,
    ReadTxn, StateVector, Text, Transact,
};

use crate::{
    app::AppState, config::LlmConfig, host_origin::HostOriginPolicy, local_file_sync::sha256_hex,
    sync::SyncService,
};

type TestResult<T = ()> = Result<T, Box<dyn Error + Send + Sync>>;

const ARTICLE_ID: &str = "fixture-article";
const SECOND_ARTICLE_ID: &str = "fixture-second-article";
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
async fn mcp_http_initializes_and_lists_read_only_tools() -> TestResult {
    let app = make_mcp_app(false).await?;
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
    )
    .await?;
    assert_eq!(
        initialized,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "result": {
                "protocolVersion": "2026-07-28",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "blog-writer", "version": "0.1.0"}
            }
        })
    );

    let listed_tools = send_mcp(
        &app,
        "tools/list",
        json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}),
    )
    .await?;
    assert_eq!(normalize_tool_list(listed_tools), expected_tool_list());
    Ok(())
}

#[tokio::test]
async fn mcp_http_lists_live_articles_and_searches_titles_and_bodies() -> TestResult {
    let app = make_mcp_app(true).await?;

    let all_articles = call_tool(&app, 8, "list_articles", json!({})).await?;
    assert_eq!(
        normalize_tool_call_response(all_articles)?,
        expected_tool_call_response(
            8,
            json!({
                "articles": [
                    {
                        "id": ARTICLE_ID,
                        "title": "設計メモ 😀",
                        "created_at": 10,
                        "updated_at": 20
                    },
                    {
                        "id": SECOND_ARTICLE_ID,
                        "title": "MCP Planning",
                        "created_at": 30,
                        "updated_at": null
                    }
                ]
            }),
        )
    );

    let title_match = call_tool(&app, 9, "list_articles", json!({"query": "mCp"})).await?;
    assert_eq!(
        normalize_tool_call_response(title_match)?,
        expected_tool_call_response(
            9,
            json!({
                "articles": [{
                    "id": SECOND_ARTICLE_ID,
                    "title": "MCP Planning",
                    "created_at": 30,
                    "updated_at": null
                }]
            }),
        )
    );

    let body_match = call_tool(&app, 10, "list_articles", json!({"query": "☕️"})).await?;
    assert_eq!(
        normalize_tool_call_response(body_match)?,
        expected_tool_call_response(
            10,
            json!({
                "articles": [{
                    "id": ARTICLE_ID,
                    "title": "設計メモ 😀",
                    "created_at": 10,
                    "updated_at": 20
                }]
            }),
        )
    );

    let no_match = call_tool(&app, 11, "list_articles", json!({"query": "missing term"})).await?;
    assert_eq!(
        normalize_tool_call_response(no_match)?,
        expected_tool_call_response(11, json!({"articles": []}))
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_reads_article_details_and_memo_states() -> TestResult {
    let app = make_mcp_app(true).await?;
    let article = call_tool(&app, 12, "get_article", json!({"id": ARTICLE_ID})).await?;
    assert_eq!(
        normalize_tool_call_response(article)?,
        expected_tool_call_response(
            12,
            json!({
                "id": ARTICLE_ID,
                "title": "設計メモ 😀",
                "premise": {
                    "audience": "読者",
                    "purpose": "要点を整理",
                    "claim": "確認可能な主張"
                },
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
                "memos": [
                    {
                        "id": "fixture-adopted-memo",
                        "text": "採用する",
                        "order": 1.0,
                        "state": "adopted",
                        "heading": "見出し ☕️"
                    },
                    {
                        "id": "fixture-dismissed-memo",
                        "text": "保留する",
                        "order": 2.0,
                        "state": "dismissed",
                        "heading": null
                    },
                    {
                        "id": "fixture-unorganized-memo",
                        "text": "確認する",
                        "order": 3.0,
                        "state": "unorganized",
                        "heading": null
                    },
                    {
                        "id": "fixture-stale-anchor-memo",
                        "text": "更新後の見出しを確認する",
                        "order": 4.0,
                        "state": "unorganized",
                        "heading": null
                    }
                ],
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
            }),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_reads_body_and_returns_its_sha256_revision() -> TestResult {
    let app = make_mcp_app(true).await?;
    let body = call_tool(&app, 13, "get_body", json!({"id": ARTICLE_ID})).await?;
    assert_eq!(
        normalize_tool_call_response(body)?,
        expected_tool_call_response(
            13,
            json!({
                "body": ARTICLE_BODY,
                "revision": sha256_hex(ARTICLE_BODY.as_bytes())
            }),
        )
    );
    Ok(())
}

#[rstest]
#[case::blank_id(
    " ",
    json!({
        "jsonrpc": "2.0",
        "id": 14,
        "error": {"code": -32602, "message": "article id must not be empty"}
    })
)]
#[case::missing_article(
    "missing-fixture-article",
    json!({
        "jsonrpc": "2.0",
        "id": 14,
        "error": {"code": -32002, "message": "article not found"}
    })
)]
#[tokio::test]
async fn mcp_http_distinguishes_invalid_and_missing_article_ids(
    #[case] article_id: &str,
    #[case] expected: Value,
) -> TestResult {
    let app = make_mcp_app(true).await?;
    let response = call_tool(&app, 14, "get_body", json!({"id": article_id})).await?;
    assert_eq!(response, expected);
    Ok(())
}

#[rstest]
#[case::get_article("get_article")]
#[case::get_body("get_body")]
#[tokio::test]
async fn mcp_http_rejects_trashed_articles(#[case] tool_name: &str) -> TestResult {
    let app = make_mcp_app(true).await?;
    let response = call_tool(
        &app,
        15,
        tool_name,
        json!({"id": "fixture-trashed-article"}),
    )
    .await?;
    assert_eq!(
        response,
        json!({
            "jsonrpc": "2.0",
            "id": 15,
            "error": {"code": -32002, "message": "article not found"}
        })
    );
    Ok(())
}

#[rstest]
#[case::allowed_public_host("mcp.example.com", StatusCode::OK)]
#[case::rejects_unlisted_public_host("unlisted.example.com", StatusCode::FORBIDDEN)]
#[tokio::test]
async fn mcp_endpoint_enforces_allowed_public_hosts(
    #[case] request_host: &str,
    #[case] expected_status: StatusCode,
) -> TestResult {
    let allowed_hosts = vec!["mcp.example.com".to_owned()];
    let app = make_mcp_app_with_allowed_hosts(false, allowed_hosts).await?;
    let response = mcp_http_response(
        &app,
        "initialize",
        json!({
            "jsonrpc": "2.0",
            "id": 16,
            "method": "initialize",
            "params": {
                "protocolVersion": "2026-07-28",
                "capabilities": {},
                "clientInfo": {"name": "fixture-client", "version": "1"}
            }
        }),
        request_host,
    )
    .await?;
    assert_eq!(response.status(), expected_status);
    Ok(())
}

#[tokio::test]
async fn mcp_endpoint_is_disabled_by_default() -> TestResult {
    let allowed_hosts = vec!["127.0.0.1:3000".to_owned()];
    let app = crate::app_for_config(
        AppState::default(),
        false,
        false,
        allowed_hosts.clone(),
        HostOriginPolicy::new(allowed_hosts, vec![]),
    );
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/mcp")
                .header("host", "127.0.0.1:3000")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
    Ok(())
}

#[tokio::test]
async fn mcp_endpoint_is_unavailable_in_llm_api_only_mode() -> TestResult {
    let allowed_hosts = vec!["127.0.0.1:3000".to_owned()];
    let app = crate::app_for_config(
        AppState::default(),
        true,
        true,
        allowed_hosts.clone(),
        HostOriginPolicy::new(allowed_hosts, vec![]),
    );
    let response = app
        .oneshot(
            Request::builder()
                .uri("/mcp")
                .header("host", "127.0.0.1:3000")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    Ok(())
}

async fn make_mcp_app(seed_articles: bool) -> TestResult<axum::Router> {
    make_mcp_app_with_allowed_hosts(seed_articles, vec!["127.0.0.1:3000".to_owned()]).await
}

async fn make_mcp_app_with_allowed_hosts(
    seed_articles: bool,
    allowed_hosts: Vec<String>,
) -> TestResult<axum::Router> {
    let pool = crate::db::initialize(Some("sqlite::memory:")).await?;
    let state = AppState::new(None, LlmConfig::default(), Some(pool))?;
    if seed_articles {
        let sync = state.sync.as_ref().ok_or("sync service is missing")?;
        seed_articles_for_mcp(sync).await?;
    }
    Ok(crate::app_for_config(
        state,
        false,
        true,
        allowed_hosts.clone(),
        HostOriginPolicy::new(allowed_hosts, vec![]),
    ))
}

async fn send_mcp(app: &axum::Router, method: &str, payload: Value) -> TestResult<Value> {
    let response = mcp_http_response(app, method, payload, "127.0.0.1:3000").await?;
    let bytes = to_bytes(response.into_body(), usize::MAX).await?;
    let text = std::str::from_utf8(&bytes)?;
    if let Some(data) = text.lines().find_map(|line| line.strip_prefix("data: ")) {
        Ok(serde_json::from_str(data)?)
    } else {
        Ok(serde_json::from_str(text)?)
    }
}

async fn mcp_http_response(
    app: &axum::Router,
    method: &str,
    mut payload: Value,
    host: &str,
) -> TestResult<axum::response::Response> {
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
        .header("host", host)
        .header("content-type", "application/json")
        .header("accept", "application/json, text/event-stream")
        .header("mcp-protocol-version", "2026-07-28")
        .header("mcp-method", method);
    if method == "tools/call"
        && let Some(name) = payload["params"]["name"].as_str()
    {
        builder = builder.header("mcp-name", name);
    }
    Ok(app
        .clone()
        .oneshot(builder.body(Body::from(serde_json::to_vec(&payload)?))?)
        .await?)
}

async fn call_tool(app: &axum::Router, id: u64, name: &str, arguments: Value) -> TestResult<Value> {
    send_mcp(
        app,
        "tools/call",
        json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments}
        }),
    )
    .await
}

fn normalize_tool_list(mut response: Value) -> Value {
    if let Some(tools) = response["result"]["tools"].as_array_mut() {
        tools.sort_by(|left, right| {
            left["name"]
                .as_str()
                .unwrap_or_default()
                .cmp(right["name"].as_str().unwrap_or_default())
        });
    }
    response
}

fn normalize_tool_call_response(mut response: Value) -> TestResult<Value> {
    if let Some(text) = response
        .pointer("/result/content/0/text")
        .and_then(Value::as_str)
        .map(str::to_owned)
    {
        response["result"]["content"][0]["text"] = serde_json::from_str(&text)?;
    }
    Ok(response)
}

fn expected_tool_call_response(id: u64, structured_content: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": {
            "resultType": "complete",
            "content": [{"type": "text", "text": structured_content.clone()}],
            "structuredContent": structured_content,
            "isError": false
        }
    })
}

fn expected_tool_list() -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": 2,
        "result": {
            "resultType": "complete",
            "ttlMs": 0,
            "cacheScope": "public",
            "tools": [
                {
                    "name": "get_article",
                    "description": "Read an article's title, premise, headings, memos, sources, and findings.",
                    "inputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "required": ["id"],
                        "type": "object",
                        "properties": {"id": {"description": "Article ID.", "type": "string"}}
                    },
                    "outputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "$defs": {
                            "Premise": {"type": "object", "properties": {
                                "audience": {"type": ["string", "null"]},
                                "purpose": {"type": ["string", "null"]},
                                "claim": {"type": ["string", "null"]}
                            }},
                            "Heading": {"type": "object", "properties": {
                                "level": {"type": "integer", "format": "uint8", "minimum": 0, "maximum": 255},
                                "text": {"type": "string"},
                                "from": {"type": "integer", "format": "uint32", "minimum": 0},
                                "to": {"type": "integer", "format": "uint32", "minimum": 0},
                                "children": {"type": "array", "items": {"$ref": "#/$defs/Heading"}}
                            }, "required": ["level", "text", "from", "to", "children"]},
                            "Memo": {"type": "object", "properties": {
                                "id": {"type": "string"},
                                "text": {"type": "string"},
                                "order": {"type": "number", "format": "double"},
                                "state": {"type": "string"},
                                "heading": {"type": ["string", "null"]}
                            }, "required": ["id", "text", "order", "state"]},
                            "Source": {"type": "object", "properties": {
                                "id": {"type": "string"},
                                "kind": {"type": "string"},
                                "title": {"type": "string"},
                                "url": {"type": ["string", "null"]},
                                "file_name": {"type": ["string", "null"]},
                                "checked_at": {"type": ["string", "null"]},
                                "published_at": {"type": ["string", "null"]},
                                "status": {"type": "string"},
                                "summary": {"type": "string"},
                                "added_at": {"type": ["string", "null"]}
                            }, "required": ["id", "kind", "title", "status", "summary"]},
                            "Finding": {"type": "object", "properties": {
                                "id": {"type": "string"},
                                "source_id": {"type": "string"},
                                "researched_heading": {"type": ["string", "null"]},
                                "text": {"type": "string"},
                                "quote": {"type": "string"}
                            }, "required": ["id", "source_id", "text", "quote"]}
                        },
                        "type": "object",
                        "properties": {
                            "id": {"type": "string"},
                            "title": {"type": "string"},
                            "premise": {"$ref": "#/$defs/Premise"},
                            "headings": {"type": "array", "items": {"$ref": "#/$defs/Heading"}},
                            "memos": {"type": "array", "items": {"$ref": "#/$defs/Memo"}},
                            "sources": {"type": "array", "items": {"$ref": "#/$defs/Source"}},
                            "findings": {"type": "array", "items": {"$ref": "#/$defs/Finding"}}
                        },
                        "required": ["id", "title", "premise", "headings", "memos", "sources", "findings"]
                    },
                    "annotations": {"readOnlyHint": true}
                },
                {
                    "name": "get_body",
                    "description": "Read an article's Markdown body and its SHA-256 revision.",
                    "inputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "required": ["id"],
                        "type": "object",
                        "properties": {"id": {"description": "Article ID.", "type": "string"}}
                    },
                    "outputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "required": ["body", "revision"],
                        "type": "object",
                        "properties": {"body": {"type": "string"}, "revision": {"type": "string"}}
                    },
                    "annotations": {"readOnlyHint": true}
                },
                {
                    "name": "list_articles",
                    "description": "Search article titles and bodies. Trashed articles are excluded.",
                    "inputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "properties": {"query": {
                            "description": "Optional case-insensitive search term matched against article titles and bodies.",
                            "type": ["string", "null"]
                        }},
                        "type": "object"
                    },
                    "outputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "$defs": {"ArticleSummary": {"type": "object", "properties": {
                            "id": {"type": "string"},
                            "title": {"type": "string"},
                            "created_at": {"type": "integer", "format": "int64"},
                            "updated_at": {"type": ["integer", "null"], "format": "int64"}
                        }, "required": ["id", "title", "created_at"]}},
                        "type": "object",
                        "properties": {"articles": {
                            "type": "array",
                            "items": {"$ref": "#/$defs/ArticleSummary"}
                        }},
                        "required": ["articles"]
                    },
                    "annotations": {"readOnlyHint": true}
                }
            ]
        }
    })
}

async fn seed_articles_for_mcp(sync: &SyncService) -> TestResult {
    let index_document = sync.open_document("article-index".to_owned()).await?;
    let index = Doc::with_options(Options {
        client_id: ClientID::new(1),
        ..Options::default()
    });
    let articles = index.get_or_insert_map("articles");
    let entry = articles.insert(&mut index.transact_mut(), ARTICLE_ID, MapPrelim::default());
    entry.insert(&mut index.transact_mut(), "title", "設計メモ 😀");
    entry.insert(&mut index.transact_mut(), "createdAt", 10_i64);
    entry.insert(&mut index.transact_mut(), "updatedAt", 20_i64);

    let second_entry = articles.insert(
        &mut index.transact_mut(),
        SECOND_ARTICLE_ID,
        MapPrelim::default(),
    );
    second_entry.insert(&mut index.transact_mut(), "title", "MCP Planning");
    second_entry.insert(&mut index.transact_mut(), "createdAt", 30_i64);

    let trashed = articles.insert(
        &mut index.transact_mut(),
        "fixture-trashed-article",
        MapPrelim::default(),
    );
    trashed.insert(&mut index.transact_mut(), "title", "Discarded Draft");
    trashed.insert(&mut index.transact_mut(), "createdAt", 1_i64);
    trashed.insert(&mut index.transact_mut(), "trashedAt", 30_i64);
    let update = index
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    index_document.apply_update(&update).await?;

    seed_main_article(sync).await?;
    seed_second_article(sync).await?;
    Ok(())
}

async fn seed_main_article(sync: &SyncService) -> TestResult {
    let article_document = sync.open_document(ARTICLE_ID.to_owned()).await?;
    let article = Doc::with_options(Options {
        client_id: ClientID::new(2),
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    let body = article.get_or_insert_text("body");
    body.insert(&mut article.transact_mut(), 0, ARTICLE_BODY);
    let stale_anchor = {
        let transaction = article.transact();
        body.sticky_index(&transaction, 7, Assoc::Before)
            .ok_or("stale memo anchor is missing")?
    };
    body.remove_range(&mut article.transact_mut(), 6, 1);
    body.insert(&mut article.transact_mut(), 6, "#");
    let adopted_anchor = {
        let transaction = article.transact();
        body.sticky_index(&transaction, 7, Assoc::Before)
            .ok_or("adopted memo anchor is missing")?
    };
    let adopted_anchor = sticky_index_as_any(adopted_anchor)?;
    let stale_anchor = sticky_index_as_any(stale_anchor)?;

    let premise = article.get_or_insert_map("premise");
    premise.insert(&mut article.transact_mut(), "audience", "読者");
    premise.insert(&mut article.transact_mut(), "purpose", "要点を整理");
    premise.insert(&mut article.transact_mut(), "claim", "確認可能な主張");
    let memos = article.get_or_insert_map("memos");
    insert_memo(
        &article,
        &memos,
        "fixture-adopted-memo",
        "採用する",
        1,
        Some(adopted_anchor.clone()),
        false,
    );
    insert_memo(
        &article,
        &memos,
        "fixture-dismissed-memo",
        "保留する",
        2,
        Some(adopted_anchor),
        true,
    );
    insert_memo(
        &article,
        &memos,
        "fixture-unorganized-memo",
        "確認する",
        3,
        None,
        false,
    );
    insert_memo(
        &article,
        &memos,
        "fixture-stale-anchor-memo",
        "更新後の見出しを確認する",
        4,
        Some(stale_anchor),
        false,
    );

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

async fn seed_second_article(sync: &SyncService) -> TestResult {
    let article_document = sync.open_document(SECOND_ARTICLE_ID.to_owned()).await?;
    let article = Doc::with_options(Options {
        client_id: ClientID::new(3),
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    article
        .get_or_insert_text("body")
        .insert(&mut article.transact_mut(), 0, "planning notes");
    let update = article
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    article_document.apply_update(&update).await?;
    Ok(())
}

fn sticky_index_as_any(index: yrs::StickyIndex) -> TestResult<Any> {
    Ok(serde_json::from_value(serde_json::to_value(index)?)?)
}

fn insert_memo(
    article: &Doc,
    memos: &MapRef,
    id: &str,
    text: &str,
    order: i64,
    adopted_to: Option<Any>,
    dismissed: bool,
) {
    let memo = memos.insert(&mut article.transact_mut(), id, MapPrelim::default());
    memo.insert(&mut article.transact_mut(), "text", text);
    memo.insert(&mut article.transact_mut(), "order", order);
    if let Some(adopted_to) = adopted_to {
        memo.insert(&mut article.transact_mut(), "adoptedTo", adopted_to);
    }
    if dismissed {
        memo.insert(&mut article.transact_mut(), "dismissed", true);
    }
}
