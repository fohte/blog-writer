use std::collections::HashMap;

use sqlx::{AnyPool, ConnectOptions, Row, any::AnyRow};
use thiserror::Error;
use yrs::{
    Any, Doc, Map, MapRef, Out, ReadTxn, StateVector, TextPrelim, Transact, Update,
    updates::decoder::Decode,
};

use crate::memo::next_memo_order;

#[derive(Clone, Copy)]
pub(super) enum DatabaseKind {
    Postgres,
    Sqlite,
}

#[derive(Debug, Error)]
pub(super) enum DatabaseError {
    #[error("unsupported sync database: {0}")]
    Unsupported(String),
    #[error(transparent)]
    Sqlx(#[from] sqlx::Error),
}

impl DatabaseKind {
    pub(super) fn from_pool(pool: &AnyPool) -> Result<Self, DatabaseError> {
        let scheme = pool.connect_options().to_url_lossy().scheme().to_owned();
        match scheme.as_str() {
            "postgres" | "postgresql" => Ok(Self::Postgres),
            "sqlite" => Ok(Self::Sqlite),
            _ => Err(DatabaseError::Unsupported(scheme)),
        }
    }

    fn select_updates(self) -> &'static str {
        match self {
            Self::Postgres => {
                "SELECT update_id, update_data FROM sync_updates WHERE doc_id = $1 ORDER BY update_id"
            }
            Self::Sqlite => {
                "SELECT update_id, update_data FROM sync_updates WHERE doc_id = ?1 ORDER BY update_id"
            }
        }
    }

    fn delete_updates(self) -> &'static str {
        match self {
            Self::Postgres => "DELETE FROM sync_updates WHERE doc_id = $1",
            Self::Sqlite => "DELETE FROM sync_updates WHERE doc_id = ?1",
        }
    }

    fn insert_update(self) -> &'static str {
        match self {
            Self::Postgres => "INSERT INTO sync_updates (doc_id, update_data) VALUES ($1, $2)",
            Self::Sqlite => "INSERT INTO sync_updates (doc_id, update_data) VALUES (?1, ?2)",
        }
    }
}

pub(super) async fn load_and_compact(
    pool: &AnyPool,
    kind: DatabaseKind,
    doc_id: &str,
) -> Result<Doc, DatabaseError> {
    let mut transaction = pool.begin().await?;
    let rows = sqlx::query(kind.select_updates())
        .bind(doc_id)
        .fetch_all(&mut *transaction)
        .await?;
    let doc = decode_rows(doc_id, &rows)?;

    if !rows.is_empty() {
        let compacted = doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default());
        sqlx::query(kind.delete_updates())
            .bind(doc_id)
            .execute(&mut *transaction)
            .await?;
        sqlx::query(kind.insert_update())
            .bind(doc_id)
            .bind(compacted)
            .execute(&mut *transaction)
            .await?;
    }
    transaction.commit().await?;

    Ok(doc)
}

/// Reads a document without compacting its rows, along with the last `update_id` read
/// (0 when there are no rows).
pub(super) async fn load(
    pool: &AnyPool,
    kind: DatabaseKind,
    doc_id: &str,
) -> Result<(Doc, i64), DatabaseError> {
    let rows = sqlx::query(kind.select_updates())
        .bind(doc_id)
        .fetch_all(pool)
        .await?;
    let last_update_id = match rows.last() {
        Some(row) => row.try_get(0)?,
        None => 0,
    };
    Ok((decode_rows(doc_id, &rows)?, last_update_id))
}

pub(super) async fn latest_update_ids(
    pool: &AnyPool,
) -> Result<HashMap<String, i64>, DatabaseError> {
    let rows = sqlx::query("SELECT doc_id, MAX(update_id) FROM sync_updates GROUP BY doc_id")
        .fetch_all(pool)
        .await?;
    rows.iter()
        .map(|row| Ok((row.try_get(0)?, row.try_get(1)?)))
        .collect()
}

fn decode_rows(doc_id: &str, rows: &[AnyRow]) -> Result<Doc, DatabaseError> {
    let doc = Doc::new();
    for row in rows {
        let update_id = row.try_get::<i64, _>(0)?;
        let update_data = row.try_get::<Vec<u8>, _>(1)?;
        match Update::decode_v1(&update_data) {
            Ok(update) => {
                if let Err(error) = doc.transact_mut().apply_update(update) {
                    tracing::warn!(doc_id, update_id, %error, "skipping unappliable synchronization update");
                }
            }
            Err(error) => {
                tracing::warn!(doc_id, update_id, %error, "skipping undecodable synchronization update");
            }
        }
    }

    migrate_memos(&doc);
    migrate_premise(&doc);
    Ok(doc)
}

pub(super) fn has_unmigrated_memos(doc: &Doc) -> bool {
    let transaction = doc.transact();
    let Some(memos) = transaction.get_map("memos") else {
        return false;
    };
    memos.iter(&transaction).any(|(_, value)| {
        MapRef::try_from(value)
            .ok()
            .is_some_and(|memo| memo.get(&transaction, "content").is_none())
    })
}

pub(super) fn migrate_memos(doc: &Doc) {
    let memos = {
        let transaction = doc.transact();
        transaction.get_map("memos")
    };
    let Some(memos) = memos else {
        return;
    };
    let pending: Vec<(MapRef, String)> = {
        let transaction = doc.transact();
        memos
            .iter(&transaction)
            .filter_map(|(_, value)| MapRef::try_from(value).ok())
            .filter_map(|memo| {
                if memo.get(&transaction, "content").is_some() {
                    return None;
                }
                let text = match memo.get(&transaction, "text") {
                    Some(Out::Any(Any::String(value))) => value.to_string(),
                    _ => String::new(),
                };
                Some((memo, text))
            })
            .collect::<Vec<_>>()
    };
    if pending.is_empty() {
        return;
    }

    let mut transaction = doc.transact_mut();
    for (memo, text) in pending {
        let (title, content) = crate::memo_text::split_title_and_content(&text);
        memo.insert(&mut transaction, "title", title);
        memo.insert(&mut transaction, "content", TextPrelim::new(content));
    }
}

fn migrate_premise(doc: &Doc) {
    let premise_values = {
        let transaction = doc.transact();
        let Some(premise) = transaction.get_map("premise") else {
            return;
        };
        ["audience", "purpose", "claim"].map(|key| match premise.get(&transaction, key) {
            Some(Out::Any(Any::String(value))) => value.to_string(),
            _ => String::new(),
        })
    };
    if premise_values.iter().all(|value| value.trim().is_empty()) {
        return;
    }

    let id = premise_memo_id(&premise_values);
    let mut content = String::new();
    for (label, value) in ["想定読者", "目的", "主張"]
        .into_iter()
        .zip(&premise_values)
    {
        if value.trim().is_empty() {
            continue;
        }
        if !content.is_empty() {
            content.push('\n');
            content.push('\n');
        }
        content.push_str(label);
        content.push_str(": ");
        content.push_str(value);
    }
    let memos = doc.get_or_insert_map("memos");
    let transaction = doc.transact();
    if memos.get(&transaction, id.as_str()).is_some() {
        return;
    }
    let order = next_memo_order(&memos, &transaction);
    drop(transaction);

    let mut transaction = doc.transact_mut();
    let memo = memos.insert(&mut transaction, id.as_str(), yrs::MapPrelim::default());
    memo.insert(&mut transaction, "title", "前提");
    memo.insert(&mut transaction, "content", TextPrelim::new(content));
    memo.insert(&mut transaction, "order", order);
}

fn premise_memo_id(values: &[String; 3]) -> String {
    let mut framed_values = Vec::new();
    for value in values {
        let value = if value.trim().is_empty() { "" } else { value };
        framed_values.extend_from_slice(&(value.len() as u64).to_le_bytes());
        framed_values.extend_from_slice(value.as_bytes());
    }
    format!(
        "premise-{}",
        crate::local_file_sync::sha256_hex(&framed_values)
    )
}

pub(super) async fn append_update(
    pool: &AnyPool,
    kind: DatabaseKind,
    doc_id: &str,
    update: &[u8],
) -> Result<(), DatabaseError> {
    sqlx::query(kind.insert_update())
        .bind(doc_id)
        .bind(update)
        .execute(pool)
        .await?;
    Ok(())
}

pub(super) async fn append_updates(
    pool: &AnyPool,
    kind: DatabaseKind,
    updates: &[(&str, &[u8])],
) -> Result<(), DatabaseError> {
    let mut transaction = pool.begin().await?;
    for (doc_id, update) in updates {
        sqlx::query(kind.insert_update())
            .bind(doc_id)
            .bind(update)
            .execute(&mut *transaction)
            .await?;
    }
    transaction.commit().await?;
    Ok(())
}
