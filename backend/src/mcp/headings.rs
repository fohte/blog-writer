use pulldown_cmark::{Event, Parser, Tag};
use schemars::JsonSchema;
use serde::Serialize;

#[derive(Debug, Clone, Eq, PartialEq, Serialize, JsonSchema)]
pub(super) struct Heading {
    pub level: u8,
    pub text: String,
    pub from: u32,
    pub to: u32,
    pub children: Vec<Heading>,
}

pub(super) fn derive_headings(markdown: &str) -> Vec<Heading> {
    let mut flat = Vec::new();
    for (event, range) in Parser::new(markdown).into_offset_iter() {
        let Event::Start(Tag::Heading { level, .. }) = event else {
            continue;
        };
        let Some(heading) = heading_from_source(markdown, range, level as u8) else {
            continue;
        };
        flat.push(heading);
    }
    let mut cursor = 0;
    build_heading_tree(&flat, &mut cursor, 0)
}

fn heading_from_source(
    markdown: &str,
    range: std::ops::Range<usize>,
    level: u8,
) -> Option<Heading> {
    let line_start = markdown[..range.start]
        .rfind('\n')
        .map_or(0, |index| index + 1);
    let line_end = markdown[range.start..]
        .find('\n')
        .map_or(markdown.len(), |index| range.start + index);
    let mut line = markdown.get(line_start..line_end)?;
    if let Some(without_carriage_return) = line.strip_suffix('\r') {
        line = without_carriage_return;
    }
    let (atx, marker_offset) = atx_content(line)?;
    let (parsed_level, text) = parse_atx_heading(atx)?;
    if parsed_level != level {
        return None;
    }
    let from = markdown[..line_start + marker_offset]
        .encode_utf16()
        .count() as u32;
    let to = markdown[..line_start + line.len()].encode_utf16().count() as u32;
    Some(Heading {
        level,
        text,
        from,
        to,
        children: Vec::new(),
    })
}

pub(super) fn find_heading(headings: &[Heading], from: u32) -> Option<&Heading> {
    for heading in headings {
        if heading.from == from {
            return Some(heading);
        }
        if let Some(nested) = find_heading(&heading.children, from) {
            return Some(nested);
        }
    }
    None
}

fn build_heading_tree(flat: &[Heading], cursor: &mut usize, parent_level: u8) -> Vec<Heading> {
    let mut result = Vec::new();
    while let Some(heading) = flat.get(*cursor) {
        if heading.level <= parent_level {
            break;
        }
        let mut heading = heading.clone();
        *cursor += 1;
        heading.children = build_heading_tree(flat, cursor, heading.level);
        result.push(heading);
    }
    result
}

fn atx_content(mut line: &str) -> Option<(&str, usize)> {
    let mut offset = 0;
    loop {
        let indentation = line
            .chars()
            .take_while(|character| *character == ' ')
            .count();
        if indentation > 3 {
            return None;
        }
        line = &line[indentation..];
        offset += indentation;

        if let Some(after_quote) = line.strip_prefix('>') {
            line = after_quote;
            offset += 1;
            if line.starts_with(' ') || line.starts_with('\t') {
                line = &line[1..];
                offset += 1;
            }
            continue;
        }

        if let Some(marker_length) = list_marker_length(line) {
            line = &line[marker_length..];
            offset += marker_length;
            continue;
        }

        return line.starts_with('#').then_some((line, offset));
    }
}

fn list_marker_length(line: &str) -> Option<usize> {
    let bytes = line.as_bytes();
    if bytes.len() >= 2 && matches!(bytes[0], b'-' | b'+' | b'*') && bytes[1].is_ascii_whitespace()
    {
        return Some(2);
    }
    let digits = bytes
        .iter()
        .take_while(|byte| byte.is_ascii_digit())
        .count();
    if !(1..=9).contains(&digits)
        || bytes
            .get(digits)
            .copied()
            .is_none_or(|byte| !matches!(byte, b'.' | b')'))
        || !bytes.get(digits + 1).is_some_and(u8::is_ascii_whitespace)
    {
        return None;
    }
    Some(digits + 2)
}

fn parse_atx_heading(line: &str) -> Option<(u8, String)> {
    let indentation = line
        .chars()
        .take_while(|character| *character == ' ')
        .count();
    if indentation > 3 {
        return None;
    }
    let line = &line[indentation..];
    let level = line
        .chars()
        .take_while(|character| *character == '#')
        .count();
    if !(1..=6).contains(&level)
        || line
            .chars()
            .nth(level)
            .is_some_and(|character| character != ' ' && character != '\t')
    {
        return None;
    }
    let mut text = line[level..].trim_matches([' ', '\t']).to_owned();
    let closing_hashes = text
        .chars()
        .rev()
        .take_while(|character| *character == '#')
        .count();
    if closing_hashes > 0 {
        let hash_start = text.len() - closing_hashes;
        if hash_start > 0
            && text[..hash_start]
                .chars()
                .last()
                .is_some_and(|character| character == ' ' || character == '\t')
        {
            text.truncate(hash_start);
            text = text.trim_end_matches([' ', '\t']).to_owned();
        }
    }
    Some((level as u8, text))
}

#[cfg(test)]
mod tests {
    use indoc::indoc;
    use rstest::rstest;

    use super::{Heading, derive_headings};

    #[rstest]
    #[case::closing_hashes_and_hash_in_title(
        indoc! {"
            ## topic ##
            # C#
        "},
        vec![
            heading(2, "topic", 0, 11, vec![]),
            heading(1, "C#", 12, 16, vec![]),
        ],
    )]
    #[case::invalid_markers_are_ignored(
        indoc! {"
            ##title
            ####### invalid
            ### valid
        "},
        vec![heading(3, "valid", 24, 33, vec![])],
    )]
    #[case::container_offsets_and_non_heading_blocks(
        indoc! {"
              ## Indented
            > ## Quote
            - ## List
            <!--
            # Comment
            -->
                # Code
        "},
        vec![
            heading(2, "Indented", 2, 13, vec![]),
            heading(2, "Quote", 16, 24, vec![]),
            heading(2, "List", 27, 34, vec![]),
        ],
    )]
    #[case::fences_and_backtick_info(
        indoc! {"
            ~~~lang
            # hidden tilde
            ~~~~
            ```lang`bad
            # visible
        "},
        vec![heading(1, "visible", 40, 49, vec![])],
    )]
    fn derives_atx_heading_tree(#[case] markdown: &str, #[case] expected: Vec<Heading>) {
        assert_eq!(derive_headings(markdown), expected);
    }

    #[test]
    fn heading_offsets_count_utf16_code_units_and_exclude_crlf() {
        let markdown = indoc! {"
            😀 intro
            ## 東京 😀 ##
        "}
        .replace('\n', "\r\n");

        assert_eq!(
            derive_headings(&markdown),
            vec![heading(2, "東京 😀", 10, 21, vec![])],
        );
    }

    fn heading(level: u8, text: &str, from: u32, to: u32, children: Vec<Heading>) -> Heading {
        Heading {
            level,
            text: text.to_owned(),
            from,
            to,
            children,
        }
    }
}
