use super::{CardLink, CardLinkOverrides};

pub(in crate::export::github::ogp_json) fn card_link(
    href: &str,
    title: Option<&str>,
    description: Option<&str>,
    image: Option<&str>,
) -> CardLink {
    CardLink {
        href: href.to_owned(),
        overrides: CardLinkOverrides {
            title: title.map(str::to_owned),
            description: description.map(str::to_owned),
            image: image.map(str::to_owned),
        },
    }
}
