use std::collections::HashMap;

use super::{
    CardLink, CardLinkOverrides, card_link_overrides, is_http_url, merge_first_value,
    quoted_attribute,
};

#[derive(Clone)]
struct CodeFence {
    marker: u8,
    length: usize,
    quote_depth: usize,
    list_markers: Vec<u8>,
    list_indent: usize,
}

struct FencePrefix {
    cursor: usize,
    quote_depth: usize,
    list_markers: Vec<u8>,
    list_indent: usize,
    indent_after_quotes: usize,
}

pub(in crate::export::github) fn card_links(content: &str) -> Vec<CardLink> {
    let bytes = content.as_bytes();
    let mut links = Vec::new();
    let mut seen = HashMap::new();
    let mut cursor = 0;
    let mut comment = false;
    let mut fence = None;

    while cursor < bytes.len() {
        if comment {
            if bytes[cursor..].starts_with(b"*/}") {
                cursor += 3;
                comment = false;
            } else {
                cursor += 1;
            }
            continue;
        }

        if let Some(active_fence) = fence.as_ref() {
            if is_line_start(bytes, cursor) {
                let (line_end, next_line) = line_bounds(bytes, cursor);
                if fence_delimiter(&bytes[cursor..line_end], Some(active_fence)).is_some() {
                    fence = None;
                }
                cursor = next_line;
            } else {
                cursor += 1;
            }
            continue;
        }

        if is_line_start(bytes, cursor) {
            let (line_end, next_line) = line_bounds(bytes, cursor);
            if let Some(opening_fence) = fence_delimiter(&bytes[cursor..line_end], None) {
                fence = Some(opening_fence);
                cursor = next_line;
                continue;
            }
        }

        if bytes[cursor..].starts_with(b"{/*") {
            comment = true;
            cursor += 3;
            continue;
        }

        if bytes[cursor..].starts_with(b"<CardLink")
            && bytes
                .get(cursor + "<CardLink".len())
                .is_some_and(|byte| byte.is_ascii_whitespace() || matches!(byte, b'/' | b'>'))
        {
            let attributes_start = cursor + "<CardLink".len();
            let Some(tag_end) = card_link_tag_end(bytes, attributes_start) else {
                tracing::warn!("CardLink tag is not closed");
                break;
            };
            add_card_link(&content[attributes_start..tag_end], &mut links, &mut seen);
            cursor = tag_end + 1;
            continue;
        }

        if bytes[cursor] == b'`' && !is_escaped(bytes, cursor) {
            let delimiter_length = backtick_run_length(bytes, cursor);
            if let Some(code_end) =
                inline_code_end(bytes, cursor + delimiter_length, delimiter_length)
            {
                cursor = code_end;
            } else {
                cursor += delimiter_length;
            }
            continue;
        }

        cursor += 1;
    }
    links
}

fn is_line_start(bytes: &[u8], cursor: usize) -> bool {
    cursor == 0 || bytes[cursor - 1] == b'\n'
}

fn line_bounds(bytes: &[u8], start: usize) -> (usize, usize) {
    let end = bytes[start..]
        .iter()
        .position(|byte| *byte == b'\n')
        .map_or(bytes.len(), |offset| start + offset);
    (end, end + usize::from(end < bytes.len()))
}

fn fence_delimiter(line: &[u8], active: Option<&CodeFence>) -> Option<CodeFence> {
    let line = line.strip_suffix(b"\r").unwrap_or(line);
    let prefix = fence_prefix(line);
    let cursor = prefix.cursor;
    let marker = *line.get(cursor)?;
    if !matches!(marker, b'`' | b'~') {
        return None;
    }
    let length = line[cursor..]
        .iter()
        .take_while(|byte| **byte == marker)
        .count();
    if length < 3 {
        return None;
    }
    let rest = &line[cursor + length..];

    match active {
        Some(active)
            if marker == active.marker
                && length >= active.length
                && rest.iter().all(is_horizontal_space)
                && fence_context_matches(active, &prefix) =>
        {
            Some(active.clone())
        }
        Some(_) => None,
        None if marker == b'`' && rest.contains(&b'`') => None,
        None => Some(CodeFence {
            marker,
            length,
            quote_depth: prefix.quote_depth,
            list_markers: prefix.list_markers,
            list_indent: prefix.list_indent,
        }),
    }
}

fn fence_prefix(line: &[u8]) -> FencePrefix {
    let mut cursor = 0;
    let mut quote_depth = 0;
    let mut quote_prefix_end = 0;
    let mut list_markers = Vec::new();
    let mut list_indent = 0;
    loop {
        while line.get(cursor).is_some_and(is_horizontal_space) {
            cursor += 1;
        }
        if line.get(cursor) == Some(&b'>') {
            quote_depth += 1;
            cursor += 1;
            if line.get(cursor).is_some_and(is_horizontal_space) {
                cursor += 1;
            }
            quote_prefix_end = cursor;
            continue;
        }
        if let Some(after_list_marker) = list_marker_end(line, cursor) {
            let marker = if line[cursor].is_ascii_digit() {
                line[after_list_marker - 1]
            } else {
                line[cursor]
            };
            list_markers.push(marker);
            cursor = after_list_marker;
            while line.get(cursor).is_some_and(is_horizontal_space) {
                cursor += 1;
            }
            list_indent = cursor.saturating_sub(quote_prefix_end);
            continue;
        }
        break;
    }
    FencePrefix {
        cursor,
        quote_depth,
        list_markers,
        list_indent,
        indent_after_quotes: cursor.saturating_sub(quote_prefix_end),
    }
}

fn fence_context_matches(active: &CodeFence, closing: &FencePrefix) -> bool {
    active.quote_depth == closing.quote_depth
        && (active.list_markers == closing.list_markers
            || (!active.list_markers.is_empty()
                && closing.list_markers.is_empty()
                && closing.indent_after_quotes >= active.list_indent))
}

fn is_horizontal_space(byte: &u8) -> bool {
    matches!(byte, b' ' | b'\t')
}

fn list_marker_end(line: &[u8], cursor: usize) -> Option<usize> {
    let byte = *line.get(cursor)?;
    if matches!(byte, b'-' | b'+' | b'*') && line.get(cursor + 1).is_some_and(is_horizontal_space) {
        return Some(cursor + 1);
    }

    if !byte.is_ascii_digit() {
        return None;
    }
    let mut marker_end = cursor + 1;
    while line.get(marker_end).is_some_and(u8::is_ascii_digit) {
        marker_end += 1;
    }
    if line
        .get(marker_end)
        .is_some_and(|byte| matches!(byte, b'.' | b')'))
        && line.get(marker_end + 1).is_some_and(is_horizontal_space)
    {
        Some(marker_end + 1)
    } else {
        None
    }
}

fn inline_code_end(bytes: &[u8], mut cursor: usize, delimiter_length: usize) -> Option<usize> {
    while cursor < bytes.len() {
        if bytes[cursor] == b'\n' {
            let (line_end, _) = line_bounds(bytes, cursor + 1);
            let next_line = bytes[cursor + 1..line_end]
                .strip_suffix(b"\r")
                .unwrap_or(&bytes[cursor + 1..line_end]);
            if next_line.iter().all(is_horizontal_space) {
                return None;
            }
            cursor += 1;
            continue;
        }

        if bytes[cursor] == b'`' {
            let run_length = backtick_run_length(bytes, cursor);
            if run_length == delimiter_length {
                return Some(cursor + run_length);
            }
            cursor += run_length;
            continue;
        }
        cursor += 1;
    }
    None
}

fn backtick_run_length(bytes: &[u8], start: usize) -> usize {
    bytes[start..]
        .iter()
        .take_while(|byte| **byte == b'`')
        .count()
}

fn is_escaped(bytes: &[u8], cursor: usize) -> bool {
    let mut before = cursor;
    while before > 0 && bytes[before - 1] == b'\\' {
        before -= 1;
    }
    (cursor - before) % 2 == 1
}

fn card_link_tag_end(bytes: &[u8], start: usize) -> Option<usize> {
    let mut cursor = start;
    let mut quote = None;
    let mut escaped = false;
    let mut expression_depth = 0_usize;
    while cursor < bytes.len() {
        let byte = bytes[cursor];
        if let Some(active_quote) = quote {
            if escaped {
                escaped = false;
            } else if byte == b'\\' {
                escaped = true;
            } else if byte == active_quote {
                quote = None;
            }
        } else {
            match byte {
                b'\'' | b'"' | b'`' => quote = Some(byte),
                b'{' => expression_depth += 1,
                b'}' => expression_depth = expression_depth.saturating_sub(1),
                b'>' if expression_depth == 0 => return Some(cursor),
                _ => {}
            }
        }
        cursor += 1;
    }
    None
}

fn add_card_link(attributes: &str, links: &mut Vec<CardLink>, seen: &mut HashMap<String, usize>) {
    match quoted_attribute(attributes, "href") {
        Some(href) if !href.is_empty() && is_http_url(&href) => {
            let index = *seen.entry(href.clone()).or_insert_with(|| {
                links.push(CardLink {
                    href: href.clone(),
                    overrides: CardLinkOverrides::default(),
                });
                links.len() - 1
            });
            let overrides = card_link_overrides(attributes);
            merge_first_value(&mut links[index].overrides.title, overrides.title);
            merge_first_value(
                &mut links[index].overrides.description,
                overrides.description,
            );
            merge_first_value(&mut links[index].overrides.image, overrides.image);
        }
        Some(href) if href.is_empty() => {
            tracing::warn!("CardLink href is empty");
        }
        None => tracing::warn!("CardLink href is missing or not quoted"),
        Some(_) => {}
    }
}
