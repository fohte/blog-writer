use yrs::{Any, Map, MapRef, Number, Out, ReadTxn, Transact};

use super::writer::{self, McpWriteError};

pub(super) fn active_article(index: &yrs::Doc, article_id: &str) -> Result<MapRef, McpWriteError> {
    let transaction = index.transact();
    transaction
        .get_map("articles")
        .and_then(|articles| articles.get(&transaction, article_id))
        .and_then(|value| MapRef::try_from(value).ok())
        .filter(|article| article.get(&transaction, "trashedAt").is_none())
        .ok_or(McpWriteError::NotFound)
}

pub(super) fn bump_updated_at(index: &yrs::Doc, article: &MapRef) {
    let previous_updated_at = match article.get(&index.transact(), "updatedAt") {
        Some(Out::Any(Any::Number(Number::Int(value)))) => Some(value),
        Some(Out::Any(Any::Number(Number::Float(value)))) if value.is_finite() => {
            Some(value as i64)
        }
        _ => None,
    };
    let now = writer::now_millis();
    let updated_at =
        previous_updated_at.map_or(now, |previous| now.max(previous.saturating_add(1)));
    article.insert(&mut index.transact_mut(), "updatedAt", updated_at as f64);
}
