#![cfg(unix)]

use std::{
    error::Error,
    io::{self, Read},
    process::{Child, Command, Output, Stdio},
    time::{Duration, Instant},
};

use flate2::read::GzDecoder;
use futures_util::{SinkExt, StreamExt};
use rstest::rstest;
use serde_json::Value;
use tokio_tungstenite::{connect_async, tungstenite::Message as ClientMessage};
use wiremock::{Mock, MockServer, Request, ResponseTemplate, matchers::method};
use yrs::{
    Doc, ReadTxn, StateVector, Text, Transact,
    sync::{Message, SyncMessage},
    updates::encoder::{Encode, Encoder, EncoderV1},
};

#[derive(Debug, PartialEq, Eq)]
struct SentryEvent {
    level: String,
    message: String,
}

#[derive(Debug, PartialEq, Eq)]
struct ObservedRun {
    exit_code: Option<i32>,
    response_status: Option<u16>,
    error_log_count: usize,
    stderr_is_empty: bool,
    database_url_was_emitted: bool,
    sentry_events: Vec<SentryEvent>,
}

#[rstest]
#[test_attr(tokio::test)]
#[case::startup(
    &[],
    "malformed-database-url-secret",
    Some("invalid-address"),
    "backend stopped with an error: BACKEND_BIND_ADDR must be a valid socket address",
)]
#[case::malformed_database_url(
    &["--migrate-only"],
    "malformed-database-url-secret",
    None,
    "backend stopped with an error: unsupported DATABASE_URL scheme",
)]
#[case::postgres_url_with_invalid_port(
    &["--migrate-only"],
    "postgres://db-user:fake-password@127.0.0.1:not-a-port/sentry-test",
    None,
    "backend stopped with an error: error with configuration: invalid port number",
)]
async fn sends_command_failure_to_sentry(
    #[case] args: &[&str],
    #[case] database_url: &str,
    #[case] bind_addr: Option<&str>,
    #[case] expected_message: &str,
) -> Result<(), Box<dyn Error + Send + Sync>> {
    let sentry_server = start_sentry_server().await;
    let mut command = backend_command(&sentry_server);
    command.args(args).env("DATABASE_URL", database_url);
    if let Some(bind_addr) = bind_addr {
        command.env("BACKEND_BIND_ADDR", bind_addr);
    }
    let output = command.output()?;

    assert_eq!(
        observe_run(output, None, database_url, &sentry_server).await?,
        expected_failure(Some(1), None, expected_message),
    );

    Ok(())
}

#[tokio::test]
async fn sends_migration_connection_failure_to_sentry_without_database_url()
-> Result<(), Box<dyn Error + Send + Sync>> {
    let sentry_server = start_sentry_server().await;
    let database_directory = tempfile::tempdir()?;
    let database_url = format!("sqlite://{}", database_directory.path().display());
    let output = backend_command(&sentry_server)
        .arg("--migrate-only")
        .env("DATABASE_URL", &database_url)
        .output()?;

    assert_eq!(
        observe_run(output, None, &database_url, &sentry_server).await?,
        expected_failure(
            Some(1),
            None,
            "backend stopped with an error: error returned from database: (code: 14) unable to open database file",
        ),
    );

    Ok(())
}

#[tokio::test]
async fn sends_processing_error_to_sentry() -> Result<(), Box<dyn Error + Send + Sync>> {
    let sentry_server = start_sentry_server().await;
    let database_directory = tempfile::tempdir()?;
    let database_url = format!(
        "sqlite://{}",
        database_directory
            .path()
            .join("database-url-secret.sqlite")
            .display()
    );
    let port = std::net::TcpListener::bind("127.0.0.1:0")?
        .local_addr()?
        .port();
    let address = format!("127.0.0.1:{port}");
    let backend = RunningBackend::start(
        backend_command(&sentry_server)
            .env("DATABASE_URL", &database_url)
            .env("BACKEND_BIND_ADDR", &address)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped()),
    )?;

    let base_url = format!("http://{address}");
    wait_for_health(&format!("{base_url}/api/health")).await?;

    let pool = backend::db::initialize(Some(&database_url)).await?;
    let (mut socket, response) =
        connect_async(format!("ws://{address}/api/sync/sentry-test-document")).await?;
    for _ in 0..2 {
        let _startup_frame = tokio::time::timeout(Duration::from_secs(5), socket.next())
            .await?
            .ok_or_else(|| {
                io::Error::other("sync server closed before startup frames arrived")
            })??;
    }
    sqlx::query("DROP TABLE sync_updates")
        .execute(&pool)
        .await?;
    pool.close().await;

    let document = Doc::new();
    document
        .get_or_insert_text("body")
        .insert(&mut document.transact_mut(), 0, "sample body");
    let update = document
        .transact()
        .encode_state_as_update_v1(&StateVector::default());
    let mut encoder = EncoderV1::new();
    Message::Sync(SyncMessage::Update(update)).encode(&mut encoder);
    socket
        .send(ClientMessage::Binary(encoder.to_vec().into()))
        .await?;
    let _connection_close = tokio::time::timeout(Duration::from_secs(5), socket.next()).await?;
    let response_status = response.status().as_u16();
    let output = backend.stop()?;

    assert_eq!(
        observe_run(output, Some(response_status), &database_url, &sentry_server,).await?,
        expected_failure(
            Some(0),
            Some(101),
            "failed to persist synchronization update: error returned from database: (code: 1) no such table: sync_updates",
        ),
    );

    Ok(())
}

async fn start_sentry_server() -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .respond_with(ResponseTemplate::new(200))
        .mount(&server)
        .await;
    server
}

fn backend_command(sentry_server: &MockServer) -> Command {
    let sentry_dsn = format!(
        "{}/42",
        sentry_server.uri().replacen("://", "://public@", 1)
    );
    let mut command = Command::new(env!("CARGO_BIN_EXE_backend"));
    command
        .env_clear()
        .env("NO_COLOR", "1")
        .env("SENTRY_DSN", sentry_dsn)
        .env("SENTRY_ENVIRONMENT", "test")
        .env("RUST_LOG", "info");
    command
}

async fn wait_for_health(url: &str) -> Result<(), Box<dyn Error + Send + Sync>> {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        if let Ok(response) = reqwest::get(url).await
            && response.status().is_success()
        {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(
                io::Error::new(io::ErrorKind::TimedOut, "backend did not become ready").into(),
            );
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

async fn observe_run(
    output: Output,
    response_status: Option<u16>,
    database_url: &str,
    sentry_server: &MockServer,
) -> Result<ObservedRun, Box<dyn Error + Send + Sync>> {
    let stdout = std::str::from_utf8(&output.stdout)?;
    let stderr = std::str::from_utf8(&output.stderr)?;
    let requests = sentry_server
        .received_requests()
        .await
        .ok_or_else(|| io::Error::other("Sentry request recording is disabled"))?;
    let mut database_url_was_emitted =
        stdout.contains(database_url) || stderr.contains(database_url);
    let mut sentry_events = Vec::new();

    for request in &requests {
        let body = decode_request_body(request)?;
        let body = std::str::from_utf8(&body)?;
        database_url_was_emitted |= body.contains(database_url);
        sentry_events.extend(parse_events(body)?);
    }

    Ok(ObservedRun {
        exit_code: output.status.code(),
        response_status,
        error_log_count: stdout
            .lines()
            .filter(|line| line.contains(" ERROR "))
            .count(),
        stderr_is_empty: stderr.is_empty(),
        database_url_was_emitted,
        sentry_events,
    })
}

fn decode_request_body(request: &Request) -> Result<Vec<u8>, Box<dyn Error + Send + Sync>> {
    let compressed = request
        .headers
        .get("content-encoding")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value == "gzip");
    if !compressed {
        return Ok(request.body.clone());
    }

    let mut decoder = GzDecoder::new(request.body.as_slice());
    let mut body = Vec::new();
    decoder.read_to_end(&mut body)?;
    Ok(body)
}

fn parse_events(body: &str) -> Result<Vec<SentryEvent>, Box<dyn Error + Send + Sync>> {
    let mut lines = body.lines();
    lines
        .next()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing envelope header"))?;
    let mut events = Vec::new();
    while let Some(item_header) = lines.next() {
        let payload = lines.next().ok_or_else(|| {
            io::Error::new(io::ErrorKind::InvalidData, "missing envelope item payload")
        })?;
        let item_header: Value = serde_json::from_str(item_header)?;
        if item_header.get("type").and_then(Value::as_str) != Some("event") {
            continue;
        }
        let event: Value = serde_json::from_str(payload)?;
        let level = event
            .get("level")
            .and_then(Value::as_str)
            .unwrap_or("error");
        let message = event
            .get("message")
            .and_then(Value::as_str)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing Sentry message"))?;
        events.push(SentryEvent {
            level: level.to_owned(),
            message: message.to_owned(),
        });
    }
    Ok(events)
}

fn expected_failure(
    exit_code: Option<i32>,
    response_status: Option<u16>,
    message: &str,
) -> ObservedRun {
    ObservedRun {
        exit_code,
        response_status,
        error_log_count: 1,
        stderr_is_empty: true,
        database_url_was_emitted: false,
        sentry_events: vec![SentryEvent {
            level: "error".to_owned(),
            message: message.to_owned(),
        }],
    }
}

struct RunningBackend {
    child: Option<Child>,
}

impl RunningBackend {
    fn start(command: &mut Command) -> io::Result<Self> {
        Ok(Self {
            child: Some(command.spawn()?),
        })
    }

    fn stop(mut self) -> Result<Output, Box<dyn Error + Send + Sync>> {
        let process_id = self
            .child
            .as_ref()
            .map(Child::id)
            .ok_or_else(|| io::Error::other("backend process was already stopped"))?;
        let signal_status = Command::new("kill")
            .arg("-TERM")
            .arg(process_id.to_string())
            .status()?;
        if !signal_status.success() {
            return Err(io::Error::other("failed to stop backend process").into());
        }
        let child = self
            .child
            .take()
            .ok_or_else(|| io::Error::other("backend process was already stopped"))?;
        Ok(child.wait_with_output()?)
    }
}

impl Drop for RunningBackend {
    fn drop(&mut self) {
        if let Some(child) = &mut self.child {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
