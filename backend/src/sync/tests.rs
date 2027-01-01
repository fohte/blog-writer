use std::{collections::HashMap, error::Error, time::Duration};

use axum::Router;
use futures_util::{SinkExt, StreamExt};
use indoc::indoc;
use sqlx::{AnyPool, ConnectOptions, Row, postgres::PgPool, sqlite::SqlitePool};
use tokio::{net::TcpListener, time::timeout};
use tokio_tungstenite::{connect_async, tungstenite::Message as ClientMessage};
use yrs::{
    Any, Array, ArrayPrelim, Doc, GetString, Map, MapPrelim, MapRef, Number, OffsetKind, Options,
    Out, ReadTxn, StateVector, TextPrelim, Transact, Update,
    sync::{Awareness, AwarenessUpdate, Message as YMessage, SyncMessage},
    types::{Text, ToJson},
    updates::{decoder::Decode, encoder::Encode},
};

use crate::{
    app::{AppState, router},
    db,
    host_origin::HostOriginPolicy,
    sync::{
        SyncService, protocol,
        test_support::{self, Client, apply_frame, count_updates, receive_binary},
    },
};

type TestResult<T = ()> = Result<T, Box<dyn Error + Send + Sync>>;

struct TestServer {
    server: test_support::TestServer,
    sync: SyncService,
}

async fn start_server(pool: AnyPool) -> TestResult<TestServer> {
    let (listener, host) = test_support::bind_ephemeral().await?;
    let state = AppState::new(None, Some(pool), None)?;
    let sync = state
        .sync
        .clone()
        .ok_or("test server has no sync service")?;
    let policy = HostOriginPolicy::new(vec![host.clone()], Vec::new());
    let app: Router = router(state, policy);
    let server = test_support::serve_router(listener, app).await?;

    Ok(TestServer { server, sync })
}

async fn open_client(server: &TestServer, doc_id: &str) -> TestResult<(Client, Doc)> {
    test_support::open_client(&server.server.url, doc_id, yrs::OffsetKind::Bytes).await
}

async fn connect_with_startup_frames(
    server: &TestServer,
    doc_id: &str,
) -> TestResult<(Client, Vec<Vec<u8>>)> {
    test_support::connect_with_startup_frames(&server.server.url, doc_id).await
}

async fn open_client_with_startup_frames(
    server: &TestServer,
    doc_id: &str,
) -> TestResult<(Client, Doc, Vec<Vec<u8>>)> {
    test_support::open_client_with_startup_frames(
        &server.server.url,
        doc_id,
        yrs::OffsetKind::Bytes,
    )
    .await
}

fn create_text_update(doc: &Doc, index: u32, value: &str) -> Vec<u8> {
    let state_vector = doc.transact().state_vector();
    let text = doc.get_or_insert_text("body");
    text.insert(&mut doc.transact_mut(), index, value);
    doc.transact().encode_state_as_update_v1(&state_vector)
}

fn updates_with_invalid_parent() -> (Vec<u8>, Vec<u8>) {
    let primitive_doc = Doc::with_client_id(41);
    let items = primitive_doc.get_or_insert_array("items");
    items.insert(&mut primitive_doc.transact_mut(), 0, "scalar");
    let primitive_update = primitive_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());

    let nested_doc = Doc::with_client_id(41);
    let items = nested_doc.get_or_insert_array("items");
    let nested = items.insert(&mut nested_doc.transact_mut(), 0, ArrayPrelim::default());
    nested.insert(&mut nested_doc.transact_mut(), 0, "nested");
    let invalid_update = nested_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());

    (primitive_update, invalid_update)
}

fn text_value(doc: &Doc) -> String {
    let text = doc.get_or_insert_text("body");
    text.get_string(&doc.transact())
}

async fn send_update(client: &mut Client, update: Vec<u8>) -> TestResult {
    let frame = protocol::encode_message(&yrs::sync::Message::Sync(
        yrs::sync::SyncMessage::Update(update),
    ));
    client.send(ClientMessage::Binary(frame.into())).await?;
    let _acknowledgement = receive_binary(client).await?;
    Ok(())
}

async fn send_empty_update(client: &mut Client, doc: &Doc) -> TestResult {
    let empty_update = protocol::encode_message(&YMessage::Sync(SyncMessage::SyncStep2(
        Update::EMPTY_V1.to_vec(),
    )));
    client
        .send(ClientMessage::Binary(empty_update.into()))
        .await?;

    let sync_request = protocol::encode_message(&YMessage::Sync(SyncMessage::SyncStep1(
        doc.transact().state_vector(),
    )));
    client
        .send(ClientMessage::Binary(sync_request.into()))
        .await?;
    let _response = receive_binary(client).await?;
    Ok(())
}

async fn reconnect_existing_doc(server: &TestServer, doc_id: &str, doc: &Doc) -> TestResult {
    let (mut client, startup_frames) = connect_with_startup_frames(server, doc_id).await?;
    let server_state_vector = match protocol::decode_messages(&startup_frames[0])?.as_slice() {
        [YMessage::Sync(SyncMessage::SyncStep1(state_vector))] => state_vector.clone(),
        _ => return Err("server did not start with a sync step 1".into()),
    };
    let update = doc.transact().encode_diff_v1(&server_state_vector);
    let frame = protocol::encode_message(&YMessage::Sync(SyncMessage::SyncStep2(update)));
    client.send(ClientMessage::Binary(frame.into())).await?;
    let frame = protocol::encode_message(&YMessage::Sync(SyncMessage::SyncStep1(
        doc.transact().state_vector(),
    )));
    client.send(ClientMessage::Binary(frame.into())).await?;

    loop {
        let frame = receive_binary(&mut client).await?;
        let messages = protocol::decode_messages(&frame)?;
        let has_sync_step_2 = messages
            .iter()
            .any(|message| matches!(message, YMessage::Sync(SyncMessage::SyncStep2(_))));
        if has_sync_step_2 {
            break;
        }
    }
    client.close(None).await?;
    Ok(())
}

async fn reconnect_and_count(
    server: &TestServer,
    pool: &AnyPool,
    doc_id: &str,
    doc: &Doc,
) -> TestResult<i64> {
    reconnect_existing_doc(server, doc_id, doc).await?;
    count_updates(pool, doc_id).await
}

async fn restart_server(server: TestServer, pool: AnyPool) -> TestResult<TestServer> {
    let mut server = server;
    server.server.stop().await?;
    drop(server);
    start_server(pool).await
}

async fn publish_awareness(client: &mut Client, doc: &Doc) -> TestResult<AwarenessUpdate> {
    let mut awareness = Awareness::new(doc.clone());
    awareness.set_local_state_raw(r#"{"user":"writer"}"#);
    let update = awareness.update()?;
    let frame = protocol::encode_message(&YMessage::Awareness(update.clone()));
    client.send(ClientMessage::Binary(frame.into())).await?;
    let _broadcast = receive_binary(client).await?;
    Ok(update)
}

async fn connect_and_edit_twice(pool: AnyPool) -> TestResult {
    let server = start_server(pool).await?;
    let (mut first, mut first_doc) = open_client(&server, "shared-document").await?;
    let (mut second, mut second_doc) = open_client(&server, "shared-document").await?;

    let first_update = create_text_update(&first_doc, 0, "first");
    send_update(&mut first, first_update).await?;
    apply_frame(&mut second_doc, &receive_binary(&mut second).await?)?;

    let second_update = create_text_update(&second_doc, 5, " second");
    send_update(&mut second, second_update).await?;
    timeout(Duration::from_secs(5), async {
        while text_value(&first_doc) != "first second" {
            apply_frame(&mut first_doc, &receive_binary(&mut first).await?)?;
        }
        TestResult::Ok(())
    })
    .await??;

    assert_eq!(
        (text_value(&first_doc), text_value(&second_doc)),
        ("first second".to_owned(), "first second".to_owned()),
    );
    first.close(None).await?;
    second.close(None).await?;
    server.server.task.abort();
    Ok(())
}

async fn sends_existing_awareness_to_late_joiners(pool: AnyPool) -> TestResult {
    let server = start_server(pool).await?;
    let (mut first, first_doc) = open_client(&server, "awareness-document").await?;
    let awareness_update = publish_awareness(&mut first, &first_doc).await?;
    let (mut second, _, startup_frames) =
        open_client_with_startup_frames(&server, "awareness-document").await?;

    assert_eq!(
        protocol::decode_messages(&startup_frames[1])?,
        vec![YMessage::Awareness(awareness_update)],
    );
    second.close(None).await?;
    first.close(None).await?;
    server.server.task.abort();
    Ok(())
}

async fn broadcasts_and_removes_awareness(pool: AnyPool) -> TestResult {
    let server = start_server(pool).await?;
    let (mut first, first_doc) = open_client(&server, "awareness-document").await?;
    let (mut second, _) = open_client(&server, "awareness-document").await?;
    let awareness_update = publish_awareness(&mut first, &first_doc).await?;
    let second_awareness = protocol::decode_messages(&receive_binary(&mut second).await?)?;
    let client_id = *awareness_update
        .clients
        .keys()
        .next()
        .ok_or("awareness update has no client")?;
    let previous_clock = awareness_update
        .clients
        .get(&client_id)
        .ok_or("awareness client id missing from update")?
        .clock;

    first.close(None).await?;
    let removal = protocol::decode_messages(&receive_binary(&mut second).await?)?;
    second.close(None).await?;
    server.server.task.abort();

    assert_eq!(
        (second_awareness, removal),
        (
            vec![YMessage::Awareness(awareness_update)],
            vec![YMessage::Awareness(AwarenessUpdate {
                clients: HashMap::from([(
                    client_id,
                    yrs::sync::awareness::AwarenessUpdateEntry {
                        clock: previous_clock + 1,
                        json: "null".into(),
                    },
                )]),
            })],
        ),
    );
    Ok(())
}

async fn survives_restart_and_compacts(pool: AnyPool) -> TestResult {
    let server = start_server(pool.clone()).await?;
    let (mut client, doc) = open_client(&server, "persistent-document").await?;
    send_update(&mut client, create_text_update(&doc, 0, "one")).await?;
    send_update(&mut client, create_text_update(&doc, 3, " two")).await?;
    client.close(None).await?;
    drop(client);
    drop(doc);
    server.server.task.abort();

    let restarted = start_server(pool.clone()).await?;
    let (mut client, first_doc) = open_client(&restarted, "persistent-document").await?;
    let first_value = text_value(&first_doc);
    let first_rows = count_updates(&pool, "persistent-document").await?;
    client.close(None).await?;
    drop(client);
    drop(first_doc);
    restarted.server.task.abort();

    let compacted_restart = start_server(pool.clone()).await?;
    let (mut client, second_doc) = open_client(&compacted_restart, "persistent-document").await?;
    let second_value = text_value(&second_doc);
    let second_rows = count_updates(&pool, "persistent-document").await?;
    client.close(None).await?;
    compacted_restart.server.task.abort();

    assert_eq!(
        (first_value, first_rows, second_value, second_rows),
        ("one two".to_owned(), 1, "one two".to_owned(), 1),
    );
    Ok(())
}

async fn forwards_server_side_updates(pool: AnyPool) -> TestResult {
    let server = start_server(pool).await?;
    let (mut client, mut client_doc) = open_client(&server, "server-written-document").await?;
    let document = server.sync.open_document("server-written-document").await?;
    let mut updates = document.subscribe_updates();
    let server_doc = Doc::new();
    server_doc
        .transact_mut()
        .apply_update(Update::decode_v1(&document.encode_state().await)?)?;
    let update = create_text_update(&server_doc, 0, "server edit");
    document.apply_update(&update).await?;
    let published = updates.recv().await?;
    apply_frame(&mut client_doc, &receive_binary(&mut client).await?)?;

    assert_eq!(
        (published, text_value(&client_doc)),
        (update, "server edit".to_owned()),
    );
    client.close(None).await?;
    server.server.task.abort();
    Ok(())
}

async fn any_pool(url: &str) -> TestResult<AnyPool> {
    Ok(db::initialize(Some(url)).await?)
}

type DocumentContents = (String, yrs::Any);

#[derive(Clone, Debug, PartialEq)]
struct MemoSnapshot {
    id: String,
    title: Option<String>,
    content: Option<String>,
    legacy_text: Option<String>,
    order: Option<f64>,
    dismissed: Option<bool>,
    adopted_to: Option<String>,
    adopted_at: Option<f64>,
}

#[derive(Debug, PartialEq)]
struct MemoMigrationResult {
    first_load: Vec<MemoSnapshot>,
    second_load: Vec<MemoSnapshot>,
    persisted_after_first_load: Vec<MemoSnapshot>,
    saved_update_unchanged: bool,
    update_counts: (i64, i64),
}

#[derive(Debug, PartialEq)]
struct LiveMemoMigrationResult {
    published_update_count: usize,
    client_snapshot: Vec<MemoSnapshot>,
    persisted_snapshot: Vec<MemoSnapshot>,
    update_counts: (i64, i64),
}

fn memo_snapshots_from_update(update: &[u8]) -> TestResult<Vec<MemoSnapshot>> {
    let doc = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    doc.transact_mut()
        .apply_update(Update::decode_v1(update)?)?;
    let transaction = doc.transact();
    let Some(memos) = transaction.get_map("memos") else {
        return Ok(Vec::new());
    };
    let mut snapshots = memos
        .iter(&transaction)
        .filter_map(|(id, value)| {
            let memo = MapRef::try_from(value).ok()?;
            let title = match memo.get(&transaction, "title") {
                Some(Out::Any(Any::String(value))) => Some(value.to_string()),
                _ => None,
            };
            let content = match memo.get(&transaction, "content") {
                Some(Out::YText(value)) => Some(value.get_string(&transaction)),
                _ => None,
            };
            let legacy_text = match memo.get(&transaction, "text") {
                Some(Out::Any(Any::String(value))) => Some(value.to_string()),
                _ => None,
            };
            let order = match memo.get(&transaction, "order") {
                Some(Out::Any(Any::Number(Number::Int(value)))) => Some(value as f64),
                Some(Out::Any(Any::Number(Number::Float(value)))) => Some(value),
                _ => None,
            };
            let dismissed = match memo.get(&transaction, "dismissed") {
                Some(Out::Any(Any::Bool(value))) => Some(value),
                _ => None,
            };
            let adopted_to = match memo.get(&transaction, "adoptedTo") {
                Some(Out::Any(Any::String(value))) => Some(value.to_string()),
                _ => None,
            };
            let adopted_at = match memo.get(&transaction, "adoptedAt") {
                Some(Out::Any(Any::Number(Number::Int(value)))) => Some(value as f64),
                Some(Out::Any(Any::Number(Number::Float(value)))) => Some(value),
                _ => None,
            };
            Some(MemoSnapshot {
                id: id.to_string(),
                title,
                content,
                legacy_text,
                order,
                dismissed,
                adopted_to,
                adopted_at,
            })
        })
        .collect::<Vec<_>>();
    snapshots.sort_by(|left, right| left.id.cmp(&right.id));
    Ok(snapshots)
}

async fn stored_update(
    pool: &AnyPool,
    kind: super::database::DatabaseKind,
    doc_id: &str,
) -> TestResult<Vec<u8>> {
    let query = match kind {
        super::database::DatabaseKind::Postgres => {
            "SELECT update_data FROM sync_updates WHERE doc_id = $1 ORDER BY update_id"
        }
        super::database::DatabaseKind::Sqlite => {
            "SELECT update_data FROM sync_updates WHERE doc_id = ?1 ORDER BY update_id"
        }
    };
    let row = sqlx::query(query).bind(doc_id).fetch_one(pool).await?;
    Ok(row.try_get(0)?)
}

async fn migrates_legacy_memos_once(pool: AnyPool) -> TestResult {
    let kind = super::database::DatabaseKind::from_pool(&pool)?;
    let doc_id = "memo-migration-document";
    let legacy_doc = Doc::new();
    let memos = legacy_doc.get_or_insert_map("memos");
    let legacy_memo = memos.insert(
        &mut legacy_doc.transact_mut(),
        "legacy-memo",
        MapPrelim::default(),
    );
    legacy_memo.insert(
        &mut legacy_doc.transact_mut(),
        "text",
        indoc! {"
            題名 😀

            本文 🎐
            続き"},
    );
    legacy_memo.insert(&mut legacy_doc.transact_mut(), "order", 4.5);
    legacy_memo.insert(&mut legacy_doc.transact_mut(), "dismissed", true);
    legacy_memo.insert(
        &mut legacy_doc.transact_mut(),
        "adoptedTo",
        "outline-anchor",
    );
    legacy_memo.insert(&mut legacy_doc.transact_mut(), "adoptedAt", 123_i64);

    let existing_memo = memos.insert(
        &mut legacy_doc.transact_mut(),
        "existing-memo",
        MapPrelim::default(),
    );
    existing_memo.insert(&mut legacy_doc.transact_mut(), "text", "保護する旧 text 🗒️");
    existing_memo.insert(&mut legacy_doc.transact_mut(), "title", "既存タイトル 😀");
    existing_memo.insert(
        &mut legacy_doc.transact_mut(),
        "content",
        TextPrelim::new("既存本文 🪷"),
    );
    existing_memo.insert(&mut legacy_doc.transact_mut(), "order", 8.0);
    existing_memo.insert(&mut legacy_doc.transact_mut(), "dismissed", false);

    let update = legacy_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    super::database::append_update(&pool, kind, doc_id, &update).await?;

    let first_doc = super::database::load_and_compact(&pool, kind, doc_id).await?;
    let first_update = first_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    let first_load = memo_snapshots_from_update(&first_update)?;
    drop(first_doc);
    let first_saved_update = stored_update(&pool, kind, doc_id).await?;
    let persisted_after_first_load = memo_snapshots_from_update(&first_saved_update)?;
    let first_count = count_updates(&pool, doc_id).await?;

    let second_doc = super::database::load_and_compact(&pool, kind, doc_id).await?;
    let second_update = second_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    let second_load = memo_snapshots_from_update(&second_update)?;
    drop(second_doc);
    let second_saved_update = stored_update(&pool, kind, doc_id).await?;
    let second_count = count_updates(&pool, doc_id).await?;

    let expected = vec![
        MemoSnapshot {
            id: "existing-memo".to_owned(),
            title: Some("既存タイトル 😀".to_owned()),
            content: Some("既存本文 🪷".to_owned()),
            legacy_text: Some("保護する旧 text 🗒️".to_owned()),
            order: Some(8.0),
            dismissed: Some(false),
            adopted_to: None,
            adopted_at: None,
        },
        MemoSnapshot {
            id: "legacy-memo".to_owned(),
            title: Some("題名 😀".to_owned()),
            content: Some(
                indoc! {"
                    本文 🎐
                    続き"}
                .to_owned(),
            ),
            legacy_text: Some(
                indoc! {"
                    題名 😀

                    本文 🎐
                    続き"}
                .to_owned(),
            ),
            order: Some(4.5),
            dismissed: Some(true),
            adopted_to: Some("outline-anchor".to_owned()),
            adopted_at: Some(123.0),
        },
    ];
    assert_eq!(
        MemoMigrationResult {
            first_load,
            second_load,
            persisted_after_first_load,
            saved_update_unchanged: first_saved_update == second_saved_update,
            update_counts: (first_count, second_count),
        },
        MemoMigrationResult {
            first_load: expected.clone(),
            second_load: expected.clone(),
            persisted_after_first_load: expected,
            saved_update_unchanged: true,
            update_counts: (1, 1),
        },
    );
    Ok(())
}

async fn migrates_premise_on_load(pool: AnyPool) -> TestResult {
    let kind = super::database::DatabaseKind::from_pool(&pool)?;
    let doc_id = "premise-migration-document";
    let source_doc = Doc::new();
    let premise = source_doc.get_or_insert_map("premise");
    let claim = indoc! {"
        主張
        続き 📝"};
    premise.insert(&mut source_doc.transact_mut(), "audience", "読む人 😀");
    premise.insert(&mut source_doc.transact_mut(), "purpose", " \t ");
    premise.insert(&mut source_doc.transact_mut(), "claim", claim);
    let existing_memo = source_doc.get_or_insert_map("memos").insert(
        &mut source_doc.transact_mut(),
        "existing-memo",
        MapPrelim::default(),
    );
    existing_memo.insert(&mut source_doc.transact_mut(), "title", "既存メモ");
    existing_memo.insert(
        &mut source_doc.transact_mut(),
        "content",
        TextPrelim::new("既存本文 🪷"),
    );
    existing_memo.insert(&mut source_doc.transact_mut(), "order", 8.0);
    existing_memo.insert(&mut source_doc.transact_mut(), "dismissed", false);

    let initial_state_vector = source_doc.transact().state_vector();
    let initial_update = source_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    super::database::append_update(&pool, kind, doc_id, &initial_update).await?;

    let first_doc = super::database::load_and_compact(&pool, kind, doc_id).await?;
    let first_snapshot = memo_snapshots_from_update(
        &first_doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default()),
    )?;
    let first_premise = premise_values_from_update(
        &first_doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default()),
    )?;
    let first_update_count = count_updates(&pool, doc_id).await?;
    drop(first_doc);

    let second_doc = super::database::load_and_compact(&pool, kind, doc_id).await?;
    let second_snapshot = memo_snapshots_from_update(
        &second_doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default()),
    )?;
    let second_update_count = count_updates(&pool, doc_id).await?;
    drop(second_doc);

    let premise = source_doc.get_or_insert_map("premise");
    premise.insert(&mut source_doc.transact_mut(), "purpose", "目的 🪷");
    let changed_update = source_doc.transact().encode_diff_v1(&initial_state_vector);
    super::database::append_update(&pool, kind, doc_id, &changed_update).await?;

    let third_doc = super::database::load_and_compact(&pool, kind, doc_id).await?;
    let third_update = third_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    let third_snapshot = memo_snapshots_from_update(&third_update)?;
    let third_premise = premise_values_from_update(&third_update)?;
    let third_update_count = count_updates(&pool, doc_id).await?;
    drop(third_doc);

    let existing_memo = MemoSnapshot {
        id: "existing-memo".to_owned(),
        title: Some("既存メモ".to_owned()),
        content: Some("既存本文 🪷".to_owned()),
        legacy_text: None,
        order: Some(8.0),
        dismissed: Some(false),
        adopted_to: None,
        adopted_at: None,
    };
    let original_premise_memo = MemoSnapshot {
        id: "premise-1c58cd896daf35ba7c7e5992ffb34ec54bc75bcd65b878849757f06666de6633".to_owned(),
        title: Some("前提".to_owned()),
        content: Some(
            indoc! {"
                想定読者: 読む人 😀

                主張: 主張
                続き 📝"}
            .to_owned(),
        ),
        legacy_text: None,
        order: Some(9.0),
        dismissed: None,
        adopted_to: None,
        adopted_at: None,
    };
    let updated_premise_memo = MemoSnapshot {
        id: "premise-255bf9f23ff15a20b5c790202a9fa54d44426d5047961486181311c951537af8".to_owned(),
        title: Some("前提".to_owned()),
        content: Some(
            indoc! {"
                想定読者: 読む人 😀

                目的: 目的 🪷

                主張: 主張
                続き 📝"}
            .to_owned(),
        ),
        legacy_text: None,
        order: Some(10.0),
        dismissed: None,
        adopted_to: None,
        adopted_at: None,
    };
    let initial_snapshots = vec![existing_memo.clone(), original_premise_memo.clone()];
    let updated_snapshots = vec![existing_memo, original_premise_memo, updated_premise_memo];
    assert_eq!(
        (
            first_snapshot,
            first_premise,
            first_update_count,
            second_snapshot,
            second_update_count,
            third_snapshot,
            third_premise,
            third_update_count,
        ),
        (
            initial_snapshots.clone(),
            [
                Some("読む人 😀".to_owned()),
                Some(" \t ".to_owned()),
                Some(claim.to_owned()),
            ],
            1,
            initial_snapshots,
            1,
            updated_snapshots,
            [
                Some("読む人 😀".to_owned()),
                Some("目的 🪷".to_owned()),
                Some(claim.to_owned()),
            ],
            1,
        ),
    );
    Ok(())
}

async fn keeps_existing_premise_memo_unchanged(pool: AnyPool) -> TestResult {
    let kind = super::database::DatabaseKind::from_pool(&pool)?;
    let doc_id = "existing-premise-memo-document";
    let values = ["読む人".to_owned(), "目的".to_owned(), "主張".to_owned()];
    let source_doc = Doc::new();
    let premise = source_doc.get_or_insert_map("premise");
    for (key, value) in ["audience", "purpose", "claim"].into_iter().zip(&values) {
        premise.insert(&mut source_doc.transact_mut(), key, value.as_str());
    }
    let memo = source_doc.get_or_insert_map("memos").insert(
        &mut source_doc.transact_mut(),
        "premise-6bb700ac33a7805bef859909aed84578ab80ba60d46eca2a0773ddae7b0ccf39",
        MapPrelim::default(),
    );
    memo.insert(&mut source_doc.transact_mut(), "title", "手動編集済み");
    memo.insert(
        &mut source_doc.transact_mut(),
        "content",
        TextPrelim::new("残す本文"),
    );
    memo.insert(&mut source_doc.transact_mut(), "order", 17.0);
    memo.insert(&mut source_doc.transact_mut(), "dismissed", true);
    let update = source_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    super::database::append_update(&pool, kind, doc_id, &update).await?;

    let first_doc = super::database::load_and_compact(&pool, kind, doc_id).await?;
    let first_snapshot = memo_snapshots_from_update(
        &first_doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default()),
    )?;
    drop(first_doc);
    let second_doc = super::database::load_and_compact(&pool, kind, doc_id).await?;
    let second_snapshot = memo_snapshots_from_update(
        &second_doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default()),
    )?;
    drop(second_doc);

    let expected = vec![MemoSnapshot {
        id: "premise-6bb700ac33a7805bef859909aed84578ab80ba60d46eca2a0773ddae7b0ccf39".to_owned(),
        title: Some("手動編集済み".to_owned()),
        content: Some("残す本文".to_owned()),
        legacy_text: None,
        order: Some(17.0),
        dismissed: Some(true),
        adopted_to: None,
        adopted_at: None,
    }];
    assert_eq!(
        (first_snapshot, second_snapshot),
        (expected.clone(), expected)
    );
    Ok(())
}

async fn reuses_premise_memo_when_blank_values_change(pool: AnyPool) -> TestResult {
    let kind = super::database::DatabaseKind::from_pool(&pool)?;
    let doc_id = "blank-premise-value-changes-document";
    let source_doc = Doc::new();
    let premise = source_doc.get_or_insert_map("premise");
    premise.insert(&mut source_doc.transact_mut(), "audience", "仮の読者");
    premise.insert(&mut source_doc.transact_mut(), "purpose", " \t ");
    premise.insert(&mut source_doc.transact_mut(), "claim", "　");
    let initial_state_vector = source_doc.transact().state_vector();
    let initial_update = source_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    super::database::append_update(&pool, kind, doc_id, &initial_update).await?;

    let first_doc = super::database::load_and_compact(&pool, kind, doc_id).await?;
    let first_update = first_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    let first_snapshot = memo_snapshots_from_update(&first_update)?;
    let first_values = premise_values_from_update(&first_update)?;
    drop(first_doc);

    premise.insert(&mut source_doc.transact_mut(), "purpose", "　");
    let whitespace_update = source_doc.transact().encode_diff_v1(&initial_state_vector);
    super::database::append_update(&pool, kind, doc_id, &whitespace_update).await?;

    let second_doc = super::database::load_and_compact(&pool, kind, doc_id).await?;
    let second_update = second_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    let second_snapshot = memo_snapshots_from_update(&second_update)?;
    let second_values = premise_values_from_update(&second_update)?;
    drop(second_doc);

    let whitespace_state_vector = source_doc.transact().state_vector();
    premise.insert(&mut source_doc.transact_mut(), "purpose", "");
    premise.insert(&mut source_doc.transact_mut(), "claim", "");
    let empty_update = source_doc
        .transact()
        .encode_diff_v1(&whitespace_state_vector);
    super::database::append_update(&pool, kind, doc_id, &empty_update).await?;

    let third_doc = super::database::load_and_compact(&pool, kind, doc_id).await?;
    let third_update = third_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    let third_snapshot = memo_snapshots_from_update(&third_update)?;
    let third_values = premise_values_from_update(&third_update)?;
    drop(third_doc);

    let expected = vec![MemoSnapshot {
        id: "premise-75da75a0076a5776a32fc01fcd7412069ccd0dfcadc74f612d05e2d9f489bf0f".to_owned(),
        title: Some("前提".to_owned()),
        content: Some("想定読者: 仮の読者".to_owned()),
        legacy_text: None,
        order: Some(0.0),
        dismissed: None,
        adopted_to: None,
        adopted_at: None,
    }];
    assert_eq!(
        (
            first_snapshot,
            first_values,
            second_snapshot,
            second_values,
            third_snapshot,
            third_values,
        ),
        (
            expected.clone(),
            [
                Some("仮の読者".to_owned()),
                Some(" \t ".to_owned()),
                Some("　".to_owned()),
            ],
            expected.clone(),
            [
                Some("仮の読者".to_owned()),
                Some("　".to_owned()),
                Some("　".to_owned()),
            ],
            expected,
            [
                Some("仮の読者".to_owned()),
                Some(String::new()),
                Some(String::new()),
            ],
        ),
    );
    Ok(())
}

async fn distinguishes_premise_value_boundaries(pool: AnyPool) -> TestResult {
    let kind = super::database::DatabaseKind::from_pool(&pool)?;
    let doc_id = "premise-boundary-document";
    let source_doc = Doc::new();
    let premise = source_doc.get_or_insert_map("premise");
    premise.insert(&mut source_doc.transact_mut(), "audience", "ab");
    premise.insert(&mut source_doc.transact_mut(), "purpose", "c");
    let initial_state_vector = source_doc.transact().state_vector();
    let initial_update = source_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    super::database::append_update(&pool, kind, doc_id, &initial_update).await?;

    let first_doc = super::database::load_and_compact(&pool, kind, doc_id).await?;
    let first_update = first_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    let first_values = premise_values_from_update(&first_update)?;
    drop(first_doc);
    premise.insert(&mut source_doc.transact_mut(), "audience", "a");
    premise.insert(&mut source_doc.transact_mut(), "purpose", "bc");
    let changed_update = source_doc.transact().encode_diff_v1(&initial_state_vector);
    super::database::append_update(&pool, kind, doc_id, &changed_update).await?;
    let second_doc = super::database::load_and_compact(&pool, kind, doc_id).await?;
    let snapshots = memo_snapshots_from_update(
        &second_doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default()),
    )?;
    let second_values = premise_values_from_update(
        &second_doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default()),
    )?;
    drop(second_doc);

    let mut expected = vec![
        MemoSnapshot {
            id: "premise-03bbec117707a23f74de53c77d0ac02d9db8dcb0cb4947584373fdcac2a5dfae"
                .to_owned(),
            title: Some("前提".to_owned()),
            content: Some(
                indoc! {"
                    想定読者: ab

                    目的: c"}
                .to_owned(),
            ),
            legacy_text: None,
            order: Some(0.0),
            dismissed: None,
            adopted_to: None,
            adopted_at: None,
        },
        MemoSnapshot {
            id: "premise-4bba87d4404fb83649a19d4ee7df22a3405c514ad8d0638797e4988e0b7cd541"
                .to_owned(),
            title: Some("前提".to_owned()),
            content: Some(
                indoc! {"
                    想定読者: a

                    目的: bc"}
                .to_owned(),
            ),
            legacy_text: None,
            order: Some(1.0),
            dismissed: None,
            adopted_to: None,
            adopted_at: None,
        },
    ];
    expected.sort_by(|left, right| left.id.cmp(&right.id));
    assert_eq!(
        (snapshots, first_values, second_values),
        (
            expected,
            [Some("ab".to_owned()), Some("c".to_owned()), None],
            [Some("a".to_owned()), Some("bc".to_owned()), None],
        ),
    );
    Ok(())
}

async fn skips_blank_premise(pool: AnyPool) -> TestResult {
    let kind = super::database::DatabaseKind::from_pool(&pool)?;
    let doc_id = "blank-premise-document";
    let source_doc = Doc::new();
    let premise = source_doc.get_or_insert_map("premise");
    let whitespace = format!(" \t{} ", char::from(10));
    premise.insert(&mut source_doc.transact_mut(), "audience", "");
    premise.insert(
        &mut source_doc.transact_mut(),
        "purpose",
        whitespace.as_str(),
    );
    premise.insert(&mut source_doc.transact_mut(), "claim", "　");
    let update = source_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    super::database::append_update(&pool, kind, doc_id, &update).await?;

    let doc = super::database::load_and_compact(&pool, kind, doc_id).await?;
    let loaded_update = doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    let snapshots = memo_snapshots_from_update(&loaded_update)?;
    let values = premise_values_from_update(&loaded_update)?;
    drop(doc);

    assert_eq!(
        (snapshots, values),
        (
            Vec::<MemoSnapshot>::new(),
            [Some(String::new()), Some(whitespace), Some("　".to_owned())],
        ),
    );
    Ok(())
}

async fn waits_to_migrate_live_premise_until_next_load(pool: AnyPool) -> TestResult {
    let service = SyncService::new(pool.clone())?;
    let doc_id = "live-premise-document";
    let document = service.open_document(doc_id).await?;
    let source_doc = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    let premise = source_doc.get_or_insert_map("premise");
    premise.insert(&mut source_doc.transact_mut(), "audience", "読者 🐈");
    premise.insert(&mut source_doc.transact_mut(), "purpose", "目的");
    let update = source_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    document.apply_update(&update).await?;
    let live_update = document.encode_state().await;
    let live_snapshot = memo_snapshots_from_update(&live_update)?;
    let first_update_count = count_updates(&pool, doc_id).await?;
    drop(document);

    let reloaded = service.open_document(doc_id).await?;
    let reloaded_update = reloaded.encode_state().await;
    let reloaded_snapshot = memo_snapshots_from_update(&reloaded_update)?;
    let second_update_count = count_updates(&pool, doc_id).await?;
    drop(reloaded);

    assert_eq!(
        (
            live_snapshot,
            first_update_count,
            reloaded_snapshot,
            second_update_count,
        ),
        (
            Vec::<MemoSnapshot>::new(),
            1,
            vec![MemoSnapshot {
                id: "premise-9c3df4de1d20cace557cf7611772adc018e5dc977d4f1902ee76e8addd793830"
                    .to_owned(),
                title: Some("前提".to_owned()),
                content: Some(
                    indoc! {"
                        想定読者: 読者 🐈

                        目的: 目的"}
                    .to_owned(),
                ),
                legacy_text: None,
                order: Some(0.0),
                dismissed: None,
                adopted_to: None,
                adopted_at: None,
            }],
            1,
        ),
    );
    Ok(())
}

fn premise_values_from_update(update: &[u8]) -> TestResult<[Option<String>; 3]> {
    let doc = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    doc.transact_mut()
        .apply_update(Update::decode_v1(update)?)?;
    let transaction = doc.transact();
    let Some(premise) = transaction.get_map("premise") else {
        return Ok([None, None, None]);
    };
    Ok(
        ["audience", "purpose", "claim"].map(|key| match premise.get(&transaction, key) {
            Some(Out::Any(Any::String(value))) => Some(value.to_string()),
            _ => None,
        }),
    )
}

async fn migrates_legacy_memos_after_open_document(pool: AnyPool) -> TestResult {
    let server = start_server(pool.clone()).await?;
    let doc_id = "late-memo-migration-document";
    let document = server.sync.open_document(doc_id).await?;
    let mut published = document.subscribe_updates();
    let client_doc = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    let memos = client_doc.get_or_insert_map("memos");
    let memo = memos.insert(
        &mut client_doc.transact_mut(),
        "late-memo",
        MapPrelim::default(),
    );
    memo.insert(
        &mut client_doc.transact_mut(),
        "text",
        indoc! {"
            Late title 😀

            Body 🛰️
            Next line"},
    );
    memo.insert(&mut client_doc.transact_mut(), "order", 2.0);
    memo.insert(&mut client_doc.transact_mut(), "dismissed", false);
    let update = client_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());

    document.apply_update(&update).await?;
    let published_updates = vec![published.recv().await?, published.recv().await?];
    let relayed_doc = client_doc;
    for update in &published_updates {
        relayed_doc
            .transact_mut()
            .apply_update(Update::decode_v1(update)?)?;
    }
    let relayed_state = relayed_doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    let client_snapshot = memo_snapshots_from_update(&relayed_state)?;
    let first_count = count_updates(&pool, doc_id).await?;
    drop(document);

    let reloaded_document = server.sync.open_document(doc_id).await?;
    let persisted_snapshot = memo_snapshots_from_update(&reloaded_document.encode_state().await)?;
    let second_count = count_updates(&pool, doc_id).await?;
    drop(reloaded_document);
    server.server.task.abort();

    assert_eq!(
        LiveMemoMigrationResult {
            published_update_count: published_updates.len(),
            client_snapshot,
            persisted_snapshot,
            update_counts: (first_count, second_count),
        },
        LiveMemoMigrationResult {
            published_update_count: 2,
            client_snapshot: vec![MemoSnapshot {
                id: "late-memo".to_owned(),
                title: Some("Late title 😀".to_owned()),
                content: Some(
                    indoc! {"
                        Body 🛰️
                        Next line"}
                    .to_owned(),
                ),
                legacy_text: Some(
                    indoc! {"
                        Late title 😀

                        Body 🛰️
                        Next line"}
                    .to_owned(),
                ),
                order: Some(2.0),
                dismissed: Some(false),
                adopted_to: None,
                adopted_at: None,
            }],
            persisted_snapshot: vec![MemoSnapshot {
                id: "late-memo".to_owned(),
                title: Some("Late title 😀".to_owned()),
                content: Some(
                    indoc! {"
                        Body 🛰️
                        Next line"}
                    .to_owned(),
                ),
                legacy_text: Some(
                    indoc! {"
                        Late title 😀

                        Body 🛰️
                        Next line"}
                    .to_owned(),
                ),
                order: Some(2.0),
                dismissed: Some(false),
                adopted_to: None,
                adopted_at: None,
            }],
            update_counts: (2, 1),
        },
    );
    Ok(())
}

fn document_contents(doc: &Doc) -> DocumentContents {
    let body = doc.get_or_insert_text("body").get_string(&doc.transact());
    let items = doc.get_or_insert_array("items").to_json(&doc.transact());
    (body, items)
}

fn decode_contents(update: &[u8]) -> TestResult<DocumentContents> {
    let doc = Doc::new();
    doc.transact_mut()
        .apply_update(Update::decode_v1(update)?)?;
    Ok(document_contents(&doc))
}

async fn reopen_contents(pool: &AnyPool, doc_id: &str) -> TestResult<(DocumentContents, i64)> {
    let service = SyncService::new(pool.clone())?;
    let document = service.open_document(doc_id).await?;
    let contents = decode_contents(&document.encode_state().await)?;
    let updates = count_updates(pool, doc_id).await?;
    Ok((contents, updates))
}

async fn retains_partially_applied_updates(pool: AnyPool) -> TestResult {
    let server = start_server(pool.clone()).await?;
    let document = server.sync.open_document("partial-update-document").await?;
    let (baseline_update, invalid_update) = updates_with_invalid_parent();
    let body_doc = Doc::with_client_id(100);
    let first_update = create_text_update(&body_doc, 0, "first");
    let dependent_update = create_text_update(&body_doc, 5, " second");
    let merged_update = Update::merge_updates(vec![
        Update::decode_v1(&first_update)?,
        Update::decode_v1(&invalid_update)?,
    ])
    .encode_v1();
    document.apply_update(&baseline_update).await?;
    let (mut client, mut client_doc) = open_client(&server, "partial-update-document").await?;
    let result = document.apply_update(&merged_update).await;
    let outcome = match result {
        Err(crate::sync::SyncError::Update(yrs::error::UpdateError::InvalidParent(..))) => {
            "invalid-parent"
        }
        Err(error) => return Err(error.into()),
        Ok(()) => return Err("invalid update was applied".into()),
    };
    let partial_contents = decode_contents(&document.encode_state().await)?;
    apply_frame(&mut client_doc, &receive_binary(&mut client).await?)?;
    let partial_relay_contents = document_contents(&client_doc);
    document.apply_update(&dependent_update).await?;
    apply_frame(&mut client_doc, &receive_binary(&mut client).await?)?;
    let dependent_relay_contents = document_contents(&client_doc);
    let stored_updates = count_updates(&pool, "partial-update-document").await?;

    client.close(None).await?;
    let (restored_contents, compacted_updates) =
        reopen_contents(&pool, "partial-update-document").await?;
    let (compacted_contents, final_updates) =
        reopen_contents(&pool, "partial-update-document").await?;
    server.server.task.abort();

    assert_eq!(
        (
            outcome,
            partial_contents,
            partial_relay_contents,
            dependent_relay_contents,
            stored_updates,
            restored_contents,
            compacted_updates,
            compacted_contents,
            final_updates,
        ),
        (
            "invalid-parent",
            (
                "first".to_owned(),
                yrs::Any::Array(vec![yrs::Any::from("scalar")].into()),
            ),
            (
                "first".to_owned(),
                yrs::Any::Array(vec![yrs::Any::from("scalar")].into()),
            ),
            (
                "first second".to_owned(),
                yrs::Any::Array(vec![yrs::Any::from("scalar")].into()),
            ),
            3,
            (
                "first second".to_owned(),
                yrs::Any::Array(vec![yrs::Any::from("scalar")].into()),
            ),
            1,
            (
                "first second".to_owned(),
                yrs::Any::Array(vec![yrs::Any::from("scalar")].into()),
            ),
            1,
        ),
    );
    Ok(())
}

async fn does_not_store_empty_updates(pool: AnyPool) -> TestResult {
    let server = start_server(pool.clone()).await?;
    let (mut client, doc) = open_client(&server, "empty-update-document").await?;
    send_empty_update(&mut client, &doc).await?;
    let updates = count_updates(&pool, "empty-update-document").await?;
    client.close(None).await?;
    server.server.task.abort();

    assert_eq!(updates, 0);
    Ok(())
}

/// Sends an edit and then a step 1 without waiting in between, and tells whether
/// the step 1 was replied to before the connection closed.
async fn send_edit_then_step_1(client: &mut Client, doc: &Doc) -> TestResult<bool> {
    let update = create_text_update(doc, 0, "draft");
    for message in [
        SyncMessage::Update(update),
        SyncMessage::SyncStep1(doc.transact().state_vector()),
    ] {
        let frame = protocol::encode_message(&YMessage::Sync(message));
        client.send(ClientMessage::Binary(frame.into())).await?;
    }
    loop {
        match timeout(Duration::from_secs(5), client.next()).await? {
            Some(Ok(ClientMessage::Binary(data))) => {
                if protocol::decode_messages(&data)?
                    .iter()
                    .any(|message| matches!(message, YMessage::Sync(SyncMessage::SyncStep2(_))))
                {
                    return Ok(true);
                }
            }
            Some(Ok(_)) => {}
            Some(Err(_)) | None => return Ok(false),
        }
    }
}

// Clients treat the reply to a step 1 as proof that their earlier edits are stored.
async fn stores_edits_before_replying_to_a_later_step_1(pool: AnyPool) -> TestResult {
    let server = start_server(pool.clone()).await?;
    let (mut client, doc) = open_client(&server, "ordered-document").await?;
    let replied = send_edit_then_step_1(&mut client, &doc).await?;
    let updates = count_updates(&pool, "ordered-document").await?;
    client.close(None).await?;
    server.server.task.abort();

    assert_eq!((replied, updates), (true, 1));
    Ok(())
}

async fn closes_without_replying_when_an_edit_cannot_be_stored(pool: AnyPool) -> TestResult {
    let server = start_server(pool.clone()).await?;
    let (mut client, doc) = open_client(&server, "unstorable-document").await?;
    pool.close().await;
    let replied = send_edit_then_step_1(&mut client, &doc).await?;
    server.server.task.abort();

    assert!(!replied);
    Ok(())
}

async fn does_not_store_repeated_deletions(pool: AnyPool) -> TestResult {
    let mut server = start_server(pool.clone()).await?;
    let document = server.sync.open_document("deleted-document").await?;
    let doc = Doc::with_client_id(90);
    let text = doc.get_or_insert_text("body");
    text.insert(&mut doc.transact_mut(), 0, "gone");

    let mut update_counts = Vec::new();
    update_counts.push(reconnect_and_count(&server, &pool, "deleted-document", &doc).await?);
    text.remove_range(&mut doc.transact_mut(), 0, 4);
    update_counts.push(reconnect_and_count(&server, &pool, "deleted-document", &doc).await?);
    drop(document);
    server = restart_server(server, pool.clone()).await?;
    update_counts.push(reconnect_and_count(&server, &pool, "deleted-document", &doc).await?);
    server = restart_server(server, pool.clone()).await?;
    update_counts.push(reconnect_and_count(&server, &pool, "deleted-document", &doc).await?);
    let document = server.sync.open_document("deleted-document").await?;
    let server_contents = decode_contents(&document.encode_state().await)?;
    server.server.task.abort();

    assert_eq!(
        (update_counts, server_contents),
        (
            vec![1, 2, 1, 1],
            (
                String::new(),
                yrs::Any::Array(Vec::<yrs::Any>::new().into()),
            ),
        ),
    );
    Ok(())
}

#[tokio::test]
async fn rejects_websocket_when_sync_is_not_configured() -> TestResult {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let host = address.to_string();
    let policy = HostOriginPolicy::new(vec![host], Vec::new());
    let app: Router = router(AppState::default(), policy);
    let task = tokio::spawn(async move {
        if let Err(error) = axum::serve(listener, app).await {
            tracing::error!(%error, "test server failed");
        }
    });
    let response = match connect_async(format!("ws://{address}/api/sync/sample-document")).await {
        Ok(_) => return Err("unexpected WebSocket upgrade".into()),
        Err(tokio_tungstenite::tungstenite::Error::Http(response)) => response,
        Err(error) => return Err(error.into()),
    };
    let actual = (response.status().as_u16(), response.body().clone());
    task.abort();

    assert_eq!(
        actual,
        (
            503,
            Some(br#"{"error":"Synchronization is not configured"}"#.to_vec()),
        ),
    );
    Ok(())
}

#[sqlx::test]
async fn synchronizes_two_websocket_clients_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    connect_and_edit_twice(any_pool(&url).await?).await
}

#[sqlx::test]
async fn synchronizes_two_websocket_clients_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    connect_and_edit_twice(any_pool(&url).await?).await
}

#[sqlx::test]
async fn sends_existing_awareness_to_late_postgres_clients(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    sends_existing_awareness_to_late_joiners(any_pool(&url).await?).await
}

#[sqlx::test]
async fn sends_existing_awareness_to_late_sqlite_clients(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    sends_existing_awareness_to_late_joiners(any_pool(&url).await?).await
}

#[sqlx::test]
async fn broadcasts_and_removes_awareness_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    broadcasts_and_removes_awareness(any_pool(&url).await?).await
}

#[sqlx::test]
async fn broadcasts_and_removes_awareness_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    broadcasts_and_removes_awareness(any_pool(&url).await?).await
}

#[sqlx::test]
async fn does_not_persist_empty_updates_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    does_not_store_empty_updates(any_pool(&url).await?).await
}

#[sqlx::test]
async fn does_not_persist_empty_updates_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    does_not_store_empty_updates(any_pool(&url).await?).await
}

#[sqlx::test]
async fn skips_unapplicable_updates_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    retains_partially_applied_updates(any_pool(&url).await?).await
}

#[sqlx::test]
async fn skips_unapplicable_updates_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    retains_partially_applied_updates(any_pool(&url).await?).await
}

#[sqlx::test]
async fn does_not_persist_repeated_deletions_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    does_not_store_repeated_deletions(any_pool(&url).await?).await
}

#[sqlx::test]
async fn does_not_persist_repeated_deletions_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    does_not_store_repeated_deletions(any_pool(&url).await?).await
}

#[sqlx::test]
async fn restores_and_compacts_after_postgres_restart(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    survives_restart_and_compacts(any_pool(&url).await?).await
}

#[sqlx::test]
async fn restores_and_compacts_after_sqlite_restart(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    survives_restart_and_compacts(any_pool(&url).await?).await
}

#[sqlx::test]
async fn migrates_legacy_memos_once_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    migrates_legacy_memos_once(any_pool(&url).await?).await
}

#[sqlx::test]
async fn migrates_legacy_memos_once_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    migrates_legacy_memos_once(any_pool(&url).await?).await
}

#[sqlx::test]
async fn migrates_premise_on_load_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    migrates_premise_on_load(any_pool(&url).await?).await
}

#[sqlx::test]
async fn migrates_premise_on_load_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    migrates_premise_on_load(any_pool(&url).await?).await
}

#[sqlx::test]
async fn keeps_existing_premise_memo_unchanged_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    keeps_existing_premise_memo_unchanged(any_pool(&url).await?).await
}

#[sqlx::test]
async fn keeps_existing_premise_memo_unchanged_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    keeps_existing_premise_memo_unchanged(any_pool(&url).await?).await
}

#[sqlx::test]
async fn reuses_premise_memo_when_blank_values_change_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    reuses_premise_memo_when_blank_values_change(any_pool(&url).await?).await
}

#[sqlx::test]
async fn reuses_premise_memo_when_blank_values_change_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    reuses_premise_memo_when_blank_values_change(any_pool(&url).await?).await
}

#[sqlx::test]
async fn distinguishes_premise_value_boundaries_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    distinguishes_premise_value_boundaries(any_pool(&url).await?).await
}

#[sqlx::test]
async fn distinguishes_premise_value_boundaries_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    distinguishes_premise_value_boundaries(any_pool(&url).await?).await
}

#[sqlx::test]
async fn skips_blank_premise_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    skips_blank_premise(any_pool(&url).await?).await
}

#[sqlx::test]
async fn skips_blank_premise_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    skips_blank_premise(any_pool(&url).await?).await
}

#[sqlx::test]
async fn waits_to_migrate_live_premise_until_next_load_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    waits_to_migrate_live_premise_until_next_load(any_pool(&url).await?).await
}

#[sqlx::test]
async fn waits_to_migrate_live_premise_until_next_load_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    waits_to_migrate_live_premise_until_next_load(any_pool(&url).await?).await
}

#[sqlx::test]
async fn migrates_legacy_memos_after_open_document_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    migrates_legacy_memos_after_open_document(any_pool(&url).await?).await
}

#[sqlx::test]
async fn migrates_legacy_memos_after_open_document_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    migrates_legacy_memos_after_open_document(any_pool(&url).await?).await
}

#[sqlx::test]
async fn broadcasts_server_side_updates_from_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    forwards_server_side_updates(any_pool(&url).await?).await
}

#[sqlx::test]
async fn broadcasts_server_side_updates_from_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    forwards_server_side_updates(any_pool(&url).await?).await
}

#[sqlx::test]
async fn stores_edits_before_replying_over_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    stores_edits_before_replying_to_a_later_step_1(any_pool(&url).await?).await
}

#[sqlx::test]
async fn stores_edits_before_replying_over_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    stores_edits_before_replying_to_a_later_step_1(any_pool(&url).await?).await
}

#[sqlx::test]
async fn closes_when_an_edit_cannot_be_stored_in_postgres(pool: PgPool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    closes_without_replying_when_an_edit_cannot_be_stored(any_pool(&url).await?).await
}

#[sqlx::test]
async fn closes_when_an_edit_cannot_be_stored_in_sqlite(pool: SqlitePool) -> TestResult {
    let url = pool.connect_options().to_url_lossy().to_string();
    closes_without_replying_when_an_edit_cannot_be_stored(any_pool(&url).await?).await
}
