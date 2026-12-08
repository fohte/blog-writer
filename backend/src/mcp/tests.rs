use std::{
    error::Error,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use indoc::indoc;
use rstest::{fixture, rstest};
use serde_json::{Value, json};
use tokio::sync::Semaphore;
use tokio::time::timeout;
use tower::ServiceExt;
use yrs::{
    Any, Assoc, ClientID, Doc, GetString, IndexedSequence, Map, MapPrelim, MapRef, Number,
    OffsetKind, Options, Out, ReadTxn, StateVector, Text, Transact, Update,
    updates::decoder::Decode,
};

use crate::{
    app::AppState,
    config::LlmConfig,
    host_origin::HostOriginPolicy,
    local_file_sync::sha256_hex,
    safe_fetch::{FetchResponse, SafeFetchError, SafeFetchFuture, SafeFetchService},
    sync::{SyncService, test_support},
};

type TestResult<T = ()> = Result<T, Box<dyn Error + Send + Sync>>;

struct McpWebSocketServer {
    app: Router,
    sync: SyncService,
    pool: sqlx::AnyPool,
    websocket_server: test_support::TestServer,
}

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

const SOURCE_PAGE_HTML: &[u8] = br#"<html><head><title>Fetched source</title><meta property="article:published_time" content="2025-03-04T09:00:00+09:00"></head><body><article><h1>Fetched source</h1><p>This is the first paragraph with enough text for the reader extraction to identify the main article content.</p><p>Read the <a href="/guide">reference guide</a> for the complete explanation of this example.</p></article></body></html>"#;

struct McpTestFetcher {
    response: Option<FetchResponse>,
    requires_login: bool,
}

impl SafeFetchService for McpTestFetcher {
    fn fetch<'a>(&'a self, _url: &'a str) -> SafeFetchFuture<'a> {
        let result = match &self.response {
            Some(response) => Ok(response.clone()),
            None if self.requires_login => {
                Err(SafeFetchError::HttpStatus(reqwest::StatusCode::FORBIDDEN))
            }
            None => Err(SafeFetchError::DisallowedAddress),
        };
        Box::pin(async move { result })
    }
}

struct GatedMcpFetcher {
    response: FetchResponse,
    started: Arc<Semaphore>,
    release: Arc<Semaphore>,
    fetch_count: Arc<AtomicUsize>,
}

impl SafeFetchService for GatedMcpFetcher {
    fn fetch<'a>(&'a self, _url: &'a str) -> SafeFetchFuture<'a> {
        let response = self.response.clone();
        let started = self.started.clone();
        let release = self.release.clone();
        self.fetch_count.fetch_add(1, Ordering::SeqCst);
        Box::pin(async move {
            started.add_permits(1);
            if release.acquire().await.is_err() {
                return Err(SafeFetchError::DisallowedAddress);
            }
            Ok(response)
        })
    }
}

#[tokio::test]
async fn mcp_http_initializes_and_lists_tools() -> TestResult {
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
                }],
                "proposals": []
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
#[tokio::test]
async fn mcp_http_edit_body_preserves_relative_positions_and_broadcasts_changes(
    #[future] mcp_websocket_server_with_articles: TestResult<McpWebSocketServer>,
) -> TestResult {
    let server = mcp_websocket_server_with_articles.await?;
    let (mut article_client, mut article_doc) =
        test_support::open_client(&server.websocket_server.url, ARTICLE_ID, OffsetKind::Utf16)
            .await?;
    let (mut index_client, mut index_doc) = test_support::open_client(
        &server.websocket_server.url,
        "article-index",
        OffsetKind::Bytes,
    )
    .await?;
    let previous_updated_at = read_article_index_entry(&index_doc, ARTICLE_ID)?
        .2
        .ok_or("seeded article has no updatedAt")?;
    let expected_body = ARTICLE_BODY
        .replace("導入 😀", "前置き 🐱")
        .replace("本文です。", "本文を直接更新しました。");
    let edited = call_tool(
        &server.app,
        64,
        "edit_body",
        json!({
            "id": ARTICLE_ID,
            "revision": sha256_hex(ARTICLE_BODY.as_bytes()),
            "replacements": [
                {"before": "# 見出し ☕️\n本文です。", "after": "# 見出し ☕️\n本文を直接更新しました。"},
                {"before": "導入 😀", "after": "前置き 🐱"}
            ]
        }),
    )
    .await?;
    test_support::apply_frame(
        &mut article_doc,
        &test_support::receive_binary(&mut article_client).await?,
    )?;
    test_support::apply_frame(
        &mut index_doc,
        &test_support::receive_binary(&mut index_client).await?,
    )?;
    let article = call_tool(&server.app, 65, "get_article", json!({"id": ARTICLE_ID})).await?;
    let (_, _, updated_at) = read_article_index_entry(&index_doc, ARTICLE_ID)?;
    let mut expected_article = fixture_article_detail(vec![
        json!({"id": "fixture-adopted-memo", "text": "採用する", "order": 1.0, "state": "adopted", "heading": "見出し ☕️"}),
        json!({"id": "fixture-dismissed-memo", "text": "保留する", "order": 2.0, "state": "dismissed", "heading": null}),
        json!({"id": "fixture-unorganized-memo", "text": "確認する", "order": 3.0, "state": "unorganized", "heading": null}),
        json!({"id": "fixture-stale-anchor-memo", "text": "更新後の見出しを確認する", "order": 4.0, "state": "unorganized", "heading": null}),
    ]);
    expected_article["headings"] = json!([{
        "level": 1,
        "text": "見出し ☕️",
        "from": 7,
        "to": 15,
        "children": [{"level": 2, "text": "次の節", "from": 46, "to": 52, "children": []}]
    }]);
    article_client.close(None).await?;
    index_client.close(None).await?;

    assert_eq!(
        (
            normalize_tool_call_response(edited)?,
            read_body_for_test(&article_doc)?,
            normalize_tool_call_response(article)?,
            updated_at.is_some_and(|updated_at| updated_at > previous_updated_at),
        ),
        (
            expected_tool_call_response(
                64,
                json!({"body": expected_body, "revision": sha256_hex(expected_body.as_bytes())}),
            ),
            expected_body,
            expected_tool_call_response(65, expected_article),
            true,
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_edit_body_starts_an_empty_article() -> TestResult {
    let app = make_mcp_app(false).await?;
    let request_id = "request-empty-body-article";
    let article_id = format!(
        "mcp-article-{}",
        sha256_hex(format!("blog-writer:mcp:create-article:{request_id}").as_bytes())
    );
    let created = call_tool(
        &app,
        65,
        "create_article",
        json!({"title": "Empty article", "request_id": request_id}),
    )
    .await?;
    let before = call_tool(&app, 66, "get_body", json!({"id": article_id})).await?;
    let edited = call_tool(
        &app,
        67,
        "edit_body",
        json!({
            "id": article_id,
            "revision": sha256_hex(b""),
            "replacements": [{"before": "", "after": "書き始め 😀"}]
        }),
    )
    .await?;
    assert_eq!(
        (
            normalize_tool_call_response(created)?,
            normalize_tool_call_response(before)?,
            normalize_tool_call_response(edited)?,
        ),
        (
            expected_tool_call_response(65, json!({"id": article_id})),
            expected_tool_call_response(66, json!({"body": "", "revision": sha256_hex(b"")}),),
            expected_tool_call_response(
                67,
                json!({"body": "書き始め 😀", "revision": sha256_hex("書き始め 😀".as_bytes())}),
            ),
        )
    );
    Ok(())
}

#[rstest]
#[case::stale_revision(
    sha256_hex(b"previous body"),
    "本文です。",
    "本文を置き換える",
    "article body changed; call get_body and retry with its current revision"
)]
#[case::missing_before(
    sha256_hex(ARTICLE_BODY.as_bytes()),
    "存在しない文",
    "本文を置き換える",
    "replacement text is missing or ambiguous; call get_body and retry with unique current text"
)]
#[case::ambiguous_before(
    sha256_hex(ARTICLE_BODY.as_bytes()),
    " ",
    "本文を置き換える",
    "replacement text is missing or ambiguous; call get_body and retry with unique current text"
)]
#[tokio::test]
async fn mcp_http_edit_body_conflicts_leave_the_document_unchanged(
    #[case] revision: String,
    #[case] before: &str,
    #[case] after: &str,
    #[case] message: &str,
) -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let article_document = sync.open_document(ARTICLE_ID.to_owned()).await?;
    let index_document = sync.open_document("article-index".to_owned()).await?;
    let mut article_updates = article_document.subscribe_updates();
    let mut index_updates = index_document.subscribe_updates();
    let response = call_tool(
        &app,
        68,
        "edit_body",
        json!({
            "id": ARTICLE_ID,
            "revision": revision,
            "replacements": [{"before": before, "after": after}]
        }),
    )
    .await?;
    let body = call_tool(&app, 69, "get_body", json!({"id": ARTICLE_ID})).await?;
    assert_eq!(
        (
            response,
            normalize_tool_call_response(body)?,
            matches!(
                index_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
            matches!(
                article_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
        ),
        (
            json!({
                "jsonrpc": "2.0",
                "id": 68,
                "error": {"code": -32009, "message": message}
            }),
            expected_tool_call_response(
                69,
                json!({"body": ARTICLE_BODY, "revision": sha256_hex(ARTICLE_BODY.as_bytes())}),
            ),
            true,
            true,
        )
    );
    Ok(())
}

#[rstest]
#[case::overlapping_ranges(
    json!([
        {"before": "本文です", "after": "別の文"},
        {"before": "です。", "after": "です!"}
    ]),
    "replacement ranges must not overlap"
)]
#[case::empty_before_in_nonempty_body(
    json!([{"before": "", "after": "挿入しない"}]),
    "before must not be empty except for starting an empty body"
)]
#[tokio::test]
async fn mcp_http_edit_body_rejects_invalid_ranges_without_writing(
    #[case] replacements: Value,
    #[case] message: &str,
) -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let article_document = sync.open_document(ARTICLE_ID.to_owned()).await?;
    let index_document = sync.open_document("article-index".to_owned()).await?;
    let mut article_updates = article_document.subscribe_updates();
    let mut index_updates = index_document.subscribe_updates();
    let response = call_tool(
        &app,
        81,
        "edit_body",
        json!({
            "id": ARTICLE_ID,
            "revision": sha256_hex(ARTICLE_BODY.as_bytes()),
            "replacements": replacements
        }),
    )
    .await?;
    let body = call_tool(&app, 82, "get_body", json!({"id": ARTICLE_ID})).await?;

    assert_eq!(
        (
            response,
            normalize_tool_call_response(body)?,
            matches!(
                index_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
            matches!(
                article_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
        ),
        (
            json!({
                "jsonrpc": "2.0",
                "id": 81,
                "error": {"code": -32602, "message": message}
            }),
            expected_tool_call_response(
                82,
                json!({"body": ARTICLE_BODY, "revision": sha256_hex(ARTICLE_BODY.as_bytes())}),
            ),
            true,
            true,
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_direct_edits_do_not_broadcast_unchanged_values() -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let article_document = sync.open_document(ARTICLE_ID.to_owned()).await?;
    let index_document = sync.open_document("article-index".to_owned()).await?;
    let mut article_updates = article_document.subscribe_updates();
    let mut index_updates = index_document.subscribe_updates();
    let body = call_tool(
        &app,
        83,
        "edit_body",
        json!({
            "id": ARTICLE_ID,
            "revision": sha256_hex(ARTICLE_BODY.as_bytes()),
            "replacements": [{"before": "本文です。", "after": "本文です。"}]
        }),
    )
    .await?;
    let article = call_tool(
        &app,
        84,
        "update_article",
        json!({
            "id": ARTICLE_ID,
            "title": {"before": "設計メモ 😀", "after": "設計メモ 😀"}
        }),
    )
    .await?;

    assert_eq!(
        (
            normalize_tool_call_response(body)?,
            normalize_tool_call_response(article)?,
            matches!(
                index_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
            matches!(
                article_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
        ),
        (
            expected_tool_call_response(
                83,
                json!({"body": ARTICLE_BODY, "revision": sha256_hex(ARTICLE_BODY.as_bytes())}),
            ),
            expected_tool_call_response(
                84,
                json!({
                    "id": ARTICLE_ID,
                    "title": "設計メモ 😀",
                    "premise": {"audience": "読者", "purpose": "要点を整理", "claim": "確認可能な主張"}
                }),
            ),
            true,
            true,
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_edit_body_rejects_malformed_revisions_as_invalid_input() -> TestResult {
    let app = make_mcp_app(true).await?;
    let response = call_tool(
        &app,
        80,
        "edit_body",
        json!({
            "id": ARTICLE_ID,
            "revision": "not-a-hash",
            "replacements": [{"before": "本文です。", "after": "書き換えない"}]
        }),
    )
    .await?;
    assert_eq!(
        response,
        json!({
            "jsonrpc": "2.0",
            "id": 80,
            "error": {"code": -32602, "message": "revision must be a 64-character SHA-256 hex digest"}
        })
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_edit_body_applies_concurrent_retries_once() -> TestResult {
    let app = make_mcp_app(true).await?;
    let arguments = json!({
        "id": ARTICLE_ID,
        "revision": sha256_hex(ARTICLE_BODY.as_bytes()),
        "replacements": [{"before": "本文です。", "after": "一度だけ編集する"}]
    });
    let (first, concurrent) = tokio::join!(
        call_tool(&app, 77, "edit_body", arguments.clone()),
        call_tool(&app, 78, "edit_body", arguments),
    );
    let body = call_tool(&app, 79, "get_body", json!({"id": ARTICLE_ID})).await?;
    let expected_body = ARTICLE_BODY.replace("本文です。", "一度だけ編集する");
    let mut responses = vec![first?, concurrent?];
    for response in &mut responses {
        if response.get("error").is_none() {
            *response = normalize_tool_call_response(response.clone())?;
        }
        response["id"] = json!(0);
    }
    responses.sort_by_key(|response| response.get("error").is_none());

    assert_eq!(
        (responses, normalize_tool_call_response(body)?),
        (
            vec![
                json!({
                    "jsonrpc": "2.0",
                    "id": 0,
                    "error": {"code": -32009, "message": "article body changed; call get_body and retry with its current revision"}
                }),
                expected_tool_call_response(
                    0,
                    json!({"body": expected_body.clone(), "revision": sha256_hex(expected_body.as_bytes())}),
                ),
            ],
            expected_tool_call_response(
                79,
                json!({"body": expected_body.clone(), "revision": sha256_hex(expected_body.as_bytes())}),
            ),
        )
    );
    Ok(())
}

#[rstest]
#[case::trashed_article("fixture-trashed-article")]
#[case::missing_article("missing-fixture-article")]
#[tokio::test]
async fn mcp_http_rejects_direct_edits_to_missing_or_trashed_articles(
    #[case] article_id: &str,
) -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let index_document = sync.open_document("article-index".to_owned()).await?;
    let article_document = sync.open_document(article_id.to_owned()).await?;
    let mut index_updates = index_document.subscribe_updates();
    let mut article_updates = article_document.subscribe_updates();
    let edit = call_tool(
        &app,
        70,
        "edit_body",
        json!({
            "id": article_id,
            "revision": sha256_hex(ARTICLE_BODY.as_bytes()),
            "replacements": [{"before": "body", "after": "edit"}]
        }),
    )
    .await?;
    let update = call_tool(
        &app,
        71,
        "update_article",
        json!({"id": article_id, "title": {"before": "old", "after": "new"}}),
    )
    .await?;
    assert_eq!(
        (
            edit,
            update,
            matches!(
                index_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
            matches!(
                article_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
        ),
        (
            json!({"jsonrpc": "2.0", "id": 70, "error": {"code": -32002, "message": "article not found"}}),
            json!({"jsonrpc": "2.0", "id": 71, "error": {"code": -32002, "message": "article not found"}}),
            true,
            true,
        )
    );
    Ok(())
}

#[rstest]
#[tokio::test]
async fn mcp_http_update_article_sets_and_clears_premise_values_and_broadcasts(
    #[future] mcp_websocket_server_with_articles: TestResult<McpWebSocketServer>,
) -> TestResult {
    let server = mcp_websocket_server_with_articles.await?;
    let (mut article_client, mut article_doc) =
        test_support::open_client(&server.websocket_server.url, ARTICLE_ID, OffsetKind::Utf16)
            .await?;
    let (mut index_client, mut index_doc) = test_support::open_client(
        &server.websocket_server.url,
        "article-index",
        OffsetKind::Bytes,
    )
    .await?;
    let previous_updated_at = read_article_index_entry(&index_doc, ARTICLE_ID)?
        .2
        .ok_or("seeded article has no updatedAt")?;
    let first = call_tool(
        &server.app,
        72,
        "update_article",
        json!({
            "id": ARTICLE_ID,
            "title": {"before": "設計メモ 😀", "after": "直接編集された題名"},
            "premise": {
                "audience": {"before": "読者", "after": null},
                "purpose": {"before": "要点を整理", "after": "変更点を説明する"},
                "claim": {"before": "確認可能な主張", "after": null}
            }
        }),
    )
    .await?;
    test_support::apply_frame(
        &mut article_doc,
        &test_support::receive_binary(&mut article_client).await?,
    )?;
    test_support::apply_frame(
        &mut index_doc,
        &test_support::receive_binary(&mut index_client).await?,
    )?;
    let (_, _, updated_at) = read_article_index_entry(&index_doc, ARTICLE_ID)?;
    let premise_after_first = read_premise_for_test(&article_doc)?;
    let second = call_tool(
        &server.app,
        73,
        "update_article",
        json!({
            "id": ARTICLE_ID,
            "premise": {
                "audience": {"before": null, "after": "技術者"},
                "purpose": {"before": "変更点を説明する", "after": null},
                "claim": {"before": null, "after": "本文の変更を保護する"}
            }
        }),
    )
    .await?;
    article_client.close(None).await?;
    index_client.close(None).await?;

    assert_eq!(
        (
            normalize_tool_call_response(first)?,
            read_article_index_entry(&index_doc, ARTICLE_ID)?.0,
            updated_at.is_some_and(|updated_at| updated_at > previous_updated_at),
            premise_after_first,
            normalize_tool_call_response(second)?,
            normalize_tool_call_response(
                call_tool(&server.app, 74, "get_article", json!({"id": ARTICLE_ID})).await?
            )?,
        ),
        (
            expected_tool_call_response(
                72,
                json!({
                    "id": ARTICLE_ID,
                    "title": "直接編集された題名",
                    "premise": {"audience": null, "purpose": "変更点を説明する", "claim": null}
                }),
            ),
            "直接編集された題名".to_owned(),
            true,
            (None, Some("変更点を説明する".to_owned()), None),
            expected_tool_call_response(
                73,
                json!({
                    "id": ARTICLE_ID,
                    "title": "直接編集された題名",
                    "premise": {"audience": "技術者", "purpose": null, "claim": "本文の変更を保護する"}
                }),
            ),
            expected_tool_call_response(74, {
                let mut expected = fixture_article_detail(vec![
                    json!({"id": "fixture-adopted-memo", "text": "採用する", "order": 1.0, "state": "adopted", "heading": "見出し ☕️"}),
                    json!({"id": "fixture-dismissed-memo", "text": "保留する", "order": 2.0, "state": "dismissed", "heading": null}),
                    json!({"id": "fixture-unorganized-memo", "text": "確認する", "order": 3.0, "state": "unorganized", "heading": null}),
                    json!({"id": "fixture-stale-anchor-memo", "text": "更新後の見出しを確認する", "order": 4.0, "state": "unorganized", "heading": null}),
                ]);
                expected["title"] = json!("直接編集された題名");
                expected["premise"] = json!({
                    "audience": "技術者",
                    "purpose": null,
                    "claim": "本文の変更を保護する"
                });
                expected
            },),
        )
    );
    Ok(())
}

#[rstest]
#[case::stale_title(
    json!({
        "title": {"before": "古い題名", "after": "先に書き換えない"},
        "premise": {"audience": {"before": "読者", "after": "別の読者"}}
    }),
    "article title changed; call get_article and retry with its current values"
)]
#[case::stale_premise(
    json!({
        "title": {"before": "設計メモ 😀", "after": "先に書き換えない"},
        "premise": {"audience": {"before": "古い値", "after": "新しい値"}}
    }),
    "article premise changed; call get_article and retry with its current values"
)]
#[tokio::test]
async fn mcp_http_update_article_rejects_stale_values_without_partial_updates(
    #[case] mut changes: Value,
    #[case] message: &str,
) -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let index_document = sync.open_document("article-index".to_owned()).await?;
    let article_document = sync.open_document(ARTICLE_ID.to_owned()).await?;
    let mut index_updates = index_document.subscribe_updates();
    let mut article_updates = article_document.subscribe_updates();
    changes["id"] = json!(ARTICLE_ID);
    let update = call_tool(&app, 75, "update_article", changes).await?;
    let article = call_tool(&app, 76, "get_article", json!({"id": ARTICLE_ID})).await?;
    assert_eq!(
        (
            update,
            normalize_tool_call_response(article)?,
            matches!(
                index_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
            matches!(
                article_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
        ),
        (
            json!({
                "jsonrpc": "2.0",
                "id": 75,
                "error": {"code": -32009, "message": message}
            }),
            expected_tool_call_response(
                76,
                fixture_article_detail(vec![
                    json!({"id": "fixture-adopted-memo", "text": "採用する", "order": 1.0, "state": "adopted", "heading": "見出し ☕️"}),
                    json!({"id": "fixture-dismissed-memo", "text": "保留する", "order": 2.0, "state": "dismissed", "heading": null}),
                    json!({"id": "fixture-unorganized-memo", "text": "確認する", "order": 3.0, "state": "unorganized", "heading": null}),
                    json!({"id": "fixture-stale-anchor-memo", "text": "更新後の見出しを確認する", "order": 4.0, "state": "unorganized", "heading": null})
                ]),
            ),
            true,
            true,
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_proposes_body_edits_without_changing_the_body() -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let request_id = "request-propose-body-edits";
    let request_key = sha256_hex(format!("blog-writer:mcp:propose-edits:{request_id}").as_bytes());
    let proposal_ids = (0..3)
        .map(|index| format!("mcp-proposal-{request_key}-{index}"))
        .collect::<Vec<_>>();
    let proposed = call_tool(
        &app,
        15,
        "propose_edits",
        json!({
            "id": ARTICLE_ID,
            "edits": [
                {"original": "本文です。", "replacement": "本文を簡潔にします。", "note": "Use a more direct sentence."},
                {"original": "# 見出し ☕️", "replacement": "# 新しい見出し ☕️", "note": "Make the heading more specific."},
                {"original": "## 次の節", "replacement": "", "note": "Remove the redundant heading."}
            ],
            "request_id": request_id
        }),
    )
    .await?;
    let body = call_tool(&app, 16, "get_body", json!({"id": ARTICLE_ID})).await?;
    let mut expected = fixture_article_detail(Vec::new());
    expected["memos"] = json!([
        {"id": "fixture-adopted-memo", "text": "採用する", "order": 1.0, "state": "adopted", "heading": "見出し ☕️"},
        {"id": "fixture-dismissed-memo", "text": "保留する", "order": 2.0, "state": "dismissed", "heading": null},
        {"id": "fixture-unorganized-memo", "text": "確認する", "order": 3.0, "state": "unorganized", "heading": null},
        {"id": "fixture-stale-anchor-memo", "text": "更新後の見出しを確認する", "order": 4.0, "state": "unorganized", "heading": null}
    ]);
    expected["proposals"] = json!([
        {"id": proposal_ids[0], "original": "本文です。", "replacement": "本文を簡潔にします。", "note": "Use a more direct sentence.", "status": "pending"},
        {"id": proposal_ids[1], "original": "# 見出し ☕️", "replacement": "# 新しい見出し ☕️", "note": "Make the heading more specific.", "status": "pending"},
        {"id": proposal_ids[2], "original": "## 次の節", "replacement": "", "note": "Remove the redundant heading.", "status": "pending"}
    ]);
    let article = call_tool(&app, 17, "get_article", json!({"id": ARTICLE_ID})).await?;
    let proposals = read_proposals_from_sync(&sync, ARTICLE_ID).await?;
    let positions = read_proposal_positions_from_sync(&sync, ARTICLE_ID, &proposal_ids[0]).await?;
    let created_at =
        read_proposal_created_at_from_sync(&sync, ARTICLE_ID, &proposal_ids[0]).await?;
    let expected_positions: Value = serde_json::from_str(include_str!(
        "../../../frontend/src/article/proposal-position-fixture.json"
    ))?;

    assert_eq!(
        (
            normalize_tool_call_response(proposed)?,
            normalize_tool_call_response(body)?,
            normalize_tool_call_response(article)?,
            proposals,
            normalize_proposal_timestamp(&created_at),
            positions,
        ),
        (
            expected_tool_call_response(15, json!({"ids": proposal_ids})),
            expected_tool_call_response(
                16,
                json!({"body": ARTICLE_BODY, "revision": sha256_hex(ARTICLE_BODY.as_bytes())})
            ),
            expected_tool_call_response(17, expected),
            vec![
                (proposal_ids[0].clone(), "pending".to_owned()),
                (proposal_ids[1].clone(), "pending".to_owned()),
                (proposal_ids[2].clone(), "pending".to_owned()),
            ],
            "<timestamp>".to_owned(),
            expected_positions["positions"].clone(),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_proposes_an_insertion_into_an_empty_body() -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(false, vec!["127.0.0.1:3000".to_owned()]).await?;
    let create_request_id = "request-create-empty-proposal-article";
    let article_id = format!(
        "mcp-article-{}",
        sha256_hex(format!("blog-writer:mcp:create-article:{create_request_id}").as_bytes())
    );
    let created = call_tool(
        &app,
        80,
        "create_article",
        json!({"title": "Empty article", "request_id": create_request_id}),
    )
    .await?;
    let request_id = "request-propose-empty-body";
    let proposal_id = format!(
        "mcp-proposal-{}-0",
        sha256_hex(format!("blog-writer:mcp:propose-edits:{request_id}").as_bytes())
    );
    let proposed = call_tool(
        &app,
        81,
        "propose_edits",
        json!({
            "id": article_id,
            "edits": [{"original": "", "replacement": "A new opening.", "note": "Start the article with its central point."}],
            "request_id": request_id
        }),
    )
    .await?;
    let body = call_tool(&app, 82, "get_body", json!({"id": article_id})).await?;
    let proposals = read_proposals_from_sync(&sync, &article_id).await?;
    let positions = read_proposal_positions_from_sync(&sync, &article_id, &proposal_id).await?;
    let expected_positions: Value = serde_json::from_str(include_str!(
        "../../../frontend/src/article/empty-proposal-position-fixture.json"
    ))?;

    assert_eq!(
        (
            normalize_tool_call_response(created)?,
            normalize_tool_call_response(proposed)?,
            normalize_tool_call_response(body)?,
            proposals,
            positions,
        ),
        (
            expected_tool_call_response(80, json!({"id": article_id})),
            expected_tool_call_response(81, json!({"ids": [proposal_id.clone()]})),
            expected_tool_call_response(82, json!({"body": "", "revision": sha256_hex(b"")})),
            vec![(proposal_id, "pending".to_owned())],
            expected_positions["positions"].clone(),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_propose_edits_updates_the_article_timestamp() -> TestResult {
    let app = make_mcp_app(true).await?;
    let proposed = call_tool(
        &app,
        26,
        "propose_edits",
        json!({
            "id": ARTICLE_ID,
            "edits": [{"original": "本文です。", "replacement": "本文を整理します。", "note": "Make the sentence concise."}],
            "request_id": "request-update-proposal-time"
        }),
    )
    .await?;
    let articles = call_tool(&app, 27, "list_articles", json!({})).await?;
    let articles =
        normalize_article_update_timestamp(normalize_tool_call_response(articles)?, ARTICLE_ID, 20);
    let proposal_id = format!(
        "mcp-proposal-{}-0",
        sha256_hex(b"blog-writer:mcp:propose-edits:request-update-proposal-time")
    );
    assert_eq!(
        (normalize_tool_call_response(proposed)?, articles,),
        (
            expected_tool_call_response(26, json!({"ids": [proposal_id]})),
            expected_tool_call_response(
                27,
                json!({
                    "articles": [
                        {"id": ARTICLE_ID, "title": "設計メモ 😀", "created_at": 10, "updated_at": "newer"},
                        {"id": SECOND_ARTICLE_ID, "title": "MCP Planning", "created_at": 30, "updated_at": null}
                    ]
                })
            ),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_propose_edits_returns_existing_ids_without_restoring_proposals() -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let request_id = "request-retry-proposed-edits";
    let request_key = sha256_hex(format!("blog-writer:mcp:propose-edits:{request_id}").as_bytes());
    let proposal_id = format!("mcp-proposal-{request_key}-0");
    let first_arguments = json!({
        "id": ARTICLE_ID,
        "edits": [{"original": "本文です。", "replacement": "別の本文です。", "note": "Clarify the claim."}],
        "request_id": request_id
    });
    let (first, concurrent) = tokio::join!(
        call_tool(&app, 18, "propose_edits", first_arguments.clone()),
        call_tool(&app, 19, "propose_edits", first_arguments),
    );
    update_document_map_string(
        &sync,
        ARTICLE_ID,
        "proposals",
        &proposal_id,
        "status",
        "accepted",
        OffsetKind::Utf16,
    )
    .await?;
    let updated_body = format!("{ARTICLE_BODY}追記しました。");
    append_document_text(
        &sync,
        ARTICLE_ID,
        "body",
        "追記しました。",
        OffsetKind::Utf16,
    )
    .await?;
    let retry = call_tool(
        &app,
        20,
        "propose_edits",
        json!({
            "id": ARTICLE_ID,
            "edits": [{"original": "存在しない本文", "replacement": "別の内容", "note": "This retry must not change the saved proposal."}],
            "request_id": request_id
        }),
    )
    .await?;
    let article = call_tool(&app, 21, "get_article", json!({"id": ARTICLE_ID})).await?;
    let body = call_tool(&app, 22, "get_body", json!({"id": ARTICLE_ID})).await?;

    let mut expected_article = fixture_article_detail(vec![
        json!({"id": "fixture-adopted-memo", "text": "採用する", "order": 1.0, "state": "adopted", "heading": "見出し ☕️"}),
        json!({"id": "fixture-dismissed-memo", "text": "保留する", "order": 2.0, "state": "dismissed", "heading": null}),
        json!({"id": "fixture-unorganized-memo", "text": "確認する", "order": 3.0, "state": "unorganized", "heading": null}),
        json!({"id": "fixture-stale-anchor-memo", "text": "更新後の見出しを確認する", "order": 4.0, "state": "unorganized", "heading": null}),
    ]);
    expected_article["proposals"] = json!([{
        "id": proposal_id,
        "original": "本文です。",
        "replacement": "別の本文です。",
        "note": "Clarify the claim.",
        "status": "accepted"
    }]);

    assert_eq!(
        (
            normalize_tool_call_response(first?)?,
            normalize_tool_call_response(concurrent?)?,
            normalize_tool_call_response(retry)?,
            normalize_tool_call_response(article)?,
            normalize_tool_call_response(body)?,
        ),
        (
            expected_tool_call_response(18, json!({"ids": [proposal_id.clone()]})),
            expected_tool_call_response(19, json!({"ids": [proposal_id.clone()]})),
            expected_tool_call_response(20, json!({"ids": [proposal_id.clone()]})),
            expected_tool_call_response(21, expected_article),
            expected_tool_call_response(
                22,
                json!({"body": updated_body, "revision": sha256_hex(updated_body.as_bytes())})
            ),
        )
    );
    Ok(())
}

#[rstest]
#[case::missing_text(
    "not present",
    "edit 2 original text was not found; reread the article body and retry with the current text",
    -32010
)]
#[case::ambiguous_text(
    "#",
    "edit 2 original text occurs more than once; reread the article body and make the text unique",
    -32011
)]
#[tokio::test]
async fn mcp_http_rejects_proposal_requests_with_unresolvable_text_without_writing(
    #[case] original: &str,
    #[case] message: &str,
    #[case] code: i32,
) -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let article_document = sync.open_document(ARTICLE_ID.to_owned()).await?;
    let index_document = sync.open_document("article-index".to_owned()).await?;
    let mut article_updates = article_document.subscribe_updates();
    let mut index_updates = index_document.subscribe_updates();
    let response = call_tool(
        &app,
        23,
        "propose_edits",
        json!({
            "id": ARTICLE_ID,
            "edits": [
                {"original": "本文です。", "replacement": "変更しない", "note": "A valid proposal before the invalid one."},
                {"original": original, "replacement": "replacement", "note": "This proposal cannot be resolved."}
            ],
            "request_id": "request-invalid-proposal-range"
        }),
    )
    .await?;
    assert_eq!(
        (
            response,
            matches!(
                article_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
            matches!(
                index_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
        ),
        (
            json!({"jsonrpc": "2.0", "id": 23, "error": {"code": code, "message": message}}),
            true,
            true,
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_rejects_overlapping_proposal_ranges_without_writing() -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let article_document = sync.open_document(ARTICLE_ID.to_owned()).await?;
    let index_document = sync.open_document("article-index".to_owned()).await?;
    let mut article_updates = article_document.subscribe_updates();
    let mut index_updates = index_document.subscribe_updates();
    let response = call_tool(
        &app,
        63,
        "propose_edits",
        json!({
            "id": ARTICLE_ID,
            "edits": [
                {"original": "本文です。", "replacement": "書き換える", "note": "Replace the full sentence."},
                {"original": "本文", "replacement": "要点", "note": "Replace the sentence opening."}
            ],
            "request_id": "request-overlapping-proposal-ranges"
        }),
    )
    .await?;
    assert_eq!(
        (
            response,
            matches!(
                article_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
            matches!(
                index_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
        ),
        (
            json!({
                "jsonrpc": "2.0",
                "id": 63,
                "error": {"code": -32602, "message": "edit original texts must not overlap"}
            }),
            true,
            true,
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_counts_overlapping_matches_as_ambiguous() -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let create_request_id = "request-create-overlapping-match-article";
    let article_id = format!(
        "mcp-article-{}",
        sha256_hex(b"blog-writer:mcp:create-article:request-create-overlapping-match-article")
    );
    let created = call_tool(
        &app,
        64,
        "create_article",
        json!({"title": "Repeated text", "request_id": create_request_id}),
    )
    .await?;
    append_document_text(&sync, &article_id, "body", "aaa", OffsetKind::Utf16).await?;
    let article_document = sync.open_document(article_id.clone()).await?;
    let index_document = sync.open_document("article-index".to_owned()).await?;
    let mut article_updates = article_document.subscribe_updates();
    let mut index_updates = index_document.subscribe_updates();
    let response = call_tool(
        &app,
        65,
        "propose_edits",
        json!({
            "id": article_id,
            "edits": [{"original": "aa", "replacement": "a", "note": "Remove the repeated character."}],
            "request_id": "request-overlapping-match"
        }),
    )
    .await?;
    assert_eq!(
        (
            normalize_tool_call_response(created)?,
            response,
            matches!(
                article_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
            matches!(
                index_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
        ),
        (
            expected_tool_call_response(64, json!({"id": article_id})),
            json!({
                "jsonrpc": "2.0",
                "id": 65,
                "error": {
                    "code": -32011,
                    "message": "edit 1 original text occurs more than once; reread the article body and make the text unique"
                }
            }),
            true,
            true,
        )
    );
    Ok(())
}

#[rstest]
#[case::no_edits(json!([]))]
#[case::empty_note(json!([{"original": "本文です。", "replacement": "text", "note": " "}]))]
#[tokio::test]
async fn mcp_http_reports_invalid_proposal_inputs(#[case] edits: Value) -> TestResult {
    let app = make_mcp_app(true).await?;
    let response = call_tool(
        &app,
        28,
        "propose_edits",
        json!({"id": ARTICLE_ID, "edits": edits, "request_id": "request-invalid-proposal-input"}),
    )
    .await?;
    assert_eq!(
        response,
        json!({
            "jsonrpc": "2.0",
            "id": 28,
            "error": {
                "code": -32602,
                "message": "edits must contain at least one edit and every edit must include a non-empty reason"
            }
        })
    );
    Ok(())
}

#[rstest]
#[case::nonempty_body_with_empty_original("existing text", vec![""])]
#[case::multiple_empty_originals_on_empty_body("", vec!["", ""])]
#[case::whitespace_original_on_empty_body("", vec![" "])]
#[tokio::test]
async fn mcp_http_rejects_empty_originals_outside_a_single_empty_body_insertion(
    #[case] body_text: &str,
    #[case] originals: Vec<&str>,
) -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(false, vec!["127.0.0.1:3000".to_owned()]).await?;
    let create_request_id = "request-create-invalid-empty-original-article";
    let article_id = format!(
        "mcp-article-{}",
        sha256_hex(format!("blog-writer:mcp:create-article:{create_request_id}").as_bytes())
    );
    let created = call_tool(
        &app,
        83,
        "create_article",
        json!({"title": "Empty article", "request_id": create_request_id}),
    )
    .await?;
    if !body_text.is_empty() {
        append_document_text(&sync, &article_id, "body", body_text, OffsetKind::Utf16).await?;
    }
    let article_document = sync.open_document(article_id.clone()).await?;
    let index_document = sync.open_document("article-index".to_owned()).await?;
    let mut article_updates = article_document.subscribe_updates();
    let mut index_updates = index_document.subscribe_updates();
    let edits = originals
        .iter()
        .map(|original| json!({"original": original, "replacement": "draft", "note": "Explain the proposal."}))
        .collect::<Vec<_>>();
    let response = call_tool(
        &app,
        84,
        "propose_edits",
        json!({"id": article_id, "edits": edits, "request_id": "request-invalid-empty-original"}),
    )
    .await?;
    let body = call_tool(&app, 85, "get_body", json!({"id": article_id})).await?;

    assert_eq!(
        (
            normalize_tool_call_response(created)?,
            response,
            normalize_tool_call_response(body)?,
            matches!(
                article_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
            matches!(
                index_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
        ),
        (
            expected_tool_call_response(83, json!({"id": article_id})),
            json!({
                "jsonrpc": "2.0",
                "id": 84,
                "error": {
                    "code": -32602,
                    "message": "an empty original is only allowed for one edit on an empty article body"
                }
            }),
            expected_tool_call_response(
                85,
                json!({"body": body_text, "revision": sha256_hex(body_text.as_bytes())})
            ),
            true,
            true,
        )
    );
    Ok(())
}

#[rstest]
#[case::trashed_article("fixture-trashed-article")]
#[case::missing_article("missing-fixture-article")]
#[tokio::test]
async fn mcp_http_rejects_proposals_for_missing_or_trashed_articles(
    #[case] article_id: &str,
) -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let index_document = sync.open_document("article-index".to_owned()).await?;
    let article_document = sync.open_document(article_id.to_owned()).await?;
    let mut index_updates = index_document.subscribe_updates();
    let mut article_updates = article_document.subscribe_updates();
    let response = call_tool(
        &app,
        24,
        "propose_edits",
        json!({
            "id": article_id,
            "edits": [{"original": "text", "replacement": "replacement", "note": "A proposal."}],
            "request_id": "request-missing-proposal-article"
        }),
    )
    .await?;
    assert_eq!(
        (
            response,
            matches!(
                index_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
            matches!(
                article_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
        ),
        (
            json!({"jsonrpc": "2.0", "id": 24, "error": {"code": -32002, "message": "article not found"}}),
            true,
            true,
        )
    );
    Ok(())
}

#[rstest]
#[tokio::test]
async fn mcp_http_proposals_are_broadcast_to_open_article_documents(
    #[future] mcp_websocket_server_with_articles: TestResult<McpWebSocketServer>,
) -> TestResult {
    let server = mcp_websocket_server_with_articles.await?;
    let (mut article_client, mut article_doc) =
        test_support::open_client(&server.websocket_server.url, ARTICLE_ID, OffsetKind::Utf16)
            .await?;
    let request_id = "request-broadcast-proposal";
    let proposal_id = format!(
        "mcp-proposal-{}-0",
        sha256_hex(format!("blog-writer:mcp:propose-edits:{request_id}").as_bytes())
    );
    let response = call_tool(
        &server.app,
        25,
        "propose_edits",
        json!({
            "id": ARTICLE_ID,
            "edits": [{"original": "本文です。", "replacement": "更新された本文です。", "note": "Improve clarity."}],
            "request_id": request_id
        }),
    )
    .await?;
    test_support::apply_frame(
        &mut article_doc,
        &test_support::receive_binary(&mut article_client).await?,
    )?;
    let proposals = read_proposals_for_test(&article_doc)?;
    article_client.close(None).await?;

    assert_eq!(
        (normalize_tool_call_response(response)?, proposals),
        (
            expected_tool_call_response(25, json!({"ids": [proposal_id.clone()]})),
            vec![(proposal_id, "pending".to_owned())],
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_creates_articles_idempotently_under_concurrent_requests() -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(false, vec!["127.0.0.1:3000".to_owned()]).await?;
    let request_id = "request-create-stable";
    let (first, concurrent) = tokio::join!(
        call_tool(
            &app,
            31,
            "create_article",
            json!({"title": "記事 😀", "request_id": request_id}),
        ),
        call_tool(
            &app,
            32,
            "create_article",
            json!({"title": "別のタイトル", "request_id": request_id}),
        ),
    );
    let first = first?;
    let concurrent = concurrent?;
    let article_id = format!(
        "mcp-article-{}",
        sha256_hex(format!("blog-writer:mcp:create-article:{request_id}").as_bytes())
    );
    assert_eq!(
        (
            normalize_tool_call_response(first)?,
            normalize_tool_call_response(concurrent)?,
        ),
        (
            expected_tool_call_response(31, json!({"id": article_id})),
            expected_tool_call_response(32, json!({"id": article_id})),
        )
    );

    update_document_map_string(
        &sync,
        "article-index",
        "articles",
        &article_id,
        "title",
        "ユーザーが変更したタイトル",
        OffsetKind::Bytes,
    )
    .await?;
    let retried = call_tool(
        &app,
        33,
        "create_article",
        json!({"title": "再試行では上書きしない", "request_id": request_id}),
    )
    .await?;
    let article = call_tool(&app, 34, "get_article", json!({"id": article_id})).await?;
    assert_eq!(
        (
            normalize_tool_call_response(retried)?,
            normalize_tool_call_response(article)?,
        ),
        (
            expected_tool_call_response(33, json!({"id": article_id})),
            expected_tool_call_response(
                34,
                json!({
                    "id": article_id,
                    "title": "ユーザーが変更したタイトル",
                    "premise": {"audience": null, "purpose": null, "claim": null},
                    "headings": [],
                    "memos": [],
                    "sources": [],
                    "findings": [],
                    "proposals": []
                }),
            ),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_creates_articles_with_the_default_title_when_title_is_blank() -> TestResult {
    let app = make_mcp_app(false).await?;
    let request_id = "request-create-default-title";
    let article_id = format!(
        "mcp-article-{}",
        sha256_hex(format!("blog-writer:mcp:create-article:{request_id}").as_bytes())
    );
    let created = call_tool(
        &app,
        41,
        "create_article",
        json!({"title": "  ", "request_id": request_id}),
    )
    .await?;
    let article = call_tool(&app, 42, "get_article", json!({"id": article_id})).await?;
    assert_eq!(
        (
            normalize_tool_call_response(created)?,
            normalize_tool_call_response(article)?,
        ),
        (
            expected_tool_call_response(41, json!({"id": article_id})),
            expected_tool_call_response(
                42,
                json!({
                    "id": article_id,
                    "title": "Untitled article",
                    "premise": {"audience": null, "purpose": null, "claim": null},
                    "headings": [],
                    "memos": [],
                    "sources": [],
                    "findings": [],
                    "proposals": []
                }),
            ),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_persists_article_and_memos_across_sync_service_restart() -> TestResult {
    let (app, _, pool) =
        make_mcp_app_with_sync_and_pool(false, vec!["127.0.0.1:3000".to_owned()]).await?;
    let request_id = "request-persist-article";
    let article_id = format!(
        "mcp-article-{}",
        sha256_hex(format!("blog-writer:mcp:create-article:{request_id}").as_bytes())
    );
    let created = call_tool(
        &app,
        43,
        "create_article",
        json!({"title": "永続化する記事", "request_id": request_id}),
    )
    .await?;
    let memo_request_id = "request-persist-memos";
    let memo_key = sha256_hex(format!("blog-writer:mcp:add-memos:{memo_request_id}").as_bytes());
    let memo_ids = vec![
        format!("mcp-memo-{memo_key}-0"),
        format!("mcp-memo-{memo_key}-1"),
    ];
    let added = call_tool(
        &app,
        44,
        "add_memos",
        json!({
            "id": article_id,
            "texts": ["永続化するメモ 😀", "もう一つのメモ"],
            "request_id": memo_request_id
        }),
    )
    .await?;

    let restarted_state = AppState::new(None, LlmConfig::default(), Some(pool))?;
    let allowed_hosts = vec!["127.0.0.1:3000".to_owned()];
    let restarted_app = crate::app_for_config(
        restarted_state,
        false,
        true,
        allowed_hosts.clone(),
        HostOriginPolicy::new(allowed_hosts, vec![]),
    );
    let article = call_tool(&restarted_app, 45, "get_article", json!({"id": article_id})).await?;
    let articles = call_tool(&restarted_app, 46, "list_articles", json!({})).await?;
    assert_eq!(
        (
            normalize_tool_call_response(created)?,
            normalize_tool_call_response(added)?,
            normalize_tool_call_response(article)?,
            normalize_created_article_timestamps(
                normalize_tool_call_response(articles)?,
                &article_id,
            ),
        ),
        (
            expected_tool_call_response(43, json!({"id": article_id})),
            expected_tool_call_response(44, json!({"ids": memo_ids})),
            expected_tool_call_response(
                45,
                json!({
                    "id": article_id,
                    "title": "永続化する記事",
                    "premise": {"audience": null, "purpose": null, "claim": null},
                    "headings": [],
                    "memos": [
                        {"id": memo_ids[0], "text": "永続化するメモ 😀", "order": 0.0, "state": "unorganized", "heading": null},
                        {"id": memo_ids[1], "text": "もう一つのメモ", "order": 1.0, "state": "unorganized", "heading": null}
                    ],
                    "sources": [],
                    "findings": [],
                    "proposals": []
                }),
            ),
            expected_tool_call_response(
                46,
                json!({"articles": [{"id": article_id, "title": "永続化する記事", "created_at": "number", "updated_at": "number"}]}),
            ),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_add_memos_serializes_concurrent_requests() -> TestResult {
    let (app, _) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let request_id = "request-concurrent-memos";
    let memo_key = sha256_hex(format!("blog-writer:mcp:add-memos:{request_id}").as_bytes());
    let memo_ids = vec![
        format!("mcp-memo-{memo_key}-0"),
        format!("mcp-memo-{memo_key}-1"),
    ];
    let arguments = json!({
        "id": ARTICLE_ID,
        "texts": ["日本語のメモ 😀", "絵文字 ☕️"],
        "request_id": request_id
    });
    let (first, concurrent) = tokio::join!(
        call_tool(&app, 47, "add_memos", arguments.clone()),
        call_tool(&app, 48, "add_memos", arguments),
    );
    let article = call_tool(&app, 49, "get_article", json!({"id": ARTICLE_ID})).await?;
    assert_eq!(
        (
            normalize_tool_call_response(first?)?,
            normalize_tool_call_response(concurrent?)?,
            normalize_tool_call_response(article)?,
        ),
        (
            expected_tool_call_response(47, json!({"ids": memo_ids})),
            expected_tool_call_response(48, json!({"ids": memo_ids})),
            expected_tool_call_response(
                49,
                fixture_article_detail(vec![
                    json!({"id": "fixture-adopted-memo", "text": "採用する", "order": 1.0, "state": "adopted", "heading": "見出し ☕️"}),
                    json!({"id": "fixture-dismissed-memo", "text": "保留する", "order": 2.0, "state": "dismissed", "heading": null}),
                    json!({"id": "fixture-unorganized-memo", "text": "確認する", "order": 3.0, "state": "unorganized", "heading": null}),
                    json!({"id": "fixture-stale-anchor-memo", "text": "更新後の見出しを確認する", "order": 4.0, "state": "unorganized", "heading": null}),
                    json!({"id": memo_ids[0], "text": "日本語のメモ 😀", "order": 5.0, "state": "unorganized", "heading": null}),
                    json!({"id": memo_ids[1], "text": "絵文字 ☕️", "order": 6.0, "state": "unorganized", "heading": null})
                ]),
            ),
        )
    );
    Ok(())
}

#[rstest]
#[tokio::test]
async fn mcp_http_add_memos_does_not_persist_or_broadcast_retries_with_deleted_elements(
    #[future] mcp_websocket_server_with_articles: TestResult<McpWebSocketServer>,
) -> TestResult {
    let server = mcp_websocket_server_with_articles.await?;
    let article_document = server.sync.open_document(ARTICLE_ID.to_owned()).await?;
    let has_deleted_elements = !Update::decode_v1(&article_document.encode_state().await)?
        .delete_set()
        .is_empty();
    let (mut article_client, mut article_doc) =
        test_support::open_client(&server.websocket_server.url, ARTICLE_ID, OffsetKind::Utf16)
            .await?;
    let (mut index_client, mut index_doc) = test_support::open_client(
        &server.websocket_server.url,
        "article-index",
        OffsetKind::Bytes,
    )
    .await?;
    let initial_rows = (
        test_support::count_updates(&server.pool, "article-index").await?,
        test_support::count_updates(&server.pool, ARTICLE_ID).await?,
    );
    let request_id = "request-retry-with-deleted-elements";
    let memo_key = sha256_hex(format!("blog-writer:mcp:add-memos:{request_id}").as_bytes());
    let memo_id = format!("mcp-memo-{memo_key}-0");
    let first = call_tool(
        &server.app,
        60,
        "add_memos",
        json!({
            "id": ARTICLE_ID,
            "texts": ["一度だけ追加するメモ 😀"],
            "request_id": request_id
        }),
    )
    .await?;
    test_support::apply_frame(
        &mut article_doc,
        &test_support::receive_binary(&mut article_client).await?,
    )?;
    test_support::apply_frame(
        &mut index_doc,
        &test_support::receive_binary(&mut index_client).await?,
    )?;
    let rows_after_first = (
        test_support::count_updates(&server.pool, "article-index").await?,
        test_support::count_updates(&server.pool, ARTICLE_ID).await?,
    );
    let retried = call_tool(
        &server.app,
        61,
        "add_memos",
        json!({
            "id": ARTICLE_ID,
            "texts": ["再試行で追加しない"],
            "request_id": request_id
        }),
    )
    .await?;
    let article_retry_frame =
        receive_optional_websocket_binary(&mut article_client, Duration::from_secs(1)).await?;
    let index_retry_frame =
        receive_optional_websocket_binary(&mut index_client, Duration::from_secs(1)).await?;
    let rows_after_retry = (
        test_support::count_updates(&server.pool, "article-index").await?,
        test_support::count_updates(&server.pool, ARTICLE_ID).await?,
    );

    assert_eq!(
        (
            has_deleted_elements,
            normalize_tool_call_response(first)?,
            normalize_tool_call_response(retried)?,
            (
                rows_after_first.0 - initial_rows.0,
                rows_after_first.1 - initial_rows.1,
            ),
            rows_after_first == rows_after_retry,
            article_retry_frame,
            index_retry_frame,
        ),
        (
            true,
            expected_tool_call_response(60, json!({"ids": [memo_id.clone()]})),
            expected_tool_call_response(61, json!({"ids": [memo_id]})),
            (1, 1),
            true,
            None,
            None,
        )
    );
    Ok(())
}

#[rstest]
#[tokio::test]
async fn mcp_http_creates_articles_broadcast_to_websocket_clients(
    #[future] mcp_websocket_server_without_articles: TestResult<McpWebSocketServer>,
) -> TestResult {
    let server = mcp_websocket_server_without_articles.await?;
    let (mut client, mut index_doc) = test_support::open_client(
        &server.websocket_server.url,
        "article-index",
        OffsetKind::Bytes,
    )
    .await?;
    let request_id = "request-create-websocket-article";
    let article_id = format!(
        "mcp-article-{}",
        sha256_hex(format!("blog-writer:mcp:create-article:{request_id}").as_bytes())
    );
    let created = call_tool(
        &server.app,
        62,
        "create_article",
        json!({"title": "WebSocket の記事 😀", "request_id": request_id}),
    )
    .await?;
    test_support::apply_frame(
        &mut index_doc,
        &test_support::receive_binary(&mut client).await?,
    )?;
    let article = read_article_index_entry(&index_doc, &article_id)?;
    client.close(None).await?;

    assert_eq!(
        (normalize_tool_call_response(created)?, article),
        (
            expected_tool_call_response(62, json!({"id": article_id})),
            ("WebSocket の記事 😀".to_owned(), true, None),
        )
    );
    Ok(())
}

#[rstest]
#[tokio::test]
async fn mcp_http_add_memos_broadcasts_article_and_index_updates_to_websocket_clients(
    #[future] mcp_websocket_server_with_articles: TestResult<McpWebSocketServer>,
) -> TestResult {
    let server = mcp_websocket_server_with_articles.await?;
    let (mut article_client, mut article_doc) =
        test_support::open_client(&server.websocket_server.url, ARTICLE_ID, OffsetKind::Utf16)
            .await?;
    let (mut index_client, mut index_doc) = test_support::open_client(
        &server.websocket_server.url,
        "article-index",
        OffsetKind::Bytes,
    )
    .await?;
    let previous_updated_at = read_article_index_entry(&index_doc, ARTICLE_ID)?
        .2
        .ok_or("seeded article has no updatedAt")?;
    let request_id = "request-broadcast-memos-over-websocket";
    let memo_key = sha256_hex(format!("blog-writer:mcp:add-memos:{request_id}").as_bytes());
    let memo_id = format!("mcp-memo-{memo_key}-0");
    let added = call_tool(
        &server.app,
        63,
        "add_memos",
        json!({
            "id": ARTICLE_ID,
            "texts": ["WebSocket に届くメモ 😀"],
            "request_id": request_id
        }),
    )
    .await?;
    test_support::apply_frame(
        &mut article_doc,
        &test_support::receive_binary(&mut article_client).await?,
    )?;
    test_support::apply_frame(
        &mut index_doc,
        &test_support::receive_binary(&mut index_client).await?,
    )?;
    let memos = read_memos_for_test(&article_doc)?;
    let (title, has_created_at, updated_at) = read_article_index_entry(&index_doc, ARTICLE_ID)?;
    article_client.close(None).await?;
    index_client.close(None).await?;

    assert_eq!(
        (
            normalize_tool_call_response(added)?,
            memos,
            title,
            has_created_at,
            updated_at.is_some_and(|updated_at| updated_at > previous_updated_at),
        ),
        (
            expected_tool_call_response(63, json!({"ids": [memo_id.clone()]})),
            vec![
                (
                    "fixture-adopted-memo".to_owned(),
                    "採用する".to_owned(),
                    1.0
                ),
                (
                    "fixture-dismissed-memo".to_owned(),
                    "保留する".to_owned(),
                    2.0
                ),
                (
                    "fixture-unorganized-memo".to_owned(),
                    "確認する".to_owned(),
                    3.0
                ),
                (
                    "fixture-stale-anchor-memo".to_owned(),
                    "更新後の見出しを確認する".to_owned(),
                    4.0,
                ),
                (memo_id, "WebSocket に届くメモ 😀".to_owned(), 5.0),
            ],
            "設計メモ 😀".to_owned(),
            true,
            true,
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_retries_preserve_edited_and_deleted_memos() -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let request_id = "request-retry-preserves-memos";
    let memo_key = sha256_hex(format!("blog-writer:mcp:add-memos:{request_id}").as_bytes());
    let memo_ids = vec![
        format!("mcp-memo-{memo_key}-0"),
        format!("mcp-memo-{memo_key}-1"),
    ];
    let arguments = json!({
        "id": ARTICLE_ID,
        "texts": ["元のメモ 😀", "削除するメモ"],
        "request_id": request_id
    });
    let first = call_tool(&app, 51, "add_memos", arguments).await?;
    update_document_map_string(
        &sync,
        ARTICLE_ID,
        "memos",
        &memo_ids[0],
        "text",
        "ユーザーが更新したメモ 😀",
        OffsetKind::Utf16,
    )
    .await?;
    remove_document_map_entry(&sync, ARTICLE_ID, "memos", &memo_ids[1], OffsetKind::Utf16).await?;
    let retried = call_tool(
        &app,
        52,
        "add_memos",
        json!({
            "id": ARTICLE_ID,
            "texts": ["再試行で復元しない", "別の内容"],
            "request_id": request_id
        }),
    )
    .await?;
    let article = call_tool(&app, 53, "get_article", json!({"id": ARTICLE_ID})).await?;
    assert_eq!(
        (
            normalize_tool_call_response(first)?,
            normalize_tool_call_response(retried)?,
            normalize_tool_call_response(article)?,
        ),
        (
            expected_tool_call_response(51, json!({"ids": memo_ids})),
            expected_tool_call_response(52, json!({"ids": memo_ids})),
            expected_tool_call_response(
                53,
                fixture_article_detail(vec![
                    json!({"id": "fixture-adopted-memo", "text": "採用する", "order": 1.0, "state": "adopted", "heading": "見出し ☕️"}),
                    json!({"id": "fixture-dismissed-memo", "text": "保留する", "order": 2.0, "state": "dismissed", "heading": null}),
                    json!({"id": "fixture-unorganized-memo", "text": "確認する", "order": 3.0, "state": "unorganized", "heading": null}),
                    json!({"id": "fixture-stale-anchor-memo", "text": "更新後の見出しを確認する", "order": 4.0, "state": "unorganized", "heading": null}),
                    json!({"id": memo_ids[0], "text": "ユーザーが更新したメモ 😀", "order": 5.0, "state": "unorganized", "heading": null})
                ]),
            ),
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_add_source_saves_verified_findings_and_preserves_retries() -> TestResult {
    let (app, sync, pool) = make_mcp_app_with_fetcher(
        true,
        vec!["127.0.0.1:3000".to_owned()],
        successful_source_fetcher()?,
    )
    .await?;
    let request_id = "request-add-source-verified";
    let request_key = sha256_hex(format!("blog-writer:mcp:add-source:{request_id}").as_bytes());
    let source_id = format!("mcp-source-{request_key}");
    let finding_id = format!("mcp-finding-{request_key}-0");
    sqlx::query("INSERT INTO source_bodies (source_id, article_id, body) VALUES ($1, $2, $3)")
        .bind(&source_id)
        .bind(ARTICLE_ID)
        .bind("orphaned source body")
        .execute(&pool)
        .await?;
    let args = json!({
        "id": ARTICLE_ID,
        "url": "https://example.test/source",
        "title": "A fetched source",
        "summary": "A concise summary.",
        "key_points": [
            {
                "text": "The source explains the main article content.",
                "quote": "This is the first paragraph with enough text for the reader extraction to identify the main article content."
            },
            {"text": "An unsupported point.", "quote": "This sentence does not appear."}
        ],
        "request_id": request_id
    });
    let (first, concurrent) = tokio::join!(
        call_tool(&app, 81, "add_source", args.clone()),
        call_tool(&app, 82, "add_source", args.clone()),
    );
    let output = json!({
        "source_id": source_id,
        "skipped_findings": [{
            "index": 1,
            "text": "An unsupported point.",
            "quote": "This sentence does not appear.",
            "reason": "quote_not_found"
        }]
    });
    assert_eq!(
        (
            normalize_tool_call_response(first?)?,
            normalize_tool_call_response(concurrent?)?,
        ),
        (
            expected_tool_call_response(81, output.clone()),
            expected_tool_call_response(82, output.clone()),
        )
    );

    let stored_body = sqlx::query_scalar::<_, String>(
        "SELECT body FROM source_bodies WHERE article_id = $1 AND source_id = $2",
    )
    .bind(ARTICLE_ID)
    .bind(&source_id)
    .fetch_one(&pool)
    .await?;
    assert_eq!(
        stored_body,
        indoc! {"
            This is the first paragraph with enough text for the reader extraction to identify the main article content.

            Read the [reference guide](https://example.test/guide) for the complete explanation of this example.
        "}
        .trim_end()
    );

    let article = call_tool(&app, 83, "get_article", json!({"id": ARTICLE_ID})).await?;
    let mut expected_article = fixture_article_detail(vec![
        json!({"id": "fixture-adopted-memo", "text": "採用する", "order": 1.0, "state": "adopted", "heading": "見出し ☕️"}),
        json!({"id": "fixture-dismissed-memo", "text": "保留する", "order": 2.0, "state": "dismissed", "heading": null}),
        json!({"id": "fixture-unorganized-memo", "text": "確認する", "order": 3.0, "state": "unorganized", "heading": null}),
        json!({"id": "fixture-stale-anchor-memo", "text": "更新後の見出しを確認する", "order": 4.0, "state": "unorganized", "heading": null}),
    ]);
    expected_article["sources"]
        .as_array_mut()
        .ok_or("expected source list is missing")?
        .insert(
            0,
            json!({
                "id": source_id,
                "kind": "url",
                "title": "A fetched source",
                "url": "https://example.test/source",
                "file_name": null,
                "checked_at": "timestamp",
                "published_at": "2025-03-04",
                "status": "ready",
                "summary": "A concise summary.",
                "added_at": "timestamp"
            }),
        );
    expected_article["findings"]
        .as_array_mut()
        .ok_or("expected finding list is missing")?
        .insert(0, json!({
            "id": finding_id,
            "source_id": source_id,
            "researched_heading": null,
            "text": "The source explains the main article content.",
            "quote": "This is the first paragraph with enough text for the reader extraction to identify the main article content."
        }));
    assert_eq!(
        normalize_finding_order(normalize_source_timestamps(normalize_tool_call_response(
            article
        )?)),
        normalize_finding_order(expected_tool_call_response(83, expected_article))
    );

    let articles = call_tool(&app, 84, "list_articles", json!({})).await?;
    assert_eq!(
        normalize_article_update_timestamp(normalize_tool_call_response(articles)?, ARTICLE_ID, 20),
        expected_tool_call_response(
            84,
            json!({"articles": [
                {"id": ARTICLE_ID, "title": "設計メモ 😀", "created_at": 10, "updated_at": "newer"},
                {"id": SECOND_ARTICLE_ID, "title": "MCP Planning", "created_at": 30, "updated_at": null}
            ]})
        )
    );

    update_document_map_string(
        &sync,
        ARTICLE_ID,
        "sources",
        &source_id,
        "summary",
        "User edited the summary.",
        OffsetKind::Utf16,
    )
    .await?;
    remove_document_map_entry(
        &sync,
        ARTICLE_ID,
        "findings",
        &finding_id,
        OffsetKind::Utf16,
    )
    .await?;
    sqlx::query("UPDATE source_bodies SET body = $3 WHERE article_id = $1 AND source_id = $2")
        .bind(ARTICLE_ID)
        .bind(&source_id)
        .bind("User edited the body.")
        .execute(&pool)
        .await?;
    let retried = call_tool(
        &app,
        85,
        "add_source",
        json!({
            "id": ARTICLE_ID,
            "url": "https://example.test/another-source",
            "title": "Replacement title",
            "summary": "Replacement summary.",
            "key_points": [{"text": "Replacement point.", "quote": "Replacement quote."}],
            "request_id": request_id
        }),
    )
    .await?;
    let body_after_retry = sqlx::query_scalar::<_, String>(
        "SELECT body FROM source_bodies WHERE article_id = $1 AND source_id = $2",
    )
    .bind(ARTICLE_ID)
    .bind(&source_id)
    .fetch_one(&pool)
    .await?;
    assert_eq!(
        (normalize_tool_call_response(retried)?, body_after_retry,),
        (
            expected_tool_call_response(85, output.clone()),
            "User edited the body.".to_owned(),
        )
    );

    remove_document_map_entry(&sync, ARTICLE_ID, "sources", &source_id, OffsetKind::Utf16).await?;
    remove_document_map_entry(
        &sync,
        ARTICLE_ID,
        "findings",
        &finding_id,
        OffsetKind::Utf16,
    )
    .await?;
    sqlx::query("DELETE FROM source_bodies WHERE article_id = $1 AND source_id = $2")
        .bind(ARTICLE_ID)
        .bind(&source_id)
        .execute(&pool)
        .await?;
    let retried_after_delete = call_tool(
        &app,
        86,
        "add_source",
        json!({
            "id": ARTICLE_ID,
            "url": "https://example.test/another-source",
            "title": "Replacement title",
            "summary": "Replacement summary.",
            "key_points": [],
            "request_id": request_id
        }),
    )
    .await?;
    let article_after_delete =
        call_tool(&app, 87, "get_article", json!({"id": ARTICLE_ID})).await?;
    let sources_after_delete = normalize_tool_call_response(article_after_delete)?["result"]
        ["structuredContent"]["sources"]
        .clone();
    let body_after_delete = sqlx::query_scalar::<_, String>(
        "SELECT body FROM source_bodies WHERE article_id = $1 AND source_id = $2",
    )
    .bind(ARTICLE_ID)
    .bind(&source_id)
    .fetch_optional(&pool)
    .await?;
    assert_eq!(
        (
            normalize_tool_call_response(retried_after_delete)?,
            sources_after_delete,
            body_after_delete,
        ),
        (
            expected_tool_call_response(86, output),
            fixture_article_detail(vec![
                json!({"id": "fixture-adopted-memo", "text": "採用する", "order": 1.0, "state": "adopted", "heading": "見出し ☕️"}),
                json!({"id": "fixture-dismissed-memo", "text": "保留する", "order": 2.0, "state": "dismissed", "heading": null}),
                json!({"id": "fixture-unorganized-memo", "text": "確認する", "order": 3.0, "state": "unorganized", "heading": null}),
                json!({"id": "fixture-stale-anchor-memo", "text": "更新後の見出しを確認する", "order": 4.0, "state": "unorganized", "heading": null}),
            ])["sources"]
                .clone(),
            None,
        )
    );
    Ok(())
}

fn normalize_source_timestamps(mut response: Value) -> Value {
    for pointer in [
        "/result/structuredContent/sources",
        "/result/content/0/text/sources",
    ] {
        if let Some(sources) = response.pointer_mut(pointer).and_then(Value::as_array_mut) {
            for source in sources.iter_mut() {
                if source["id"]
                    .as_str()
                    .is_some_and(|id| id.starts_with("mcp-source-"))
                {
                    for field in ["added_at", "checked_at"] {
                        if source[field].as_str().is_some_and(is_iso_8601_timestamp) {
                            source[field] = json!("timestamp");
                        }
                    }
                }
            }
        }
    }
    response
}

fn normalize_finding_order(mut response: Value) -> Value {
    for pointer in [
        "/result/structuredContent/findings",
        "/result/content/0/text/findings",
    ] {
        if let Some(findings) = response.pointer_mut(pointer).and_then(Value::as_array_mut) {
            findings.sort_by(|left, right| left["id"].as_str().cmp(&right["id"].as_str()));
        }
    }
    response
}

fn is_iso_8601_timestamp(value: &str) -> bool {
    let bytes = value.as_bytes();
    let separators = [
        (4, b'-'),
        (7, b'-'),
        (10, b'T'),
        (13, b':'),
        (16, b':'),
        (19, b'.'),
        (23, b'Z'),
    ];
    bytes.len() == 24
        && separators
            .iter()
            .all(|(index, expected)| bytes[*index] == *expected)
        && bytes.iter().enumerate().all(|(index, byte)| {
            [4, 7, 10, 13, 16, 19, 23].contains(&index) || byte.is_ascii_digit()
        })
}

#[tokio::test]
async fn mcp_http_serializes_concurrent_add_source_retries() -> TestResult {
    let started = Arc::new(Semaphore::new(0));
    let release = Arc::new(Semaphore::new(0));
    let fetch_count = Arc::new(AtomicUsize::new(0));
    let fetcher: Arc<dyn SafeFetchService> = Arc::new(GatedMcpFetcher {
        response: FetchResponse {
            final_url: reqwest::Url::parse("https://example.test/source")?,
            body: SOURCE_PAGE_HTML.to_vec(),
            content_type: Some("text/html; charset=utf-8".to_owned()),
        },
        started: started.clone(),
        release: release.clone(),
        fetch_count: fetch_count.clone(),
    });
    let (app, _, _) =
        make_mcp_app_with_fetcher(true, vec!["127.0.0.1:3000".to_owned()], fetcher).await?;
    let args = json!({
        "id": ARTICLE_ID,
        "url": "https://example.test/source",
        "title": "Fetched source",
        "summary": "Summary",
        "key_points": [],
        "request_id": "request-concurrent-source"
    });
    let first_app = app.clone();
    let first_args = args.clone();
    let first =
        tokio::spawn(async move { call_tool(&first_app, 94, "add_source", first_args).await });
    let first_started = started.acquire().await?;
    first_started.forget();
    let second = tokio::spawn(async move { call_tool(&app, 95, "add_source", args).await });
    let second_fetch_started = match timeout(Duration::from_millis(50), started.acquire()).await {
        Ok(permit) => {
            permit?.forget();
            true
        }
        Err(_) => false,
    };

    release.add_permits(2);
    let (first, second) = (first.await??, second.await??);
    let source_id = format!(
        "mcp-source-{}",
        sha256_hex(b"blog-writer:mcp:add-source:request-concurrent-source")
    );
    let output = json!({"source_id": source_id, "skipped_findings": []});
    assert_eq!(
        (
            second_fetch_started,
            normalize_tool_call_response(first)?,
            normalize_tool_call_response(second)?,
            fetch_count.load(Ordering::SeqCst),
        ),
        (
            false,
            expected_tool_call_response(94, output.clone()),
            expected_tool_call_response(95, output),
            1,
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_records_login_required_sources_without_key_points() -> TestResult {
    let fetcher: Arc<dyn SafeFetchService> = Arc::new(McpTestFetcher {
        response: None,
        requires_login: true,
    });
    let (app, _, pool) =
        make_mcp_app_with_fetcher(true, vec!["127.0.0.1:3000".to_owned()], fetcher).await?;
    let request_id = "request-login-source";
    let request_key = sha256_hex(format!("blog-writer:mcp:add-source:{request_id}").as_bytes());
    let source_id = format!("mcp-source-{request_key}");
    sqlx::query("INSERT INTO source_bodies (source_id, article_id, body) VALUES ($1, $2, $3)")
        .bind(&source_id)
        .bind(ARTICLE_ID)
        .bind("orphaned source body")
        .execute(&pool)
        .await?;
    let response = call_tool(
        &app,
        88,
        "add_source",
        json!({
            "id": ARTICLE_ID,
            "url": "https://example.test/private",
            "title": "Private source",
            "summary": "Summary remains available.",
            "key_points": [{"text": "Private claim.", "quote": "Private quote."}],
            "request_id": request_id
        }),
    )
    .await?;
    let response = normalize_tool_call_response(response)?;
    let article = call_tool(&app, 89, "get_article", json!({"id": ARTICLE_ID})).await?;
    let normalized = normalize_source_timestamps(normalize_tool_call_response(article)?);
    let stored_body = sqlx::query_scalar::<_, String>(
        "SELECT body FROM source_bodies WHERE article_id = $1 AND source_id = $2",
    )
    .bind(ARTICLE_ID)
    .bind(&source_id)
    .fetch_optional(&pool)
    .await?;
    let mut expected_article = fixture_article_detail(vec![
        json!({"id": "fixture-adopted-memo", "text": "採用する", "order": 1.0, "state": "adopted", "heading": "見出し ☕️"}),
        json!({"id": "fixture-dismissed-memo", "text": "保留する", "order": 2.0, "state": "dismissed", "heading": null}),
        json!({"id": "fixture-unorganized-memo", "text": "確認する", "order": 3.0, "state": "unorganized", "heading": null}),
        json!({"id": "fixture-stale-anchor-memo", "text": "更新後の見出しを確認する", "order": 4.0, "state": "unorganized", "heading": null}),
    ]);
    expected_article["sources"]
        .as_array_mut()
        .ok_or("expected source list is missing")?
        .insert(
            0,
            json!({
                "id": source_id,
                "kind": "url",
                "title": "Private source",
                "url": "https://example.test/private",
                "file_name": null,
                "checked_at": null,
                "published_at": null,
                "status": "loginRequired",
                "summary": "Summary remains available.",
                "added_at": "timestamp"
            }),
        );
    expected_article["findings"]
        .as_array_mut()
        .ok_or("expected finding list is missing")?;
    assert_eq!(
        (response, normalized, stored_body),
        (
            expected_tool_call_response(
                88,
                json!({
                    "source_id": source_id,
                    "skipped_findings": [{
                        "index": 0,
                        "text": "Private claim.",
                        "quote": "Private quote.",
                        "reason": "login_required"
                    }]
                })
            ),
            expected_tool_call_response(89, expected_article),
            None,
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_refuses_internal_source_urls_through_safe_fetch() -> TestResult {
    let (app, _, pool) =
        make_mcp_app_with_sync_and_pool(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let request_id = "request-internal-source-url";
    let request_key = sha256_hex(format!("blog-writer:mcp:add-source:{request_id}").as_bytes());
    let response = call_tool(
        &app,
        92,
        "add_source",
        json!({
            "id": ARTICLE_ID,
            "url": "http://127.0.0.1:3000/private",
            "title": "Internal source",
            "summary": "Summary remains available.",
            "key_points": [{"text": "Claim.", "quote": "Quote."}],
            "request_id": request_id
        }),
    )
    .await?;
    let body_rows = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM source_bodies")
        .fetch_one(&pool)
        .await?;
    assert_eq!(
        (normalize_tool_call_response(response)?, body_rows),
        (
            expected_tool_call_response(
                92,
                json!({
                    "source_id": format!("mcp-source-{request_key}"),
                    "skipped_findings": [{
                        "index": 0,
                        "text": "Claim.",
                        "quote": "Quote.",
                        "reason": "source_body_unavailable"
                    }]
                })
            ),
            0,
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_does_not_save_a_source_if_the_article_is_trashed_during_fetch() -> TestResult {
    let started = Arc::new(Semaphore::new(0));
    let release = Arc::new(Semaphore::new(0));
    let fetcher: Arc<dyn SafeFetchService> = Arc::new(GatedMcpFetcher {
        response: FetchResponse {
            final_url: reqwest::Url::parse("https://example.test/source")?,
            body: SOURCE_PAGE_HTML.to_vec(),
            content_type: Some("text/html; charset=utf-8".to_owned()),
        },
        started: started.clone(),
        release: release.clone(),
        fetch_count: Arc::new(AtomicUsize::new(0)),
    });
    let (app, sync, pool) =
        make_mcp_app_with_fetcher(true, vec!["127.0.0.1:3000".to_owned()], fetcher).await?;
    let request_id = "request-source-trashed-during-fetch";
    let source_id = format!(
        "mcp-source-{}",
        sha256_hex(format!("blog-writer:mcp:add-source:{request_id}").as_bytes())
    );
    let app_for_call = app.clone();
    let request = tokio::spawn(async move {
        call_tool(
            &app_for_call,
            93,
            "add_source",
            json!({
                "id": ARTICLE_ID,
                "url": "https://example.test/source",
                "title": "Source",
                "summary": "Summary",
                "key_points": [],
                "request_id": request_id
            }),
        )
        .await
    });
    let permit = started.acquire().await?;
    permit.forget();
    update_document_map_string(
        &sync,
        "article-index",
        "articles",
        ARTICLE_ID,
        "trashedAt",
        "trashed during fetch",
        OffsetKind::Bytes,
    )
    .await?;
    release.add_permits(1);
    let response = request.await??;
    let article_document = sync.open_document(ARTICLE_ID.to_owned()).await?;
    let article_snapshot = Doc::with_options(Options {
        client_id: ClientID::new(5001),
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    article_snapshot
        .transact_mut()
        .apply_update(Update::decode_v1(&article_document.encode_state().await)?)?;
    let transaction = article_snapshot.transact();
    let has_source = transaction
        .get_map("sources")
        .is_some_and(|sources| sources.get(&transaction, &source_id).is_some());
    let body_rows = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM source_bodies")
        .fetch_one(&pool)
        .await?;
    assert_eq!(
        (response, has_source, body_rows),
        (
            json!({
                "jsonrpc": "2.0",
                "id": 93,
                "error": {"code": -32002, "message": "article not found"}
            }),
            false,
            0,
        )
    );
    Ok(())
}

#[rstest]
#[case::non_http_url(
    "fixture-article",
    "file:///secret",
    "Source",
    "Claim",
    "Quote",
    "request-invalid-url",
    "source URL must be a valid HTTP or HTTPS URL"
)]
#[case::url_credentials(
    "fixture-article",
    "https://writer@example.test/source",
    "Source",
    "Claim",
    "Quote",
    "request-url-credentials",
    "source URL must be a valid HTTP or HTTPS URL without credentials"
)]
#[case::blank_article_id(
    " ",
    "https://example.test/source",
    "Source",
    "Claim",
    "Quote",
    "request-blank-article-id",
    "article id must not be empty"
)]
#[case::blank_title(
    "fixture-article",
    "https://example.test/source",
    " ",
    "Claim",
    "Quote",
    "request-blank-title",
    "source title must not be empty"
)]
#[case::blank_request_id(
    "fixture-article",
    "https://example.test/source",
    "Source",
    "Claim",
    "Quote",
    " ",
    "request_id must not be empty"
)]
#[case::blank_key_point_text(
    "fixture-article",
    "https://example.test/source",
    "Source",
    " ",
    "Quote",
    "request-blank-key-point-text",
    "key points must contain non-empty text and quote values"
)]
#[case::blank_key_point_quote(
    "fixture-article",
    "https://example.test/source",
    "Source",
    "Claim",
    " ",
    "request-blank-key-point-quote",
    "key points must contain non-empty text and quote values"
)]
#[tokio::test]
async fn mcp_http_rejects_invalid_add_source_inputs_without_writing(
    #[case] article_id: &str,
    #[case] url: &str,
    #[case] title: &str,
    #[case] key_point_text: &str,
    #[case] key_point_quote: &str,
    #[case] request_id: &str,
    #[case] expected_message: &str,
) -> TestResult {
    let (app, _, pool) = make_mcp_app_with_fetcher(
        true,
        vec!["127.0.0.1:3000".to_owned()],
        successful_source_fetcher()?,
    )
    .await?;
    let response = call_tool(
        &app,
        90,
        "add_source",
        json!({
            "id": article_id,
            "url": url,
            "title": title,
            "summary": "Summary",
            "key_points": [{"text": key_point_text, "quote": key_point_quote}],
            "request_id": request_id
        }),
    )
    .await?;
    let article = normalize_tool_call_response(
        call_tool(&app, 96, "get_article", json!({"id": ARTICLE_ID})).await?,
    )?;
    let body_rows = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM source_bodies")
        .fetch_one(&pool)
        .await?;
    assert_eq!(
        (response, body_rows, article),
        (
            json!({
                "jsonrpc": "2.0",
                "id": 90,
                "error": {"code": -32602, "message": expected_message}
            }),
            0,
            expected_tool_call_response(
                96,
                fixture_article_detail(vec![
                    json!({"id": "fixture-adopted-memo", "text": "採用する", "order": 1.0, "state": "adopted", "heading": "見出し ☕️"}),
                    json!({"id": "fixture-dismissed-memo", "text": "保留する", "order": 2.0, "state": "dismissed", "heading": null}),
                    json!({"id": "fixture-unorganized-memo", "text": "確認する", "order": 3.0, "state": "unorganized", "heading": null}),
                    json!({"id": "fixture-stale-anchor-memo", "text": "更新後の見出しを確認する", "order": 4.0, "state": "unorganized", "heading": null})
                ])
            ),
        )
    );
    Ok(())
}

#[rstest]
#[case::trashed_article("fixture-trashed-article")]
#[case::missing_article("missing-source-article")]
#[tokio::test]
async fn mcp_http_rejects_add_source_to_missing_or_trashed_articles(
    #[case] article_id: &str,
) -> TestResult {
    let (app, _, pool) = make_mcp_app_with_fetcher(
        true,
        vec!["127.0.0.1:3000".to_owned()],
        successful_source_fetcher()?,
    )
    .await?;
    let response = call_tool(
        &app,
        91,
        "add_source",
        json!({
            "id": article_id,
            "url": "https://example.test/source",
            "title": "Not saved",
            "summary": "Not saved",
            "key_points": [],
            "request_id": "request-missing-source-article"
        }),
    )
    .await?;
    let body_rows = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM source_bodies")
        .fetch_one(&pool)
        .await?;
    assert_eq!(
        (response, body_rows),
        (
            json!({
                "jsonrpc": "2.0",
                "id": 91,
                "error": {"code": -32002, "message": "article not found"}
            }),
            0,
        )
    );
    Ok(())
}

#[tokio::test]
async fn mcp_http_add_memos_updates_the_article_timestamp() -> TestResult {
    let app = make_mcp_app(true).await?;
    let added = call_tool(
        &app,
        54,
        "add_memos",
        json!({"id": ARTICLE_ID, "texts": ["更新日時を進める"], "request_id": "request-update-time"}),
    )
    .await?;
    let articles = call_tool(&app, 55, "list_articles", json!({})).await?;
    let normalized_articles =
        normalize_article_update_timestamp(normalize_tool_call_response(articles)?, ARTICLE_ID, 20);
    assert_eq!(
        (normalize_tool_call_response(added)?, normalized_articles),
        (
            expected_tool_call_response(
                54,
                json!({"ids": [format!("mcp-memo-{}-0", sha256_hex(b"blog-writer:mcp:add-memos:request-update-time"))]})
            ),
            expected_tool_call_response(
                55,
                json!({
                    "articles": [
                        {"id": ARTICLE_ID, "title": "設計メモ 😀", "created_at": 10, "updated_at": "newer"},
                        {"id": SECOND_ARTICLE_ID, "title": "MCP Planning", "created_at": 30, "updated_at": null}
                    ]
                })
            ),
        )
    );
    Ok(())
}

#[rstest]
#[case::trashed_article("fixture-trashed-article")]
#[case::missing_article("missing-fixture-article")]
#[tokio::test]
async fn mcp_http_rejects_memo_additions_to_missing_or_trashed_articles(
    #[case] article_id: &str,
) -> TestResult {
    let (app, sync) = make_mcp_app_with_sync(true, vec!["127.0.0.1:3000".to_owned()]).await?;
    let index_document = sync.open_document("article-index".to_owned()).await?;
    let article_document = sync.open_document(article_id.to_owned()).await?;
    let mut index_updates = index_document.subscribe_updates();
    let mut article_updates = article_document.subscribe_updates();
    let response = call_tool(
        &app,
        39,
        "add_memos",
        json!({"id": article_id, "texts": ["追加しない"], "request_id": "request-rejected"}),
    )
    .await?;
    assert_eq!(
        (
            response,
            matches!(
                index_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
            matches!(
                article_updates.try_recv(),
                Err(tokio::sync::broadcast::error::TryRecvError::Empty)
            ),
        ),
        (
            json!({
            "jsonrpc": "2.0",
            "id": 39,
            "error": {"code": -32002, "message": "article not found"}
            }),
            true,
            true,
        )
    );
    Ok(())
}

#[rstest]
#[case::no_texts(json!({"id": ARTICLE_ID, "texts": [], "request_id": "request-invalid"}), "memos must contain at least one non-empty text")]
#[case::blank_text(json!({"id": ARTICLE_ID, "texts": ["  "], "request_id": "request-invalid"}), "memos must contain at least one non-empty text")]
#[case::blank_request_id(json!({"id": ARTICLE_ID, "texts": ["memo"], "request_id": " "}), "request_id must not be empty")]
#[tokio::test]
async fn mcp_http_reports_invalid_memo_inputs(
    #[case] arguments: Value,
    #[case] message: &str,
) -> TestResult {
    let app = make_mcp_app(true).await?;
    let response = call_tool(&app, 40, "add_memos", arguments).await?;
    assert_eq!(
        response,
        json!({
            "jsonrpc": "2.0",
            "id": 40,
            "error": {"code": -32602, "message": message}
        })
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
    make_mcp_app_with_sync(seed_articles, allowed_hosts)
        .await
        .map(|(app, _)| app)
}

async fn make_mcp_app_with_sync(
    seed_articles: bool,
    allowed_hosts: Vec<String>,
) -> TestResult<(axum::Router, SyncService)> {
    make_mcp_app_with_sync_and_pool(seed_articles, allowed_hosts)
        .await
        .map(|(app, sync, _)| (app, sync))
}

async fn make_mcp_app_with_sync_and_pool(
    seed_articles: bool,
    allowed_hosts: Vec<String>,
) -> TestResult<(axum::Router, SyncService, sqlx::AnyPool)> {
    let pool = crate::db::initialize(Some("sqlite::memory:")).await?;
    let state = AppState::new(None, LlmConfig::default(), Some(pool.clone()))?;
    let sync = state
        .sync
        .as_ref()
        .ok_or("sync service is missing")?
        .clone();
    if seed_articles {
        seed_articles_for_mcp(&sync).await?;
    }
    Ok((
        crate::app_for_config(
            state,
            false,
            true,
            allowed_hosts.clone(),
            HostOriginPolicy::new(allowed_hosts, vec![]),
        ),
        sync,
        pool,
    ))
}

async fn make_mcp_app_with_fetcher(
    seed_articles: bool,
    allowed_hosts: Vec<String>,
    fetcher: Arc<dyn SafeFetchService>,
) -> TestResult<(axum::Router, SyncService, sqlx::AnyPool)> {
    let pool = crate::db::initialize(Some("sqlite::memory:")).await?;
    let mut state = AppState::new(None, LlmConfig::default(), Some(pool.clone()))?;
    state.safe_fetch = fetcher;
    let sync = state
        .sync
        .as_ref()
        .ok_or("sync service is missing")?
        .clone();
    if seed_articles {
        seed_articles_for_mcp(&sync).await?;
    }
    Ok((
        crate::app_for_config(
            state,
            false,
            true,
            allowed_hosts.clone(),
            HostOriginPolicy::new(allowed_hosts, vec![]),
        ),
        sync,
        pool,
    ))
}

fn successful_source_fetcher() -> TestResult<Arc<dyn SafeFetchService>> {
    Ok(Arc::new(McpTestFetcher {
        response: Some(FetchResponse {
            final_url: reqwest::Url::parse("https://example.test/source")?,
            body: SOURCE_PAGE_HTML.to_vec(),
            content_type: Some("text/html; charset=utf-8".to_owned()),
        }),
        requires_login: false,
    }))
}

#[fixture]
async fn mcp_websocket_server_with_articles() -> TestResult<McpWebSocketServer> {
    start_mcp_websocket_server(true).await
}

#[fixture]
async fn mcp_websocket_server_without_articles() -> TestResult<McpWebSocketServer> {
    start_mcp_websocket_server(false).await
}

async fn start_mcp_websocket_server(seed_articles: bool) -> TestResult<McpWebSocketServer> {
    let (listener, websocket_host) = test_support::bind_ephemeral().await?;
    let (app, sync, pool) = make_mcp_app_with_sync_and_pool(
        seed_articles,
        vec![websocket_host.clone(), "127.0.0.1:3000".to_owned()],
    )
    .await?;
    let websocket_server = test_support::serve_router(listener, app.clone()).await?;

    Ok(McpWebSocketServer {
        app,
        sync,
        pool,
        websocket_server,
    })
}

async fn update_document_map_string(
    sync: &SyncService,
    document_id: &str,
    map_name: &str,
    entry_id: &str,
    field: &str,
    value: &str,
    offset_kind: OffsetKind,
) -> TestResult {
    let document = sync.open_document(document_id.to_owned()).await?;
    let base = Doc::with_options(Options {
        client_id: ClientID::new(4001),
        offset_kind,
        ..Options::default()
    });
    base.transact_mut()
        .apply_update(Update::decode_v1(&document.encode_state().await)?)?;
    let state_vector = base.transact().state_vector();
    let map = base.get_or_insert_map(map_name);
    let entry = map
        .get(&base.transact(), entry_id)
        .and_then(|entry| MapRef::try_from(entry).ok())
        .ok_or("fixture entry is missing")?;
    entry.insert(&mut base.transact_mut(), field, value);
    let update = base.transact().encode_diff_v1(&state_vector);
    document.apply_update(&update).await?;
    Ok(())
}

async fn append_document_text(
    sync: &SyncService,
    document_id: &str,
    text_name: &str,
    value: &str,
    offset_kind: OffsetKind,
) -> TestResult {
    let document = sync.open_document(document_id.to_owned()).await?;
    let base = Doc::with_options(Options {
        client_id: ClientID::new(4003),
        offset_kind,
        ..Options::default()
    });
    base.transact_mut()
        .apply_update(Update::decode_v1(&document.encode_state().await)?)?;
    let state_vector = base.transact().state_vector();
    let text = base.get_or_insert_text(text_name);
    let length = text.len(&base.transact());
    text.insert(&mut base.transact_mut(), length, value);
    document
        .apply_update(&base.transact().encode_diff_v1(&state_vector))
        .await?;
    Ok(())
}

async fn remove_document_map_entry(
    sync: &SyncService,
    document_id: &str,
    map_name: &str,
    entry_id: &str,
    offset_kind: OffsetKind,
) -> TestResult {
    let document = sync.open_document(document_id.to_owned()).await?;
    let base = Doc::with_options(Options {
        client_id: ClientID::new(4002),
        offset_kind,
        ..Options::default()
    });
    base.transact_mut()
        .apply_update(Update::decode_v1(&document.encode_state().await)?)?;
    let state_vector = base.transact().state_vector();
    let map = base.get_or_insert_map(map_name);
    map.remove(&mut base.transact_mut(), entry_id);
    let update = base.transact().encode_diff_v1(&state_vector);
    document.apply_update(&update).await?;
    Ok(())
}

fn read_memos_for_test(doc: &Doc) -> TestResult<Vec<(String, String, f64)>> {
    let transaction = doc.transact();
    let memos = transaction.get_map("memos").ok_or("memo map is missing")?;
    let mut memos = memos
        .iter(&transaction)
        .filter_map(|(id, value)| {
            let memo = MapRef::try_from(value).ok()?;
            let text = match memo.get(&transaction, "text")? {
                Out::Any(Any::String(text)) => text.to_string(),
                _ => return None,
            };
            let order = match memo.get(&transaction, "order")? {
                Out::Any(Any::Number(Number::Int(order))) => order as f64,
                Out::Any(Any::Number(Number::Float(order))) => order,
                _ => return None,
            };
            Some((id.to_owned(), text, order))
        })
        .collect::<Vec<_>>();
    memos.sort_by(|left, right| {
        left.2
            .total_cmp(&right.2)
            .then_with(|| left.0.cmp(&right.0))
    });
    Ok(memos)
}

fn read_body_for_test(doc: &Doc) -> TestResult<String> {
    let transaction = doc.transact();
    let body = transaction
        .get_text("body")
        .ok_or("article body is missing")?;
    Ok(body.get_string(&transaction))
}

fn read_premise_for_test(
    doc: &Doc,
) -> TestResult<(Option<String>, Option<String>, Option<String>)> {
    let transaction = doc.transact();
    let Some(premise) = transaction.get_map("premise") else {
        return Ok((None, None, None));
    };
    let values =
        ["audience", "purpose", "claim"].map(|field| match premise.get(&transaction, field) {
            Some(Out::Any(Any::String(value))) => Some(value.to_string()),
            _ => None,
        });
    Ok((values[0].clone(), values[1].clone(), values[2].clone()))
}

async fn receive_optional_websocket_binary(
    client: &mut test_support::Client,
    duration: Duration,
) -> TestResult<Option<Vec<u8>>> {
    match timeout(duration, test_support::receive_binary(client)).await {
        Ok(frame) => Ok(Some(frame?)),
        Err(_) => Ok(None),
    }
}

fn read_article_index_entry(
    doc: &Doc,
    article_id: &str,
) -> TestResult<(String, bool, Option<f64>)> {
    let transaction = doc.transact();
    let articles = transaction
        .get_map("articles")
        .ok_or("article index map is missing")?;
    let article = articles
        .get(&transaction, article_id)
        .and_then(|value| MapRef::try_from(value).ok())
        .ok_or("article index entry is missing")?;
    let title = match article.get(&transaction, "title") {
        Some(Out::Any(Any::String(title))) => title.to_string(),
        _ => return Err("article title is missing".into()),
    };
    let has_created_at = matches!(
        article.get(&transaction, "createdAt"),
        Some(Out::Any(Any::Number(Number::Int(_) | Number::Float(_))))
    );
    let updated_at = match article.get(&transaction, "updatedAt") {
        Some(Out::Any(Any::Number(Number::Int(value)))) => Some(value as f64),
        Some(Out::Any(Any::Number(Number::Float(value)))) => Some(value),
        _ => None,
    };
    Ok((title, has_created_at, updated_at))
}

fn normalize_article_update_timestamp(
    mut response: Value,
    article_id: &str,
    previous: i64,
) -> Value {
    for pointer in [
        "/result/structuredContent/articles",
        "/result/content/0/text/articles",
    ] {
        if let Some(articles) = response.pointer_mut(pointer).and_then(Value::as_array_mut) {
            for article in articles
                .iter_mut()
                .filter(|article| article["id"] == article_id)
            {
                let updated_at = article["updated_at"].as_i64();
                article["updated_at"] =
                    if updated_at.is_some_and(|updated_at| updated_at > previous) {
                        json!("newer")
                    } else {
                        json!(updated_at)
                    };
            }
        }
    }
    response
}

fn normalize_created_article_timestamps(mut response: Value, article_id: &str) -> Value {
    for pointer in [
        "/result/structuredContent/articles",
        "/result/content/0/text/articles",
    ] {
        if let Some(articles) = response.pointer_mut(pointer).and_then(Value::as_array_mut) {
            for article in articles
                .iter_mut()
                .filter(|article| article["id"] == article_id)
            {
                article["created_at"] = if article["created_at"].as_i64().is_some() {
                    json!("number")
                } else {
                    json!("invalid")
                };
                article["updated_at"] = if article["updated_at"].as_i64().is_some() {
                    json!("number")
                } else {
                    json!("invalid")
                };
            }
        }
    }
    response
}

fn fixture_article_detail(memos: Vec<Value>) -> Value {
    json!({
        "id": ARTICLE_ID,
        "title": "設計メモ 😀",
        "premise": {
            "audience": "読者",
            "purpose": "要点を整理",
            "claim": "確認可能な主張"
        },
        "headings": [{
            "level": 1,
            "text": "見出し ☕️",
            "from": 6,
            "to": 14,
            "children": [{"level": 2, "text": "次の節", "from": 38, "to": 44, "children": []}]
        }],
        "memos": memos,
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
        }],
        "proposals": []
    })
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
    sort_json_keys(&mut response);
    response
}

fn sort_json_keys(value: &mut Value) {
    match value {
        Value::Object(object) => {
            let mut entries = std::mem::take(object).into_iter().collect::<Vec<_>>();
            entries.sort_by(|left, right| left.0.cmp(&right.0));
            for (key, mut value) in entries {
                sort_json_keys(&mut value);
                object.insert(key, value);
            }
        }
        Value::Array(values) => {
            for value in values {
                sort_json_keys(value);
            }
        }
        _ => {}
    }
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
    normalize_tool_list(json!({
        "jsonrpc": "2.0",
        "id": 2,
        "result": {
            "resultType": "complete",
            "ttlMs": 0,
            "cacheScope": "public",
            "tools": [
                {
                    "name": "add_memos",
                    "description": "Append one or more memos to an article. Reusing request_id returns the same memo IDs without restoring or overwriting memos.",
                    "inputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "required": ["id", "texts", "request_id"],
                        "type": "object",
                        "properties": {
                            "id": {"description": "Article ID.", "type": "string"},
                            "texts": {"description": "One or more memo texts to append.", "type": "array", "items": {"type": "string"}},
                            "request_id": {"description": "Stable request ID used to make retries idempotent.", "type": "string"}
                        }
                    },
                    "outputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "required": ["ids"],
                        "type": "object",
                        "properties": {"ids": {"type": "array", "items": {"type": "string"}}}
                    },
                    "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false}
                },
                {
                    "name": "add_source",
                    "description": "Add a URL source and save only key points whose quotes appear in its fetched body. Reusing request_id returns the original result without restoring or overwriting data.",
                    "inputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "required": ["id", "url", "title", "summary", "key_points", "request_id"],
                        "type": "object",
                        "properties": {
                            "id": {"description": "Article ID.", "type": "string"},
                            "url": {"description": "HTTP or HTTPS URL of the source.", "type": "string"},
                            "title": {"description": "Source title.", "type": "string"},
                            "summary": {"description": "Short summary of the source.", "type": "string"},
                            "key_points": {"description": "Key points and verbatim quotes that support them.", "type": "array", "items": {"$ref": "#/$defs/KeyPoint"}},
                            "request_id": {"description": "Stable request ID used to make retries idempotent.", "type": "string"}
                        },
                        "$defs": {"KeyPoint": {"type": "object", "properties": {
                            "text": {"type": "string"}, "quote": {"type": "string"}
                        }, "required": ["text", "quote"]}}
                    },
                    "outputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "required": ["source_id", "skipped_findings"],
                        "type": "object",
                        "properties": {
                            "source_id": {"type": "string"},
                            "skipped_findings": {"type": "array", "items": {"$ref": "#/$defs/SkippedFinding"}}
                        },
                        "$defs": {"SkippedFinding": {"type": "object", "properties": {
                            "index": {"type": "integer", "format": "uint", "minimum": 0},
                            "text": {"type": "string"},
                            "quote": {"type": "string"},
                            "reason": {"type": "string"}
                        }, "required": ["index", "text", "quote", "reason"]}}
                    },
                    "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": true}
                },
                {
                    "name": "create_article",
                    "description": "Create an article with a title. Reusing request_id returns the same article ID without overwriting it.",
                    "inputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "required": ["title", "request_id"],
                        "type": "object",
                        "properties": {
                            "title": {"description": "Article title.", "type": "string"},
                            "request_id": {"description": "Stable request ID used to make retries idempotent.", "type": "string"}
                        }
                    },
                    "outputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "required": ["id"],
                        "type": "object",
                        "properties": {"id": {"type": "string"}}
                    },
                    "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false}
                },
                {
                    "name": "edit_body",
                    "description": "Edit an article body only when the user directly asks you to make the edit. For normal suggestions, use propose_edits when available or reply with the suggested text in the conversation. Call get_body first and provide its revision plus unique before/after text replacements.",
                    "inputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "$defs": {"BodyReplacement": {"type": "object", "properties": {"before": {"type": "string"}, "after": {"type": "string"}}, "required": ["before", "after"]}},
                        "properties": {
                            "id": {"description": "Article ID.", "type": "string"},
                            "revision": {"description": "SHA-256 revision returned by get_body.", "type": "string"},
                            "replacements": {"description": "One or more unique exact-text replacements. Use one empty before value only to start an empty body.", "type": "array", "items": {"$ref": "#/$defs/BodyReplacement"}}
                        },
                        "required": ["id", "revision", "replacements"],
                        "type": "object"
                    },
                    "outputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "required": ["body", "revision"],
                        "type": "object",
                        "properties": {"body": {"type": "string"}, "revision": {"type": "string"}}
                    },
                    "annotations": {"readOnlyHint": false, "destructiveHint": true, "idempotentHint": true, "openWorldHint": false}
                },
                {
                    "name": "get_article",
                    "description": "Read an article's title, premise, headings, memos, sources, findings, and body change proposals with their statuses.",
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
                            }, "required": ["id", "source_id", "text", "quote"]},
                            "Proposal": {"type": "object", "properties": {
                                "id": {"type": "string"},
                                "original": {"type": "string"},
                                "replacement": {"type": "string"},
                                "note": {"type": "string"},
                                "status": {"type": "string"}
                            }, "required": ["id", "original", "replacement", "note", "status"]}
                        },
                        "type": "object",
                        "properties": {
                            "id": {"type": "string"},
                            "title": {"type": "string"},
                            "premise": {"$ref": "#/$defs/Premise"},
                            "headings": {"type": "array", "items": {"$ref": "#/$defs/Heading"}},
                            "memos": {"type": "array", "items": {"$ref": "#/$defs/Memo"}},
                            "sources": {"type": "array", "items": {"$ref": "#/$defs/Source"}},
                            "findings": {"type": "array", "items": {"$ref": "#/$defs/Finding"}},
                            "proposals": {"type": "array", "items": {"$ref": "#/$defs/Proposal"}}
                        },
                        "required": ["id", "title", "premise", "headings", "memos", "sources", "findings", "proposals"]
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
                    "name": "update_article",
                    "description": "Change an article title or premise only when the user directly asks you to make the edit. For normal suggestions, use propose_edits when available or reply with the suggestion in the conversation. Call get_article first and provide the current before value for each field you change.",
                    "inputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "required": ["id"],
                        "type": "object",
                        "properties": {
                            "id": {"description": "Article ID.", "type": "string"},
                            "title": {"description": "Optional title change. before must match the current title.", "anyOf": [{"$ref": "#/$defs/FieldChange"}, {"type": "null"}]},
                            "premise": {"description": "Optional premise field changes. Null means the field is unset.", "anyOf": [{"$ref": "#/$defs/PremiseChanges"}, {"type": "null"}]}
                        },
                        "$defs": {
                            "FieldChange": {"type": "object", "properties": {"before": {"type": "string"}, "after": {"type": "string"}}, "required": ["before", "after"]},
                            "PremiseChanges": {"type": "object", "properties": {
                                "audience": {"anyOf": [{"$ref": "#/$defs/FieldChange2"}, {"type": "null"}]},
                                "purpose": {"anyOf": [{"$ref": "#/$defs/FieldChange2"}, {"type": "null"}]},
                                "claim": {"anyOf": [{"$ref": "#/$defs/FieldChange2"}, {"type": "null"}]}
                            }},
                            "FieldChange2": {"type": "object", "properties": {"before": {"$ref": "#/$defs/NullableString"}, "after": {"$ref": "#/$defs/NullableString"}}, "required": ["before", "after"]},
                            "NullableString": {"anyOf": [{"type": "string"}, {"type": "null"}]}
                        }
                    },
                    "outputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "$defs": {"Premise": {"type": "object", "properties": {"audience": {"type": ["string", "null"]}, "purpose": {"type": ["string", "null"]}, "claim": {"type": ["string", "null"]}}}},
                        "required": ["id", "title", "premise"],
                        "type": "object",
                        "properties": {"id": {"type": "string"}, "title": {"type": "string"}, "premise": {"$ref": "#/$defs/Premise"}}
                    },
                    "annotations": {"readOnlyHint": false, "destructiveHint": true, "idempotentHint": true, "openWorldHint": false}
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
                },
                {
                    "name": "propose_edits",
                    "description": "Propose changes to an article's body for review in the editor. Use this tool by default when asked to edit article text; it leaves the body unchanged until each proposal is accepted. For an empty article body, submit one edit with an empty original to propose its opening text.",
                    "inputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "required": ["id", "edits", "request_id"],
                        "type": "object",
                        "properties": {
                            "id": {"description": "Article ID.", "type": "string"},
                            "edits": {"description": "One or more text replacements to propose without changing the article body. A single edit may use an empty original to propose an insertion when the article body is empty.", "type": "array", "items": {"$ref": "#/$defs/ProposedEdit"}},
                            "request_id": {"description": "Stable request ID used to make retries idempotent.", "type": "string"}
                        },
                        "$defs": {
                            "ProposedEdit": {"type": "object", "properties": {
                                "original": {"description": "Exact text to replace. It must occur exactly once in the current body. Use an empty string only for a single insertion into an empty article body.", "type": "string"},
                                "replacement": {"description": "Replacement text. Use an empty string to propose deleting the original text.", "type": "string"},
                                "note": {"description": "Reason for the proposed edit.", "type": "string"}
                            }, "required": ["original", "replacement", "note"]}
                        }
                    },
                    "outputSchema": {
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "required": ["ids"],
                        "type": "object",
                        "properties": {"ids": {"type": "array", "items": {"type": "string"}}}
                    },
                    "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false}
                }
            ]
        }
    }))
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
    let target_start = ARTICLE_BODY
        .find("本文です。")
        .ok_or("proposal fixture sentence is missing")?;
    let split_at = target_start + "本".len();
    body.insert(&mut article.transact_mut(), 0, &ARTICLE_BODY[..split_at]);
    let body_length = body.len(&article.transact());
    body.insert(
        &mut article.transact_mut(),
        body_length,
        &ARTICLE_BODY[split_at..],
    );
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

async fn read_proposals_from_sync(
    sync: &SyncService,
    article_id: &str,
) -> TestResult<Vec<(String, String)>> {
    let document = sync.open_document(article_id.to_owned()).await?;
    let doc = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    doc.transact_mut()
        .apply_update(Update::decode_v1(&document.encode_state().await)?)?;
    read_proposals_for_test(&doc)
}

async fn read_proposal_created_at_from_sync(
    sync: &SyncService,
    article_id: &str,
    proposal_id: &str,
) -> TestResult<String> {
    let document = sync.open_document(article_id.to_owned()).await?;
    let doc = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    doc.transact_mut()
        .apply_update(Update::decode_v1(&document.encode_state().await)?)?;
    let transaction = doc.transact();
    let proposals = transaction
        .get_map("proposals")
        .ok_or("proposals map missing")?;
    let proposal = proposals
        .get(&transaction, proposal_id)
        .and_then(|value| MapRef::try_from(value).ok())
        .ok_or("proposal is missing")?;
    match proposal
        .get(&transaction, "createdAt")
        .ok_or("createdAt is missing")?
    {
        Out::Any(Any::String(value)) => Ok(value.to_string()),
        _ => Err("createdAt is not a string".into()),
    }
}

fn normalize_proposal_timestamp(value: &str) -> String {
    const TEMPLATE: &[u8] = b"0000-00-00T00:00:00.000Z";
    let bytes = value.as_bytes();
    let valid = bytes.len() == TEMPLATE.len()
        && bytes.iter().zip(TEMPLATE).all(|(byte, expected)| {
            if *expected == b'0' {
                byte.is_ascii_digit()
            } else {
                byte == expected
            }
        });
    if valid {
        "<timestamp>".to_owned()
    } else {
        value.to_owned()
    }
}

async fn read_proposal_positions_from_sync(
    sync: &SyncService,
    article_id: &str,
    proposal_id: &str,
) -> TestResult<Value> {
    let document = sync.open_document(article_id.to_owned()).await?;
    let doc = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    doc.transact_mut()
        .apply_update(Update::decode_v1(&document.encode_state().await)?)?;
    let transaction = doc.transact();
    let proposals = transaction
        .get_map("proposals")
        .ok_or("proposals map missing")?;
    let proposal = proposals
        .get(&transaction, proposal_id)
        .and_then(|value| MapRef::try_from(value).ok())
        .ok_or("proposal is missing")?;
    let from = match proposal
        .get(&transaction, "from")
        .ok_or("from is missing")?
    {
        Out::Any(value @ Any::Map(_)) => serde_json::to_value(value)?,
        _ => return Err("from is not a map".into()),
    };
    let to = match proposal.get(&transaction, "to").ok_or("to is missing")? {
        Out::Any(value @ Any::Map(_)) => serde_json::to_value(value)?,
        _ => return Err("to is not a map".into()),
    };
    Ok(json!({
        "from": from,
        "to": to
    }))
}

fn read_proposals_for_test(doc: &Doc) -> TestResult<Vec<(String, String)>> {
    let transaction = doc.transact();
    let Some(proposals) = transaction.get_map("proposals") else {
        return Ok(Vec::new());
    };
    let mut result = proposals
        .iter(&transaction)
        .filter_map(|(id, value)| {
            let proposal = MapRef::try_from(value).ok()?;
            match proposal.get(&transaction, "status")? {
                Out::Any(Any::String(status)) => Some(Ok((id.to_string(), status.to_string()))),
                _ => None,
            }
        })
        .collect::<TestResult<Vec<_>>>()?;
    result.sort_by(|left, right| left.0.cmp(&right.0));
    Ok(result)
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
