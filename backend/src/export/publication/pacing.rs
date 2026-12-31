use std::time::Duration;

pub(super) fn anonymous_poll_interval(
    requests_per_snapshot: usize,
    active_publications: usize,
    minimum: Duration,
) -> Duration {
    if requests_per_snapshot == 0 {
        return minimum;
    }
    let requests_per_hour = 50_u64;
    let requests = (requests_per_snapshot as u64).saturating_mul(active_publications.max(1) as u64);
    let seconds = 3_600_u64
        .saturating_mul(requests)
        .div_ceil(requests_per_hour);
    minimum.max(Duration::from_secs(seconds))
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use rstest::rstest;

    use super::anonymous_poll_interval;

    #[rstest]
    #[case::token_permissions(0, 1, 10, 10)]
    #[case::public_reads(3, 1, 10, 216)]
    #[case::parallel_publications(3, 2, 10, 432)]
    fn paces_public_check_reads_within_the_anonymous_budget(
        #[case] requests_per_snapshot: usize,
        #[case] active_publications: usize,
        #[case] minimum_seconds: u64,
        #[case] expected_seconds: u64,
    ) {
        assert_eq!(
            anonymous_poll_interval(
                requests_per_snapshot,
                active_publications,
                Duration::from_secs(minimum_seconds),
            ),
            Duration::from_secs(expected_seconds)
        );
    }
}
