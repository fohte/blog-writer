use std::sync::{Arc, Mutex};

use indoc::indoc;
use rstest::rstest;

use super::test_support::card_link;
use super::{CardLink, card_links};

#[derive(Clone, Default)]
struct LogBuffer(Arc<Mutex<Vec<u8>>>);

impl std::io::Write for LogBuffer {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl<'writer> tracing_subscriber::fmt::MakeWriter<'writer> for LogBuffer {
    type Writer = Self;

    fn make_writer(&'writer self) -> Self::Writer {
        self.clone()
    }
}

impl LogBuffer {
    fn contents(&self) -> String {
        String::from_utf8(
            self.0
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .clone(),
        )
        .unwrap()
    }
}
#[rstest]
#[case::double_quoted(
    "<CardLink href=\"https://example.test/guide\" />",
    vec![card_link("https://example.test/guide", None, None, None)]
)]
#[case::single_quoted(
    "<CardLink href='https://example.test/guide' />",
    vec![card_link("https://example.test/guide", None, None, None)]
)]
#[case::attribute_order(
    "<CardLink title=\"Guide\" href=\"https://example.test/guide\" />",
    vec![card_link("https://example.test/guide", Some("Guide"), None, None)]
)]
#[case::multiline_tag(
    indoc! {r#"
        <CardLink
            title="Guide"
            href="https://example.test/guide"
        />
    "#},
    vec![card_link("https://example.test/guide", Some("Guide"), None, None)]
)]
#[case::backslash_in_attribute_does_not_escape_quote(
    r#"<CardLink href="https://example.test/guide" title="C:\" /><CardLink href="https://example.test/next" title="Next" />"#,
    vec![
        card_link("https://example.test/guide", Some("C:\\"), None, None),
        card_link("https://example.test/next", Some("Next"), None, None),
    ]
)]
#[case::duplicate_hrefs(
    "<CardLink href=\"https://example.test/guide\" /><CardLink href='https://example.test/guide' />",
    vec![card_link("https://example.test/guide", None, None, None)]
)]
#[case::card_link_prefix_is_not_a_tag(
    "<CardLinkFoo href=\"https://example.test/guide\" />",
    vec![]
)]
#[case::jsx_expression_is_not_quoted(
    "<CardLink href={\"https://example.test/guide\"} />",
    vec![]
)]
#[case::relative_href_is_ignored("<CardLink href=\"/guide\" />", vec![])]
#[case::mailto_href_is_ignored("<CardLink href=\"mailto:reader@example.test\" />", vec![])]
#[case::decodes_one_layer_of_entities(
    "<CardLink href=\"https://example.test/a&amp;b\" title=\"A &quot;quote&quot; &amp; B\" description=\"&lt;first&gt; &apos;second&apos; &#39;third&#39;\" image=\"https://example.test/image.png?first=a&amp;second=b\" />",
    vec![card_link(
        "https://example.test/a&amp;b",
        Some("A \"quote\" & B"),
        Some("<first> 'second' 'third'"),
        Some("https://example.test/image.png?first=a&second=b"),
    )]
)]
#[case::does_not_decode_entities_twice(
    "<CardLink href=\"https://example.test/guide\" title=\"&amp;quot;\" description=\"&amp;lt;\" />",
    vec![card_link(
        "https://example.test/guide",
        Some("&quot;"),
        Some("&lt;"),
        None,
    )]
)]
#[case::fence_after_tag_only_line_is_ignored(
    indoc! {r#"
        <CardLink href="https://example.test/before" title="Visible" />
        ```mdx
        <CardLink href="https://example.test/fenced" title="Hidden" />
        ```
        <CardLink href="https://example.test/after" title="After" />
    "#},
    vec![
        card_link("https://example.test/before", Some("Visible"), None, None),
        card_link("https://example.test/after", Some("After"), None, None),
    ]
)]
#[case::inline_code_on_next_line_is_ignored(
    indoc! {r#"
        <CardLink href="https://example.test/before" title="Before" />
        `<CardLink href="https://example.test/inline" title="Hidden" />`
        <CardLink href="https://example.test/after" title="After" />
    "#},
    vec![
        card_link("https://example.test/before", Some("Before"), None, None),
        card_link("https://example.test/after", Some("After"), None, None),
    ]
)]
#[case::code_inside_note_and_details_is_ignored(
    indoc! {r#"
        <Note>
        ```mdx
        <CardLink href="https://example.test/note-fenced" title="Hidden" />
        ```
        </Note>
        <details>
        `<CardLink href="https://example.test/details-inline" title="Hidden" />`
        </details>
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::indented_fence_inside_jsx_is_ignored(
    indoc! {r#"
        <Note>
            ~~~mdx
            <CardLink href="https://example.test/fenced" title="Hidden" />
            ~~~
        </Note>
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::quoted_and_list_fences_are_ignored(
    indoc! {r#"
        > ```mdx
        > <CardLink href="https://example.test/quoted" title="Hidden" />
        > ```
        - ```mdx
          <CardLink href="https://example.test/list" title="Hidden" />
          ```
        1. ~~~mdx
           <CardLink href="https://example.test/ordered-list" title="Hidden" />
           ~~~
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::shorter_fence_does_not_close_tilde_fence(
    indoc! {r#"
        ~~~mdx
        <CardLink href="https://example.test/first-hidden" />
        ~~
        <CardLink href="https://example.test/second-hidden" />
        ~~~~
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::different_fence_marker_does_not_close_block(
    indoc! {r#"
        ```mdx
        <CardLink href="https://example.test/first-hidden" />
        ~~~
        <CardLink href="https://example.test/second-hidden" />
        ```
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::fence_in_another_quote_or_list_does_not_close_block(
    indoc! {r#"
        ```mdx
        <CardLink href="https://example.test/first-hidden" />
        > ```
        <CardLink href="https://example.test/second-hidden" />
        - ```
        <CardLink href="https://example.test/third-hidden" />
        ```
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::text_after_fence_run_does_not_close_block(
    indoc! {r#"
        ~~~mdx
        <CardLink href="https://example.test/first-hidden" />
        ~~~not-a-closer
        <CardLink href="https://example.test/second-hidden" />
        ~~~
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::backtick_in_fence_info_does_not_open_block(
    indoc! {r#"
        ```md`x
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::unclosed_fence_hides_rest_of_article(
    indoc! {r#"
        <CardLink href="https://example.test/visible" title="Visible" />
        ```mdx
        <CardLink href="https://example.test/hidden" title="Hidden" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::mdx_comments_are_ignored(
    indoc! {r#"
        {/*
        <CardLink href="https://example.test/commented" title="Hidden" />
        */}
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::backticks_in_card_link_attribute_do_not_start_code(
    "<CardLink href=\"https://example.test/expression\" title={`x`} /><CardLink href=\"https://example.test/visible\" title=\"Visible\" />",
    vec![
        card_link("https://example.test/expression", None, None, None),
        card_link("https://example.test/visible", Some("Visible"), None, None),
    ]
)]
#[case::greater_than_inside_jsx_expression_does_not_close_tag(
    "<CardLink onClick={() => open()} href=\"https://example.test/guide\" />",
    vec![card_link("https://example.test/guide", None, None, None)]
)]
#[case::escaped_quote_in_jsx_expression_does_not_end_tag(
    r#"<CardLink href="https://example.test/guide" title={'It\'s here'} /><CardLink href="https://example.test/next" title="Next" />"#,
    vec![
        card_link("https://example.test/guide", None, None, None),
        card_link("https://example.test/next", Some("Next"), None, None),
    ]
)]
#[case::escaped_backtick_does_not_start_code(
    r#"\`<CardLink href="https://example.test/visible" title="Visible" />"#,
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::multiline_code_span_requires_exact_delimiter_length(
    indoc! {r#"
        ``<CardLink href="https://example.test/hidden" title="Hidden" />
        `<CardLink href="https://example.test/also-hidden" />` ``
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::backslash_before_inline_closer_is_code_content(
    indoc! {r#"
        `<CardLink href="https://example.test/hidden" />\`
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::unclosed_inline_code_is_not_ignored(
    "`<CardLink href=\"https://example.test/visible\" title=\"Visible\" />",
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::inline_code_does_not_cross_a_blank_line(
    indoc! {r#"
        `an unclosed span

        See <CardLink href="https://example.test/visible" title="Visible" />
        `
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::inline_code_does_not_cross_list_items(
    indoc! {r#"
        - a ` mark
        - <CardLink href="https://example.test/visible" title="Visible" />
        - another ` mark
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::inline_code_does_not_cross_a_heading(
    indoc! {r#"
        a ` mark
        # Heading
        <CardLink href="https://example.test/visible" title="Visible" />
        another ` mark
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::dangling_backtick_in_heading_does_not_pair_with_inline_code(
    indoc! {r#"
        # Heading `
        `<CardLink href="https://example.test/hidden" />`
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::blockquote_empty_line_ends_inline_code_search(
    indoc! {r#"
        > dangling `
        >
        > `<CardLink href="https://example.test/hidden" />`
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::inline_code_does_not_cross_a_fence_start(
    indoc! {r#"
        a ` mark
        ```sh
        echo `date`
        ```

        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::unclosed_quote_fence_ends_at_quote_boundary(
    indoc! {r#"
        > ```
        > <CardLink href="https://example.test/hidden" />
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::unclosed_list_fence_ends_at_list_boundary(
    indoc! {r#"
        - ```
          <CardLink href="https://example.test/hidden" />
        <CardLink href="https://example.test/visible" title="Visible" />
    "#},
    vec![card_link(
        "https://example.test/visible",
        Some("Visible"),
        None,
        None,
    )]
)]
#[case::duplicate_hrefs_choose_first_non_empty_value_per_field(
    "<CardLink href=\"https://example.test/guide\" title=\"\" description=\"First description\" image=\"/relative.png\" /><CardLink href=\"https://example.test/guide\" title=\"First title\" description=\"Second description\" image=\"https://example.test/first.png\" /><CardLink href=\"https://example.test/guide\" title=\"Later title\" image=\"https://example.test/later.png\" />",
    vec![card_link(
        "https://example.test/guide",
        Some("First title"),
        Some("First description"),
        Some("https://example.test/first.png"),
    )]
)]
fn extracts_distinct_card_links_and_overrides(
    #[case] content: &str,
    #[case] expected: Vec<CardLink>,
) {
    assert_eq!(card_links(content), expected);
}

#[rstest]
#[case::lf(false)]
#[case::crlf(true)]
fn handles_fences_and_inline_code_boundaries_with_line_endings(#[case] crlf: bool) {
    let line_ending = if crlf { "\r\n" } else { "\n" };
    let content = indoc! {r#"
        ```mdx
        <CardLink href="https://example.test/fenced" />
        ```
        `unclosed span

        See <CardLink href="https://example.test/visible" title="Visible" />
        `
    "#}
    .replace('\n', line_ending);

    assert_eq!(
        card_links(&content),
        vec![card_link(
            "https://example.test/visible",
            Some("Visible"),
            None,
            None,
        )]
    );
}

#[test]
fn ignores_invalid_image_overrides_and_logs_a_warning() {
    // A second live dispatcher keeps tracing-core from caching this callsite's interest from the current thread alone.
    let _second_dispatcher = tracing::Dispatch::new(tracing::subscriber::NoSubscriber::default());
    let logs = LogBuffer::default();
    let subscriber = tracing_subscriber::fmt()
        .with_writer(logs.clone())
        .without_time()
        .with_ansi(false)
        .with_level(false)
        .with_target(false)
        .finish();
    let links = tracing::subscriber::with_default(subscriber, || {
        card_links(
            "<CardLink href=\"https://example.test/guide\" title=\"Visible\" image=\"/relative.png\" />",
        )
    });

    assert_eq!(
        (links, logs.contents()),
        (
            vec![card_link(
                "https://example.test/guide",
                Some("Visible"),
                None,
                None
            )],
            indoc! {"
                CardLink image is not an absolute HTTP URL image=/relative.png
            "}
            .to_owned(),
        )
    );
}
