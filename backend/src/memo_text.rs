pub(crate) fn split_title_and_content(text: &str) -> (String, String) {
    let (first_line, remaining) = match text.split_once('\n') {
        Some((first_line, remaining)) => (
            first_line.strip_suffix('\r').unwrap_or(first_line),
            Some(remaining),
        ),
        None => (text, None),
    };

    if first_line.trim().is_empty() || first_line.chars().count() > 60 {
        return (String::new(), text.to_owned());
    }

    let content = remaining.map_or("", trim_leading_empty_lines);
    (first_line.to_owned(), content.to_owned())
}

fn trim_leading_empty_lines(mut content: &str) -> &str {
    loop {
        if content.is_empty() {
            return content;
        }

        let (line, remaining) = match content.split_once('\n') {
            Some((line, remaining)) => (line, Some(remaining)),
            None => (content, None),
        };
        if !line.strip_suffix('\r').unwrap_or(line).trim().is_empty() {
            return content;
        }
        match remaining {
            Some(remaining) => content = remaining,
            None => return "",
        }
    }
}

#[cfg(test)]
mod tests {
    use indoc::indoc;
    use rstest::rstest;

    use super::split_title_and_content;

    #[rstest]
    #[case::short_title_and_leading_blank_lines(
        indoc! {"
            Memo


            body"}.to_owned(),
        "Memo".to_owned(),
        "body".to_owned(),
    )]
    #[case::unicode_and_emoji(
        indoc! {"
            題😀

            本文🪁"}.to_owned(),
        "題😀".to_owned(),
        "本文🪁".to_owned(),
    )]
    #[case::crlf_blank_line(
        format!("Memo{}{}{}{}body", '\r', '\n', '\r', '\n'),
        "Memo".to_owned(),
        "body".to_owned(),
    )]
    #[case::exact_limit(
        format!("{}{}body", "a".repeat(60), char::from(10)),
        "a".repeat(60),
        "body",
    )]
    #[case::over_limit_preserves_the_full_text(
        format!("{}{}body", "a".repeat(61), char::from(10)),
        String::new(),
        format!("{}{}body", "a".repeat(61), char::from(10)),
    )]
    #[case::whitespace_only_first_line_preserves_the_full_text(
        format!(" \t{}body", char::from(10)),
        String::new(),
        format!(" \t{}body", char::from(10)),
    )]
    #[case::empty_first_line_preserves_the_full_text(
        format!("{}body", char::from(10)),
        String::new(),
        format!("{}body", char::from(10)),
    )]
    fn splits_legacy_text(
        #[case] input: String,
        #[case] expected_title: String,
        #[case] expected_content: String,
    ) {
        assert_eq!(
            split_title_and_content(&input),
            (expected_title, expected_content),
        );
    }
}
