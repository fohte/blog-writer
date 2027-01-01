use std::error::Error;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::Request,
};
use rstest::rstest;
use serde_json::{Value, json};
use sqlx::{AnyPool, ConnectOptions, Row, postgres::PgPool, sqlite::SqlitePool};
use tower::ServiceExt;
use yrs::{Doc, Map, MapPrelim, MapRef, ReadTxn, StateVector, Text, Transact};

use crate::{app::AppState, host_origin::HostOriginPolicy, sync::SyncService};

type TestResult<T = ()> = Result<T, Box<dyn Error + Send + Sync>>;

struct Library {
    app: Router,
    sync: SyncService,
    index: Doc,
}

impl Library {
    fn new(pool: &AnyPool) -> TestResult<Self> {
        let sync = SyncService::new(pool.clone())?;
        let state = AppState {
            sync: Some(sync.clone()),
            ..AppState::default()
        };
        Ok(Self {
            app: router(state),
            sync,
            index: Doc::new(),
        })
    }

    async fn save(&self, doc_id: &str, doc: &Doc) -> TestResult {
        let update = doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default());
        self.sync
            .open_document(doc_id)
            .await?
            .apply_update(&update)
            .await?;
        Ok(())
    }

    async fn add(&self, id: &str, title: &str, created_at: i64) -> TestResult {
        let articles = self.index.get_or_insert_map("articles");
        let entry = articles.insert(&mut self.index.transact_mut(), id, MapPrelim::default());
        entry.insert(&mut self.index.transact_mut(), "title", title);
        entry.insert(&mut self.index.transact_mut(), "createdAt", created_at);
        self.save("article-index", &self.index).await
    }

    fn entry(&self, id: &str) -> TestResult<MapRef> {
        let articles = self.index.get_or_insert_map("articles");
        let entry = articles.get(&self.index.transact(), id);
        Ok(entry
            .and_then(|entry| MapRef::try_from(entry).ok())
            .ok_or("missing article")?)
    }

    async fn trash(&self, id: &str) -> TestResult {
        let entry = self.entry(id)?;
        entry.insert(&mut self.index.transact_mut(), "trashedAt", 100_i64);
        self.save("article-index", &self.index).await
    }

    async fn restore(&self, id: &str) -> TestResult {
        let entry = self.entry(id)?;
        entry.remove(&mut self.index.transact_mut(), "trashedAt");
        self.save("article-index", &self.index).await
    }

    async fn search(&self, query: &str) -> TestResult<(u16, Value)> {
        get(&self.app, &format!("/api/articles/search?query={query}")).await
    }
}

fn router(state: AppState) -> Router {
    crate::app::router(
        state,
        HostOriginPolicy::new(vec!["localhost:3000".to_owned()], Vec::new()),
    )
}

async fn get(app: &Router, uri: &str) -> TestResult<(u16, Value)> {
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(uri)
                .header("host", "localhost:3000")
                .body(Body::empty())?,
        )
        .await?;
    let status = response.status().as_u16();
    let body = to_bytes(response.into_body(), usize::MAX).await?;
    Ok((status, serde_json::from_slice(&body)?))
}

fn found(ids: &[&str]) -> (u16, Value) {
    (200, json!({ "article_ids": ids }))
}

fn append_body(doc: &Doc, text: &str) {
    let body = doc.get_or_insert_text("body");
    let length = body.len(&doc.transact());
    body.insert(&mut doc.transact_mut(), length, text);
}

async fn stored_rows(pool: &AnyPool) -> TestResult<Vec<(i64, String)>> {
    sqlx::query("SELECT update_id, doc_id FROM sync_updates ORDER BY update_id")
        .fetch_all(pool)
        .await?
        .iter()
        .map(|row| Ok((row.try_get(0)?, row.try_get(1)?)))
        .collect()
}

async fn matches_titles_and_bodies(pool: AnyPool) -> TestResult {
    let library = Library::new(&pool)?;
    library.add("newer", "Release Notes", 20).await?;
    library.add("older-b", "Draft", 10).await?;
    library.add("older-a", "Another", 10).await?;
    library.add("trashed", "Release plan", 5).await?;
    library.trash("trashed").await?;
    let body = Doc::new();
    append_body(&body, "Before the RELEASE");
    library.save("older-b", &body).await?;
    library.save("older-a", &body).await?;

    assert_eq!(
        (
            library.search("%20release%20").await?,
            library.search("notes").await?,
            library.search("missing").await?,
            library.search("%20%20").await?,
        ),
        (
            found(&["older-a", "older-b", "newer"]),
            found(&["newer"]),
            found(&[]),
            found(&[]),
        )
    );
    Ok(())
}

async fn leaves_stored_updates_untouched(pool: AnyPool) -> TestResult {
    let library = Library::new(&pool)?;
    library.add("first", "First", 10).await?;
    let body = Doc::new();
    append_body(&body, "a needle");
    library.save("first", &body).await?;
    let rows = stored_rows(&pool).await?;

    library.search("needle").await?;

    assert_eq!(stored_rows(&pool).await?, rows);
    Ok(())
}

async fn reflects_changes_between_searches(pool: AnyPool) -> TestResult {
    let library = Library::new(&pool)?;
    let body = Doc::new();
    library.add("first", "First", 10).await?;
    let empty = library.search("needle").await?;

    append_body(&body, "a needle");
    library.save("first", &body).await?;
    let edited = library.search("needle").await?;

    library.add("second", "Needle", 20).await?;
    let added = library.search("needle").await?;

    library.trash("first").await?;
    let trashed = library.search("needle").await?;

    library.restore("first").await?;
    let restored = library.search("needle").await?;

    assert_eq!(
        [empty, edited, added, trashed, restored],
        [
            found(&[]),
            found(&["first"]),
            found(&["first", "second"]),
            found(&["second"]),
            found(&["first", "second"]),
        ]
    );
    Ok(())
}

async fn reflects_edits_to_a_body_already_read(pool: AnyPool) -> TestResult {
    let library = Library::new(&pool)?;
    library.add("first", "First", 10).await?;
    let doc = Doc::new();
    append_body(&doc, "a needle");
    library.save("first", &doc).await?;
    let before = [
        library.search("needle").await?,
        library.search("thread").await?,
    ];

    let body = doc.get_or_insert_text("body");
    let length = body.len(&doc.transact());
    body.remove_range(&mut doc.transact_mut(), 0, length);
    append_body(&doc, "a thread");
    library.save("first", &doc).await?;
    let after = [
        library.search("needle").await?,
        library.search("thread").await?,
    ];

    assert_eq!(
        [before, after],
        [
            [found(&["first"]), found(&[])],
            [found(&[]), found(&["first"])],
        ]
    );
    Ok(())
}

async fn reads_unchanged_articles_only_once(pool: AnyPool) -> TestResult {
    let library = Library::new(&pool)?;
    library.add("first", "First", 10).await?;
    let body = Doc::new();
    append_body(&body, "a needle");
    library.save("first", &body).await?;
    let first = library.search("needle").await?;

    // Emptying the row while keeping its `update_id` is visible only to a second read.
    sqlx::query(
        "UPDATE sync_updates SET update_data = substr(update_data, 1, 0) WHERE doc_id = 'first'",
    )
    .execute(&pool)
    .await?;

    assert_eq!(
        (first, library.search("needle").await?),
        (found(&["first"]), found(&["first"]))
    );
    Ok(())
}

async fn any_pool(url: &str) -> TestResult<AnyPool> {
    Ok(crate::db::initialize(Some(url)).await?)
}

macro_rules! database_tests {
    ($($scenario:ident => $postgres:ident, $sqlite:ident;)*) => {$(
        #[sqlx::test]
        async fn $postgres(pool: PgPool) -> TestResult {
            $scenario(any_pool(pool.connect_options().to_url_lossy().as_str()).await?).await
        }

        #[sqlx::test]
        async fn $sqlite(pool: SqlitePool) -> TestResult {
            $scenario(any_pool(pool.connect_options().to_url_lossy().as_str()).await?).await
        }
    )*};
}

database_tests! {
    matches_titles_and_bodies =>
        matches_titles_and_bodies_over_postgres, matches_titles_and_bodies_over_sqlite;
    leaves_stored_updates_untouched =>
        leaves_stored_updates_untouched_over_postgres, leaves_stored_updates_untouched_over_sqlite;
    reflects_changes_between_searches =>
        reflects_changes_over_postgres, reflects_changes_over_sqlite;
    reflects_edits_to_a_body_already_read =>
        reflects_body_edits_over_postgres, reflects_body_edits_over_sqlite;
    reads_unchanged_articles_only_once =>
        reads_unchanged_articles_once_over_postgres, reads_unchanged_articles_once_over_sqlite;
}

#[rstest]
#[case::with_term("/api/articles/search?query=needle")]
#[case::with_blank_term("/api/articles/search?query=")]
#[tokio::test]
async fn reports_unconfigured_synchronization(#[case] uri: &str) -> TestResult {
    assert_eq!(
        get(&router(AppState::default()), uri).await?,
        (503, json!({ "error": "Synchronization is not configured" }))
    );
    Ok(())
}
