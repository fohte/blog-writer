pub(super) fn format_iso_8601(millis: i64) -> String {
    let seconds = millis.div_euclid(1_000);
    let days = seconds.div_euclid(86_400);
    let day_seconds = seconds.rem_euclid(86_400);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 }.div_euclid(146_097);
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let mut year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = month_prime + if month_prime < 10 { 3 } else { -9 };
    year += i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        day_seconds / 3_600,
        day_seconds % 3_600 / 60,
        day_seconds % 60,
        millis.rem_euclid(1_000)
    )
}

#[cfg(test)]
mod tests {
    use rstest::rstest;

    use super::format_iso_8601;

    #[rstest]
    #[case::unix_epoch(0, "1970-01-01T00:00:00.000Z")]
    #[case::leap_day(1_709_164_800_000, "2024-02-29T00:00:00.000Z")]
    #[case::year_end(1_735_689_599_999, "2024-12-31T23:59:59.999Z")]
    #[case::millisecond_padding(1_709_164_800_007, "2024-02-29T00:00:00.007Z")]
    fn formats_milliseconds_as_iso_8601(#[case] millis: i64, #[case] expected: &str) {
        assert_eq!(format_iso_8601(millis), expected);
    }
}
