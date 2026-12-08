use schemars::JsonSchema;
use serde::Serialize;

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(super) struct Heading {
    pub level: u8,
    pub text: String,
    pub from: u32,
    pub to: u32,
    pub children: Vec<Heading>,
}

pub(super) fn derive_headings(markdown: &str) -> Vec<Heading> {
    let mut flat = Vec::new();
    let mut offset = 0_u32;
    let mut fence: Option<(char, usize)> = None;
    for line in markdown.split_inclusive('\n') {
        let content = line.trim_end_matches('\n').trim_end_matches('\r');
        if let Some((character, minimum)) = fence {
            if is_closing_fence(content, character, minimum) {
                fence = None;
            }
        } else if let Some((character, count)) = opening_fence(content) {
            fence = Some((character, count));
        } else if let Some((level, text)) = parse_atx_heading(content) {
            let line_length = content.encode_utf16().count() as u32;
            flat.push(Heading {
                level,
                text,
                from: offset,
                to: offset + line_length,
                children: Vec::new(),
            });
        }
        offset += line.encode_utf16().count() as u32;
    }
    let mut cursor = 0;
    build_heading_tree(&flat, &mut cursor, 0)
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

fn opening_fence(line: &str) -> Option<(char, usize)> {
    let indentation = line
        .chars()
        .take_while(|character| *character == ' ')
        .count();
    if indentation > 3 {
        return None;
    }
    let line = &line[indentation..];
    let character = line.chars().next()?;
    if character != '`' && character != '~' {
        return None;
    }
    let count = line
        .chars()
        .take_while(|candidate| *candidate == character)
        .count();
    (count >= 3).then_some((character, count))
}

fn is_closing_fence(line: &str, character: char, minimum: usize) -> bool {
    let indentation = line
        .chars()
        .take_while(|candidate| *candidate == ' ')
        .count();
    if indentation > 3 {
        return false;
    }
    let line = &line[indentation..];
    let count = line
        .chars()
        .take_while(|candidate| *candidate == character)
        .count();
    count >= minimum && line.chars().skip(count).all(char::is_whitespace)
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
