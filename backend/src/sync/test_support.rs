use std::{error::Error, time::Duration};

use axum::Router;
use futures_util::{SinkExt, StreamExt};
use sqlx::{AnyPool, ConnectOptions};
use tokio::{net::TcpListener, task::JoinHandle, time::timeout};
use tokio_tungstenite::{WebSocketStream, connect_async, tungstenite::Message as ClientMessage};
use yrs::{
    Doc, OffsetKind, Options, ReadTxn, Transact, Update,
    sync::{Message, SyncMessage},
    updates::decoder::Decode,
};

use super::protocol;

type TestResult<T = ()> = Result<T, Box<dyn Error + Send + Sync>>;

pub(crate) type Client = WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

pub(crate) struct TestServer {
    pub(crate) url: String,
    pub(crate) task: JoinHandle<()>,
}

impl Drop for TestServer {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl TestServer {
    pub(crate) async fn stop(&mut self) -> TestResult {
        self.task.abort();
        match (&mut self.task).await {
            Err(error) if error.is_cancelled() => Ok(()),
            Err(error) => Err(error.into()),
            Ok(()) => Ok(()),
        }
    }
}

pub(crate) async fn bind_ephemeral() -> TestResult<(TcpListener, String)> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let host = listener.local_addr()?.to_string();
    Ok((listener, host))
}

pub(crate) async fn serve_router(listener: TcpListener, router: Router) -> TestResult<TestServer> {
    let address = listener.local_addr()?;
    let task = tokio::spawn(async move {
        if let Err(error) = axum::serve(listener, router).await {
            tracing::error!(%error, "test server failed");
        }
    });

    Ok(TestServer {
        url: format!("ws://{address}/api/sync"),
        task,
    })
}

pub(crate) async fn open_client(
    server_url: &str,
    document_id: &str,
    offset_kind: OffsetKind,
) -> TestResult<(Client, Doc)> {
    let (client, doc, _) =
        open_client_with_startup_frames(server_url, document_id, offset_kind).await?;
    Ok((client, doc))
}

pub(crate) async fn connect_with_startup_frames(
    server_url: &str,
    document_id: &str,
) -> TestResult<(Client, Vec<Vec<u8>>)> {
    let (mut client, _) = connect_async(format!("{server_url}/{document_id}")).await?;
    let startup_frames = vec![
        receive_binary(&mut client).await?,
        receive_binary(&mut client).await?,
    ];
    assert_eq!(
        describe_frames(&startup_frames)?,
        vec![vec!["sync-step-1"], vec!["awareness"]]
    );
    Ok((client, startup_frames))
}

pub(crate) async fn open_client_with_startup_frames(
    server_url: &str,
    document_id: &str,
    offset_kind: OffsetKind,
) -> TestResult<(Client, Doc, Vec<Vec<u8>>)> {
    let (mut client, startup_frames) = connect_with_startup_frames(server_url, document_id).await?;
    let mut doc = Doc::with_options(Options {
        offset_kind,
        ..Options::default()
    });
    let state_vector = doc.transact().state_vector();
    let frame = protocol::encode_message(&Message::Sync(SyncMessage::SyncStep1(state_vector)));
    client.send(ClientMessage::Binary(frame.into())).await?;
    apply_frame(&mut doc, &receive_binary(&mut client).await?)?;
    Ok((client, doc, startup_frames))
}

pub(crate) async fn receive_binary(client: &mut Client) -> TestResult<Vec<u8>> {
    loop {
        let message = timeout(Duration::from_secs(5), client.next())
            .await?
            .ok_or("WebSocket closed before a binary frame arrived")??;
        if let ClientMessage::Binary(data) = message {
            return Ok(data.to_vec());
        }
    }
}

pub(crate) fn apply_frame(doc: &mut Doc, frame: &[u8]) -> TestResult {
    for message in protocol::decode_messages(frame)? {
        if let Message::Sync(SyncMessage::SyncStep2(update) | SyncMessage::Update(update)) = message
        {
            doc.transact_mut()
                .apply_update(Update::decode_v1(&update)?)?;
        }
    }
    Ok(())
}

pub(crate) async fn count_updates(pool: &AnyPool, doc_id: &str) -> TestResult<i64> {
    let query = if pool.connect_options().to_url_lossy().scheme() == "sqlite" {
        "SELECT COUNT(*) FROM sync_updates WHERE doc_id = ?1"
    } else {
        "SELECT COUNT(*) FROM sync_updates WHERE doc_id = $1"
    };
    Ok(sqlx::query_scalar::<_, i64>(query)
        .bind(doc_id)
        .fetch_one(pool)
        .await?)
}

fn describe_frames(frames: &[Vec<u8>]) -> TestResult<Vec<Vec<&'static str>>> {
    frames.iter().map(|frame| describe_frame(frame)).collect()
}

fn describe_frame(frame: &[u8]) -> TestResult<Vec<&'static str>> {
    Ok(protocol::decode_messages(frame)?
        .iter()
        .map(message_kind)
        .collect())
}

fn message_kind(message: &Message) -> &'static str {
    match message {
        Message::Sync(SyncMessage::SyncStep1(_)) => "sync-step-1",
        Message::Awareness(_) => "awareness",
        Message::Sync(SyncMessage::SyncStep2(_)) => "sync-step-2",
        Message::Sync(SyncMessage::Update(_)) => "update",
        Message::Auth(_) => "auth",
        Message::AwarenessQuery => "awareness-query",
        Message::Custom(_, _) => "custom",
    }
}
