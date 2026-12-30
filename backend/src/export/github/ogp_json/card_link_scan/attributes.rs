use reqwest::Url;

use super::CardLinkOverrides;

pub(super) fn card_link_overrides(attributes: &str) -> CardLinkOverrides {
    CardLinkOverrides {
        title: decoded_non_empty_attribute(attributes, "title"),
        description: decoded_non_empty_attribute(attributes, "description"),
        image: decoded_non_empty_attribute(attributes, "image").and_then(|image| {
            if is_http_url(&image) {
                Some(image)
            } else {
                tracing::warn!(image = %image, "CardLink image is not an absolute HTTP URL");
                None
            }
        }),
    }
}

fn decoded_non_empty_attribute(attributes: &str, name: &str) -> Option<String> {
    quoted_attribute(attributes, name)
        .map(|value| decode_attribute_entities(&value))
        .filter(|value| !value.is_empty())
}

fn decode_attribute_entities(value: &str) -> String {
    value
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

pub(super) fn merge_first_value(target: &mut Option<String>, value: Option<String>) {
    if target.is_none() {
        *target = value;
    }
}

pub(super) fn is_http_url(href: &str) -> bool {
    Url::parse(href).is_ok_and(|url| matches!(url.scheme(), "http" | "https"))
}

pub(super) fn quoted_attribute(attributes: &str, expected_name: &str) -> Option<String> {
    let bytes = attributes.as_bytes();
    let mut cursor = 0;
    while cursor < bytes.len() {
        while cursor < bytes.len() && (bytes[cursor].is_ascii_whitespace() || bytes[cursor] == b'/')
        {
            cursor += 1;
        }
        let name_start = cursor;
        while cursor < bytes.len()
            && !bytes[cursor].is_ascii_whitespace()
            && !matches!(bytes[cursor], b'=' | b'/' | b'>')
        {
            cursor += 1;
        }
        if name_start == cursor {
            cursor += 1;
            continue;
        }
        let name = &attributes[name_start..cursor];
        while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if cursor >= bytes.len() || bytes[cursor] != b'=' {
            continue;
        }
        cursor += 1;
        while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if cursor >= bytes.len() || !matches!(bytes[cursor], b'\'' | b'"') {
            continue;
        }
        let quote = bytes[cursor];
        cursor += 1;
        let value_start = cursor;
        let value_end = quoted_value_end(bytes, cursor, quote)?;
        if name == expected_name {
            return Some(attributes[value_start..value_end].to_owned());
        }
        cursor = value_end + 1;
    }
    None
}

fn quoted_value_end(bytes: &[u8], mut cursor: usize, quote: u8) -> Option<usize> {
    while cursor < bytes.len() {
        if bytes[cursor] == b'\\' {
            cursor += 2;
        } else if bytes[cursor] == quote {
            return Some(cursor);
        } else {
            cursor += 1;
        }
    }
    None
}
