pub(crate) fn publication_date(value: &str) -> Option<&str> {
    let bytes = value.as_bytes();
    if bytes.len() < 25
        || !bytes.is_ascii()
        || bytes.get(10) != Some(&b'T')
        || bytes.get(13) != Some(&b':')
        || bytes.get(16) != Some(&b':')
        || !valid_date(&bytes[..10])
        || !two_digits(&bytes[11..13], 23)
        || !two_digits(&bytes[14..16], 59)
        || !two_digits(&bytes[17..19], 60)
    {
        return None;
    }

    let zone_start = if bytes.get(19) == Some(&b'.') {
        let mut index = 20;
        while bytes.get(index).is_some_and(u8::is_ascii_digit) {
            index += 1;
        }
        if index == 20 {
            return None;
        }
        index
    } else {
        19
    };
    if bytes.len() != zone_start + 6
        || !matches!(bytes[zone_start], b'+' | b'-')
        || bytes[zone_start + 3] != b':'
        || !two_digits(&bytes[zone_start + 1..zone_start + 3], 23)
        || !two_digits(&bytes[zone_start + 4..zone_start + 6], 59)
    {
        return None;
    }

    value.get(..10)
}

pub(crate) fn set_frontmatter_date(content: &str, value: &str) -> Option<String> {
    let mut lines = content.split_inclusive('\n');
    let opening = lines.next()?;
    if line_content(opening).trim() != "---" {
        return None;
    }

    let mut offset = opening.len();
    let mut closing_start = None;
    let mut date_line = None;
    let mut newline = line_ending(opening);
    for line in lines {
        let text = line_content(line);
        if text.trim() == "---" {
            closing_start = Some(offset);
            break;
        }
        if newline.is_empty() {
            newline = line_ending(line);
        }
        if date_line.is_none() && text.starts_with("date:") {
            date_line = Some((offset, text.len(), line.len()));
        }
        offset += line.len();
    }

    let closing_start = closing_start?;
    if let Some((start, text_len, line_len)) = date_line {
        let line = content.get(start..start + text_len)?;
        let value_start = line
            .strip_prefix("date:")
            .map(str::trim_start)
            .map(|trimmed| line.len() - trimmed.len())?;
        let raw_value = line.get(value_start..)?;
        let separator = if raw_value.is_empty()
            && !line[..value_start]
                .chars()
                .next_back()
                .is_some_and(char::is_whitespace)
        {
            " "
        } else {
            ""
        };
        let trailing_comment_separator = if raw_value.starts_with('#') { " " } else { "" };
        let quote = match raw_value.as_bytes().first() {
            Some(b'\'') => Some('\''),
            Some(b'"') => Some('"'),
            _ => None,
        };
        let replacement = if let Some(quote) = quote {
            let closing_quote = raw_value[1..].find(quote)? + 1;
            format!(
                "{}{}{}{}{}",
                &line[..value_start],
                quote,
                value,
                quote,
                &raw_value[closing_quote + 1..]
            )
        } else {
            let suffix_start = if raw_value.starts_with('#') {
                0
            } else {
                raw_value
                    .char_indices()
                    .find_map(|(index, character)| {
                        (character == '#'
                            && raw_value[..index]
                                .chars()
                                .next_back()
                                .is_some_and(char::is_whitespace))
                        .then(|| {
                            raw_value[..index]
                                .trim_end_matches(char::is_whitespace)
                                .len()
                        })
                    })
                    .unwrap_or_else(|| raw_value.trim_end_matches(char::is_whitespace).len())
            };
            format!(
                "{}{}{}{}{}",
                &line[..value_start],
                separator,
                value,
                trailing_comment_separator,
                &raw_value[suffix_start..]
            )
        };
        let ending = content.get(start + text_len..start + line_len)?;
        let mut result = String::with_capacity(content.len() + value.len());
        result.push_str(&content[..start]);
        result.push_str(&replacement);
        result.push_str(ending);
        result.push_str(&content[start + line_len..]);
        return Some(result);
    }

    if newline.is_empty() {
        newline = "\n";
    }
    let mut result = String::with_capacity(content.len() + value.len() + 7);
    result.push_str(&content[..closing_start]);
    result.push_str("date: ");
    result.push_str(value);
    result.push_str(newline);
    result.push_str(&content[closing_start..]);
    Some(result)
}

pub(crate) fn has_frontmatter(content: &str) -> bool {
    let mut lines = content.split_inclusive('\n');
    let Some(opening) = lines.next() else {
        return false;
    };
    line_content(opening).trim() == "---" && lines.any(|line| line_content(line).trim() == "---")
}

pub(crate) fn frontmatter_date(content: &str) -> Option<String> {
    let mut lines = content.lines();
    if lines.next()?.trim() != "---" {
        return None;
    }

    for line in lines {
        if line.trim() == "---" {
            return None;
        }
        let Some(value) = line.strip_prefix("date:") else {
            continue;
        };
        let value = value.trim();
        if let Some(quote @ ('\'' | '"')) = value.chars().next() {
            let closing_quote = value[1..].find(quote)? + 1;
            let trailing = value[closing_quote + 1..].trim_start();
            if trailing.is_empty() || trailing.starts_with('#') {
                return Some(value[1..closing_quote].to_owned());
            }
        }
        let value_end = value
            .char_indices()
            .find_map(|(index, character)| {
                (character == '#'
                    && value[..index]
                        .chars()
                        .next_back()
                        .is_some_and(char::is_whitespace))
                .then(|| value[..index].trim_end_matches(char::is_whitespace).len())
            })
            .unwrap_or(value.len());
        return Some(value[..value_end].trim_end().to_owned());
    }

    None
}

fn line_content(line: &str) -> &str {
    line.strip_suffix("\r\n")
        .or_else(|| line.strip_suffix('\n'))
        .unwrap_or(line)
}

fn line_ending(line: &str) -> &str {
    if line.ends_with("\r\n") {
        "\r\n"
    } else if line.ends_with('\n') {
        "\n"
    } else {
        ""
    }
}

fn valid_date(bytes: &[u8]) -> bool {
    if bytes.len() != 10
        || !bytes[..4].iter().all(u8::is_ascii_digit)
        || bytes[4] != b'-'
        || !bytes[5..7].iter().all(u8::is_ascii_digit)
        || bytes[7] != b'-'
        || !bytes[8..].iter().all(u8::is_ascii_digit)
    {
        return false;
    }

    let year = number(&bytes[..4]);
    let month = number(&bytes[5..7]);
    let day = number(&bytes[8..10]);
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days_in_month = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    (1..=days_in_month).contains(&day)
}

fn number(bytes: &[u8]) -> u32 {
    bytes.iter().fold(0, |value, digit| {
        value * 10 + u32::from(digit.saturating_sub(b'0'))
    })
}

fn two_digits(bytes: &[u8], maximum: u32) -> bool {
    bytes.len() == 2 && bytes.iter().all(u8::is_ascii_digit) && number(bytes) <= maximum
}

#[cfg(test)]
mod tests {
    use indoc::indoc;
    use rstest::rstest;

    use super::{publication_date, set_frontmatter_date};

    #[rstest]
    #[case::positive_offset("2030-07-11T09:30:00+09:00", Some("2030-07-11"))]
    #[case::negative_offset("2030-07-11T09:30:00-04:30", Some("2030-07-11"))]
    #[case::fractional_seconds("2030-07-11T09:30:00.125+09:00", Some("2030-07-11"))]
    #[case::missing_offset("2030-07-11T09:30:00", None)]
    #[case::invalid_day("2030-02-30T09:30:00+09:00", None)]
    #[case::invalid_hour("2030-07-11T24:30:00+09:00", None)]
    #[case::invalid_offset("2030-07-11T09:30:00+24:00", None)]
    fn extracts_a_valid_publication_date(#[case] value: &str, #[case] expected: Option<&str>) {
        assert_eq!(publication_date(value), expected);
    }

    #[rstest]
    #[case::unquoted(
        indoc! {"
            ---
            title: Entry
            date: 2020-01-01
            ---

            Body
        "},
        indoc! {"
            ---
            title: Entry
            date: 2030-07-11T09:30:00+09:00
            ---

            Body
        "}
    )]
    #[case::double_quoted(
        indoc! {r#"
            ---
            title: Entry
            date: "2020-01-01" # publication date
            ---
            Body
        "#},
        indoc! {r#"
            ---
            title: Entry
            date: "2030-07-11T09:30:00+09:00" # publication date
            ---
            Body
        "#}
    )]
    #[case::unquoted_with_tab_comment(
        indoc! {"
            ---
            title: Entry
            date: 2020-01-01\t# publication date
            ---
            Body
        "},
        indoc! {"
            ---
            title: Entry
            date: 2030-07-11T09:30:00+09:00\t# publication date
            ---
            Body
        "}
    )]
    #[case::missing_date(
        indoc! {"
            ---
            title: Entry
            ---
            Body
        "},
        indoc! {"
            ---
            title: Entry
            date: 2030-07-11T09:30:00+09:00
            ---
            Body
        "}
    )]
    #[case::empty_date(
        indoc! {"
            ---
            title: Entry
            date:
            ---
            Body
        "},
        indoc! {"
            ---
            title: Entry
            date: 2030-07-11T09:30:00+09:00
            ---
            Body
        "}
    )]
    #[case::empty_date_with_comment(
        indoc! {"
            ---
            title: Entry
            date: # publication date
            ---
            Body
        "},
        indoc! {"
            ---
            title: Entry
            date: 2030-07-11T09:30:00+09:00 # publication date
            ---
            Body
        "}
    )]
    fn changes_only_frontmatter_date(#[case] content: &str, #[case] expected: &str) {
        assert_eq!(
            set_frontmatter_date(content, "2030-07-11T09:30:00+09:00"),
            Some(expected.to_owned())
        );
    }

    #[test]
    fn preserves_crlf_when_changing_a_quoted_date() {
        let content = indoc! {"
            ---
            title: Entry
            date: '2020-01-01'
            ---
            Body
        "}
        .replace('\n', "\r\n");
        let expected = content.replace("'2020-01-01'", "'2030-07-11T09:30:00+09:00'");

        assert_eq!(
            set_frontmatter_date(&content, "2030-07-11T09:30:00+09:00"),
            Some(expected)
        );
    }

    #[test]
    fn rejects_content_without_closed_frontmatter() {
        assert_eq!(
            set_frontmatter_date(
                indoc! {"
                    ---
                    title: Entry
                "},
                "2030-07-11T09:30:00+09:00"
            ),
            None
        );
    }
}
