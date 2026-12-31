use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::{Response, StatusCode};

pub(super) fn is_rate_limited(response: &Response) -> bool {
    response.status() == StatusCode::TOO_MANY_REQUESTS
        || (response.status() == StatusCode::FORBIDDEN
            && response
                .headers()
                .get("x-ratelimit-remaining")
                .is_some_and(|remaining| remaining == "0"))
}

pub(super) fn rate_limit_delay(response: &Response) -> Duration {
    if let Some(seconds) = response
        .headers()
        .get("retry-after")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok())
    {
        return Duration::from_secs(seconds.max(1));
    }
    if let Some(seconds) = response
        .headers()
        .get("x-ratelimit-reset")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok())
    {
        let reset_at = UNIX_EPOCH + Duration::from_secs(seconds);
        return reset_at
            .duration_since(SystemTime::now())
            .unwrap_or_default()
            .max(Duration::from_secs(1));
    }
    Duration::from_secs(60)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use rstest::rstest;
    use wiremock::{Mock, MockServer, ResponseTemplate, matchers::method};

    use super::{is_rate_limited, rate_limit_delay};

    #[rstest]
    #[case::retry_after(429, Some(("retry-after", "7")), true, 7)]
    #[case::primary_rate_limit(403, Some(("x-ratelimit-remaining", "0")), true, 60)]
    #[case::past_reset(429, Some(("x-ratelimit-reset", "1")), true, 1)]
    #[case::headerless_too_many_requests(429, None, true, 60)]
    #[case::other_forbidden(403, None, false, 60)]
    #[tokio::test]
    async fn interprets_rate_limit_responses(
        #[case] status: u16,
        #[case] header: Option<(&str, &str)>,
        #[case] expected_rate_limited: bool,
        #[case] expected_seconds: u64,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        let server = MockServer::start().await;
        let mut response = ResponseTemplate::new(status);
        if let Some((name, value)) = header {
            response = response.insert_header(name, value);
        }
        Mock::given(method("GET"))
            .respond_with(response)
            .mount(&server)
            .await;

        let response = reqwest::Client::new().get(server.uri()).send().await?;
        assert_eq!(
            (is_rate_limited(&response), rate_limit_delay(&response)),
            (expected_rate_limited, Duration::from_secs(expected_seconds))
        );
        Ok(())
    }
}
