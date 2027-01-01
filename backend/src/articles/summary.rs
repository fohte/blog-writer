//! Server-side counterpart of the frontend's `getArticleSummary`. Both must count the same way.

use std::collections::HashMap;

use serde::Serialize;
use utoipa::ToSchema;
use yrs::{
    Any, Assoc, ClientID, Doc, GetString, ID, IndexScope, Map, MapRef, Out, ReadTxn, StickyIndex,
    TextRef, Transact, branch::Branch,
};

use super::map_string;

#[derive(Debug, Serialize, ToSchema)]
pub(super) struct ArticleCounts {
    pub id: String,
    /// Memos that are not dismissed.
    pub memo_count: usize,
    pub body_is_empty: bool,
    /// Suggestions the editor would offer: pending body, title, and slug suggestions that still
    /// apply and change something.
    pub proposal_count: usize,
    /// The part of `proposal_count` that disappears while the slug is locked.
    pub slug_only_proposal_count: usize,
}

/// What search and summaries need from an article's document.
#[derive(Default)]
pub(super) struct ArticleContent {
    pub lowercased_body: String,
    has_text: bool,
    memo_count: usize,
    body_proposal_count: usize,
    // Replacements by proposal ID. The current title and slug live in the index, which changes
    // independently, so they are compared on each request.
    title_replacements: HashMap<String, String>,
    slug_replacements: HashMap<String, String>,
}

impl ArticleContent {
    pub(super) fn read(doc: &Doc) -> Self {
        // An empty body may have no root type yet, but suggestions can still insert into it.
        let body = doc.get_or_insert_text("body");
        let transaction = doc.transact();
        let text = body.get_string(&transaction);

        let memo_count = map_entries(&transaction, "memos")
            .filter(|(_, memo)| {
                !matches!(
                    memo.get(&transaction, "dismissed"),
                    Some(Out::Any(Any::Bool(true)))
                )
            })
            .count();
        let ranges = map_entries(&transaction, "proposals")
            .filter(|(id, _)| !id.is_empty())
            .filter_map(|(_, proposal)| applicable_range(&transaction, &body, &text, &proposal))
            .collect();

        Self {
            lowercased_body: text.to_lowercase(),
            // `String.prototype.trim` also strips U+FEFF, and keeps U+0085.
            has_text: !text
                .trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
                .is_empty(),
            memo_count,
            body_proposal_count: count_without_overlaps(ranges),
            title_replacements: pending_replacements(&transaction, "titleProposals"),
            slug_replacements: pending_replacements(&transaction, "slugProposals"),
        }
    }

    pub(super) fn counts(&self, id: &str, title: &str, slug: &str) -> ArticleCounts {
        let title_count = self
            .title_replacements
            .values()
            .filter(|replacement| *replacement != title)
            .count();
        // A slug suggested along with a title counts once, as that title suggestion.
        let slug_only_count = self
            .slug_replacements
            .iter()
            .filter(|(proposal_id, replacement)| {
                *replacement != slug
                    && self
                        .title_replacements
                        .get(*proposal_id)
                        .is_none_or(|replacement| replacement == title)
            })
            .count();
        ArticleCounts {
            id: id.to_owned(),
            memo_count: self.memo_count,
            body_is_empty: !self.has_text,
            proposal_count: self.body_proposal_count + title_count + slug_only_count,
            slug_only_proposal_count: slug_only_count,
        }
    }
}

fn map_entries<'a, T: ReadTxn>(
    transaction: &'a T,
    name: &str,
) -> impl Iterator<Item = (String, MapRef)> + 'a {
    transaction
        .get_map(name)
        .map(|map| {
            map.iter(transaction)
                .filter_map(|(id, value)| Some((id.to_string(), MapRef::try_from(value).ok()?)))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
        .into_iter()
}

/// The byte range a pending body suggestion would replace, if it still applies.
fn applicable_range<T: ReadTxn>(
    transaction: &T,
    body: &TextRef,
    text: &str,
    proposal: &MapRef,
) -> Option<(usize, usize)> {
    let string = |key| map_string(proposal, transaction, key);
    if string("status")? != "pending" {
        return None;
    }
    let original = string("original")?;
    for required in ["replacement", "note", "createdAt"] {
        string(required)?;
    }
    let position = |key| match proposal.get(transaction, key)? {
        Out::Any(position) => resolve_position(transaction, body, text.len(), &position),
        _ => None,
    };
    let (from, to) = (position("from")?, position("to")?);
    let from = match to < from {
        true if original.is_empty() => to,
        true => return None,
        false => from,
    };
    if text.get(from..to) == Some(original.as_str()) {
        Some((from, to))
    } else if !original.is_empty() && text.get(from..)?.starts_with(&original) {
        // The end drifted, but the original text is still where the suggestion starts.
        Some((from, from + original.len()))
    } else {
        None
    }
}

/// Resolves a Yjs relative position in its JSON form to a byte offset in the body.
///
/// Not deserialized as a `StickyIndex`, which rejects the `assoc: 1` and floating point client IDs
/// that Yjs writes.
fn resolve_position<T: ReadTxn>(
    transaction: &T,
    body: &TextRef,
    body_length: usize,
    position: &Any,
) -> Option<usize> {
    let Any::Map(fields) = position else {
        return None;
    };
    let assoc = match fields.get("assoc") {
        Some(Any::Number(assoc)) if assoc.as_i64().is_some_and(|assoc| assoc < 0) => Assoc::Before,
        _ => Assoc::After,
    };
    if let Some(Any::Map(item)) = fields.get("item") {
        let number = |key| match item.get(key)? {
            Any::Number(value) => value.as_i64(),
            _ => None,
        };
        // Client IDs are at most 53 bits.
        let client = u64::try_from(number("client")?)
            .ok()
            .filter(|client| *client < 1 << 53)?;
        let id = ID::new(ClientID::new(client), u32::try_from(number("clock")?).ok()?);
        let offset = StickyIndex::new(IndexScope::Relative(id), assoc).get_offset(transaction)?;
        let body: &Branch = body.as_ref();
        return (offset.branch.id() == body.id()).then_some(offset.index as usize);
    }
    match fields.get("tname") {
        Some(Any::String(name)) if &**name == "body" => Some(match assoc {
            Assoc::After => body_length,
            Assoc::Before => 0,
        }),
        _ => None,
    }
}

/// Counts the ranges that overlap no earlier one, as the editor's `withoutOverlaps` does.
fn count_without_overlaps(mut ranges: Vec<(usize, usize)>) -> usize {
    ranges.sort_unstable();
    ranges
        .iter()
        .enumerate()
        .filter(|&(index, &range)| {
            !ranges
                .iter()
                .take(index)
                .any(|&previous| ranges_overlap(previous, range))
        })
        .count()
}

fn ranges_overlap(first: (usize, usize), second: (usize, usize)) -> bool {
    if first.0 == first.1 {
        return if second.0 == second.1 {
            first.0 == second.0
        } else {
            first.0 >= second.0 && first.0 < second.1
        };
    }
    if second.0 == second.1 {
        return second.0 >= first.0 && second.0 < first.1;
    }
    first.0 < second.1 && second.0 < first.1
}

/// Replacements of the pending title or slug suggestions, by proposal ID.
fn pending_replacements<T: ReadTxn>(transaction: &T, name: &str) -> HashMap<String, String> {
    map_entries(transaction, name)
        .filter_map(|(id, proposal)| {
            let string = |key| map_string(&proposal, transaction, key);
            if string("status")? != "pending" || !is_timestamp(&string("createdAt")?) {
                return None;
            }
            string("original")?;
            string("note")?;
            Some((id, string("replacement")?))
        })
        .collect()
}

/// Whether the value is in the ECMAScript date time string format with a time.
// shortcut: other layouts that `Date.parse` tolerates are rejected, widen this if something
// other than the MCP server starts writing `createdAt`.
fn is_timestamp(value: &str) -> bool {
    let Some((date, time)) = value.split_once('T') else {
        return false;
    };
    let (time, offset) = time.split_at(time.find(['Z', '+', '-']).unwrap_or(time.len()));
    let (time, fraction) = match time.split_once('.') {
        Some((time, fraction)) => (time, Some(fraction)),
        None => (time, None),
    };
    let date_is_valid = matches!(
        fixed_width_numbers(date, '-', &[4, 2, 2]).as_deref(),
        Some([_, 1..=12, 1..=31])
    );
    let time_is_valid = match fixed_width_numbers(time, ':', &[2, 2, 2]).as_deref() {
        Some([24, 0, rest @ ..]) => rest.iter().all(|&second| second == 0),
        Some([0..=23, 0..=59]) => fraction.is_none(),
        Some([0..=23, 0..=59, 0..=59]) => true,
        _ => false,
    };
    let fraction_is_valid = fraction.is_none_or(|fraction| {
        !fraction.is_empty() && fraction.bytes().all(|byte| byte.is_ascii_digit())
    });
    let offset_is_valid = match offset.split_at_checked(1) {
        None | Some(("Z", "")) => true,
        Some(("+" | "-", offset)) => matches!(
            fixed_width_numbers(offset, ':', &[2, 2]).as_deref(),
            Some([0..=23, 0..=59])
        ),
        _ => false,
    };
    date_is_valid && time_is_valid && fraction_is_valid && offset_is_valid
}

/// Parses up to `widths.len()` decimal fields of exactly those widths.
fn fixed_width_numbers(value: &str, separator: char, widths: &[usize]) -> Option<Vec<u32>> {
    let parts = value.split(separator).collect::<Vec<_>>();
    if parts.len() > widths.len() {
        return None;
    }
    parts
        .iter()
        .zip(widths)
        .map(|(part, &width)| {
            (part.len() == width && part.bytes().all(|byte| byte.is_ascii_digit()))
                .then(|| part.parse().ok())?
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use rstest::rstest;
    use yrs::{Any, Doc, Number, Text, Transact};

    use super::{is_timestamp, resolve_position};

    // Yjs client IDs are random 32-bit numbers, and it encodes the larger ones as floats.
    #[test]
    fn resolves_a_position_whose_client_id_is_a_float() {
        let doc = Doc::with_client_id(3_000_000_000_u64);
        let body = doc.get_or_insert_text("body");
        body.insert(&mut doc.transact_mut(), 0, "本文");
        let item = [
            (
                "client".to_owned(),
                Any::Number(Number::Float(3_000_000_000.0)),
            ),
            ("clock".to_owned(), Any::Number(Number::Int(1))),
        ];
        let position = Any::from(std::collections::HashMap::from([(
            "item".to_owned(),
            Any::from(std::collections::HashMap::from(item)),
        )]));

        assert_eq!(
            resolve_position(&doc.transact(), &body, 6, &position),
            Some(3)
        );
    }

    #[rstest]
    #[case::written_by_the_server("2027-01-02T03:04:05.678Z", true)]
    #[case::without_seconds("2027-01-02T03:04", true)]
    #[case::with_offset("2027-01-02T03:04:05+09:00", true)]
    #[case::end_of_day("2027-01-02T24:00:00Z", true)]
    #[case::without_time("2027-01-02T", false)]
    #[case::hour_only("2027-01-02T03", false)]
    #[case::month_out_of_range("2027-13-01T00:00:00Z", false)]
    #[case::not_a_time("2027-01-02Tnope", false)]
    fn validates_timestamps_as_date_parse_does(#[case] value: &str, #[case] expected: bool) {
        assert_eq!(is_timestamp(value), expected);
    }
}
