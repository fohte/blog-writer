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
use yrs::{
    Any, ClientID, Doc, Map, MapPrelim, MapRef, OffsetKind, Options, ReadTxn, StateVector, Text,
    Transact,
};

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
    counts_the_fixture_as_the_editor_does =>
        counts_the_fixture_over_postgres, counts_the_fixture_over_sqlite;
    reflects_changes_between_summaries =>
        summaries_reflect_changes_over_postgres, summaries_reflect_changes_over_sqlite;
    summarizing_leaves_stored_updates_untouched =>
        summarizing_leaves_rows_over_postgres, summarizing_leaves_rows_over_sqlite;
    summaries_reuse_what_a_search_read =>
        summaries_reuse_a_search_over_postgres, summaries_reuse_a_search_over_sqlite;
    searches_reuse_what_summaries_read =>
        searches_reuse_summaries_over_postgres, searches_reuse_summaries_over_sqlite;
}

#[rstest]
#[case::with_term("/api/articles/search?query=needle")]
#[case::with_blank_term("/api/articles/search?query=")]
#[case::summaries("/api/articles/summaries")]
#[tokio::test]
async fn reports_unconfigured_synchronization(#[case] uri: &str) -> TestResult {
    assert_eq!(
        get(&router(AppState::default()), uri).await?,
        (503, json!({ "error": "Synchronization is not configured" }))
    );
    Ok(())
}

impl Library {
    async fn summaries(&self) -> TestResult<(u16, Value)> {
        get(&self.app, "/api/articles/summaries").await
    }
}

fn summarized(articles: &[Value]) -> (u16, Value) {
    (200, json!({ "articles": articles }))
}

fn counts(
    id: &str,
    memo_count: u64,
    body_is_empty: bool,
    proposal_count: u64,
    slug_only_proposal_count: u64,
) -> Value {
    json!({
        "id": id,
        "memo_count": memo_count,
        "body_is_empty": body_is_empty,
        "proposal_count": proposal_count,
        "slug_only_proposal_count": slug_only_proposal_count,
    })
}

/// Builds a fixture article as the frontend test does. Its positions name items of client 2.
fn fixture_article(case: &Value) -> TestResult<Doc> {
    let doc = Doc::with_options(Options {
        client_id: ClientID::new(2),
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    let body = doc.get_or_insert_text("body");
    body.insert(
        &mut doc.transact_mut(),
        0,
        case["body"].as_str().ok_or("missing body")?,
    );
    let number = |value: &Value| -> TestResult<u32> {
        Ok(u32::try_from(value.as_u64().ok_or("missing number")?)?)
    };
    for edit in case["edits"].as_array().into_iter().flatten() {
        if let Some(delete) = edit.get("delete") {
            body.remove_range(
                &mut doc.transact_mut(),
                number(&delete["index"])?,
                number(&delete["length"])?,
            );
        } else {
            let insert = &edit["insert"];
            body.insert(
                &mut doc.transact_mut(),
                number(&insert["index"])?,
                insert["text"].as_str().ok_or("missing text")?,
            );
        }
    }
    for name in ["memos", "proposals", "titleProposals", "slugProposals"] {
        let map = doc.get_or_insert_map(name);
        for (id, fields) in case[name].as_object().into_iter().flatten() {
            let entry = map.insert(&mut doc.transact_mut(), id.as_str(), MapPrelim::default());
            for (key, value) in fields.as_object().ok_or("fields must be an object")? {
                let value: Any = serde_json::from_value(value.clone())?;
                entry.insert(&mut doc.transact_mut(), key.as_str(), value);
            }
        }
    }
    Ok(doc)
}

// The frontend counts the same fixture in frontend/src/article/article-summary-fixture.test.ts.
async fn counts_the_fixture_as_the_editor_does(pool: AnyPool) -> TestResult {
    let library = Library::new(&pool)?;
    let cases: Vec<Value> = serde_json::from_str(include_str!(
        "../../../frontend/src/article/article-summary-fixture.json"
    ))?;
    let mut expected = Vec::new();
    for (created_at, case) in (0_i64..).zip(&cases) {
        let id = case["name"].as_str().ok_or("missing name")?;
        let articles = library.index.get_or_insert_map("articles");
        let entry = articles.insert(&mut library.index.transact_mut(), id, MapPrelim::default());
        entry.insert(&mut library.index.transact_mut(), "createdAt", created_at);
        if let Some(title) = case["title"].as_str() {
            entry.insert(&mut library.index.transact_mut(), "title", title);
        }
        if let Some(slug) = case["slug"].as_str() {
            entry.insert(&mut library.index.transact_mut(), "exportSlug", slug);
        }
        library.save(id, &fixture_article(case)?).await?;

        let mut counts = case["expected"].clone();
        counts["id"] = json!(id);
        expected.push(counts);
    }
    library.save("article-index", &library.index).await?;

    assert_eq!(library.summaries().await?, summarized(&expected));
    Ok(())
}

async fn reflects_changes_between_summaries(pool: AnyPool) -> TestResult {
    let library = Library::new(&pool)?;
    library.add("first", "First", 10).await?;
    let without_document = library.summaries().await?;

    let doc = Doc::new();
    append_body(&doc, "text");
    for (name, replacement) in [("titleProposals", "Second"), ("slugProposals", "slug")] {
        let proposals = doc.get_or_insert_map(name);
        let proposal = proposals.insert(&mut doc.transact_mut(), name, MapPrelim::default());
        for (key, value) in [
            ("original", ""),
            ("replacement", replacement),
            ("note", "A reason."),
            ("status", "pending"),
            ("createdAt", "2027-01-01T00:00:00.000Z"),
        ] {
            proposal.insert(&mut doc.transact_mut(), key, value);
        }
    }
    library.save("first", &doc).await?;
    let edited = library.summaries().await?;

    let entry = library.entry("first")?;
    entry.insert(&mut library.index.transact_mut(), "title", "Second");
    library.save("article-index", &library.index).await?;
    let retitled = library.summaries().await?;

    entry.insert(&mut library.index.transact_mut(), "exportSlug", "slug");
    library.save("article-index", &library.index).await?;
    let slugged = library.summaries().await?;

    library.add("second", "Another", 20).await?;
    let added = library.summaries().await?;

    library.trash("first").await?;
    let trashed = library.summaries().await?;

    library.restore("first").await?;
    let restored = library.summaries().await?;

    let second = counts("second", 0, true, 0, 0);
    let first = counts("first", 0, false, 0, 0);
    assert_eq!(
        [
            without_document,
            edited,
            retitled,
            slugged,
            added,
            trashed,
            restored
        ],
        [
            summarized(&[counts("first", 0, true, 0, 0)]),
            summarized(&[counts("first", 0, false, 2, 1)]),
            summarized(&[counts("first", 0, false, 1, 1)]),
            summarized(std::slice::from_ref(&first)),
            summarized(&[first.clone(), second.clone()]),
            summarized(std::slice::from_ref(&second)),
            summarized(&[first, second]),
        ]
    );
    Ok(())
}

async fn summarizing_leaves_stored_updates_untouched(pool: AnyPool) -> TestResult {
    let library = Library::new(&pool)?;
    library.add("first", "First", 10).await?;
    let body = Doc::new();
    append_body(&body, "a needle");
    library.save("first", &body).await?;
    let rows = stored_rows(&pool).await?;

    library.summaries().await?;

    assert_eq!(stored_rows(&pool).await?, rows);
    Ok(())
}

/// Saves an article, and returns a query that makes any further read of it visible.
async fn add_article_read_once(library: &Library) -> TestResult<&'static str> {
    library.add("first", "First", 10).await?;
    let body = Doc::new();
    append_body(&body, "a needle");
    library.save("first", &body).await?;
    // Emptying the row while keeping its `update_id` is visible only to a second read.
    Ok("UPDATE sync_updates SET update_data = substr(update_data, 1, 0) WHERE doc_id = 'first'")
}

async fn summaries_reuse_what_a_search_read(pool: AnyPool) -> TestResult {
    let library = Library::new(&pool)?;
    let empty_the_row = add_article_read_once(&library).await?;
    library.search("needle").await?;
    sqlx::query(empty_the_row).execute(&pool).await?;

    assert_eq!(
        library.summaries().await?,
        summarized(&[counts("first", 0, false, 0, 0)])
    );
    Ok(())
}

async fn searches_reuse_what_summaries_read(pool: AnyPool) -> TestResult {
    let library = Library::new(&pool)?;
    let empty_the_row = add_article_read_once(&library).await?;
    library.summaries().await?;
    sqlx::query(empty_the_row).execute(&pool).await?;

    assert_eq!(library.search("needle").await?, found(&["first"]));
    Ok(())
}
