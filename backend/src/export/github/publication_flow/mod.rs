mod checks;
mod compare;
mod merge;
mod prepare;
mod reflect;

use serde::Deserialize;

use super::{ExportError, ExportService, PullResponse};

pub(crate) use checks::CheckSnapshot;
pub(crate) use compare::ChangeValidation;
pub(crate) use merge::{MergeRequestResult, MergeResult};
pub(crate) use reflect::{ReflectionError, ReflectionResult};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PublicationPull {
    pub number: u64,
    pub html_url: String,
    pub head_oid: String,
    pub open: bool,
    pub merged: bool,
    pub conflict: bool,
}

#[derive(Debug, Deserialize)]
pub(super) struct CheckSuiteList {
    pub total_count: usize,
    pub check_suites: Vec<CheckSuite>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub(super) struct CheckSuite {
    pub id: u64,
    #[serde(default)]
    pub latest_check_runs_count: usize,
    pub status: String,
    pub conclusion: Option<String>,
    pub app: CheckApp,
    pub url: String,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub(super) struct CheckApp {
    pub slug: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct CheckRunList {
    pub total_count: usize,
    pub check_runs: Vec<CheckRun>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub(super) struct CheckRun {
    pub name: String,
    pub html_url: Option<String>,
    pub details_url: Option<String>,
    pub status: String,
    pub conclusion: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CompareResponse {
    pub status: String,
    pub merge_base_commit: CompareCommit,
    pub files: Vec<ChangedFile>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CompareCommit {
    pub sha: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct ChangedFile {
    pub filename: String,
    pub previous_filename: Option<String>,
}

impl ExportService {
    pub(crate) async fn publication_pull(
        &self,
        owner: &str,
        repo: &str,
        pull_number: u64,
    ) -> Result<PublicationPull, ExportError> {
        let token = self.exchange_token(owner, repo).await?;
        let number = pull_number.to_string();
        let url = self.github_url(owner, repo, &["pulls", &number])?;
        let response = self
            .send_github(self.github_request(reqwest::Method::GET, url, &token))
            .await?;
        let response = super::successful_response(response).await?;
        let pull = response
            .json::<PullResponse>()
            .await
            .map_err(|_| ExportError::InvalidResponse)?;
        let head_oid = pull
            .head
            .as_ref()
            .map(|head| head.sha.clone())
            .ok_or(ExportError::InvalidResponse)?;
        let merged = pull.merged_at.is_some();

        Ok(PublicationPull {
            number: pull.number,
            html_url: pull.html_url,
            head_oid,
            open: pull.state == "open",
            merged,
            conflict: pull.mergeable == Some(false)
                || pull.mergeable_state.as_deref() == Some("dirty"),
        })
    }
}

#[cfg(test)]
mod tests {
    use std::{
        error::Error,
        fs,
        sync::atomic::{AtomicUsize, Ordering},
        sync::{Arc, Mutex},
    };

    use axum::{
        body::{Body, to_bytes},
        http::Request,
    };
    use base64::{Engine, engine::general_purpose::STANDARD};
    use indoc::indoc;
    use rstest::rstest;
    use serde_json::json;
    use tower::ServiceExt;
    use wiremock::{
        Mock, MockServer, Request as MockRequest, ResponseTemplate,
        matchers::{body_json, method, path, query_param},
    };
    use yrs::{Doc, Map, MapPrelim, ReadTxn, StateVector, Transact};

    use crate::{
        app::{self, AppState},
        config::{ExportConfig, ExportDestination, ExportFormat},
        db,
        export::{
            ExportError, ExportService,
            publication::{
                PublicationService,
                state::{PublicationProgress, PublicationStage, PublicationStatus},
            },
        },
        host_origin::HostOriginPolicy,
        sync::SyncService,
    };

    use super::{
        ChangeValidation, CheckSnapshot, MergeRequestResult, MergeResult, ReflectionResult,
    };

    const ARTICLE_ID: &str = "article-example";
    const ARTICLE_PATH: &str = "posts/example-article.mdx";
    const ARTICLE_CONTENT: &str = indoc! {"
        ---
        title: Example
        ---

        Body
    "};

    type TestResult<T = ()> = Result<T, Box<dyn Error + Send + Sync>>;

    struct Fixture {
        _github: MockServer,
        _octo_sts: MockServer,
        _token_file: tempfile::NamedTempFile,
        export: ExportService,
        sync: SyncService,
        branch_head: Arc<Mutex<String>>,
        article_reads: Arc<AtomicUsize>,
    }

    async fn fixture(article_sha: &str) -> TestResult<Fixture> {
        fixture_with_article(article_sha, ARTICLE_CONTENT, json!([])).await
    }

    async fn fixture_with_article(
        article_sha: &str,
        article_content: &str,
        changed_files: serde_json::Value,
    ) -> TestResult<Fixture> {
        fixture_with_article_at(
            destination(),
            "head-sha",
            true,
            Some((ARTICLE_PATH, article_sha, article_content)),
            changed_files,
        )
        .await
    }

    async fn fixture_with_article_at(
        destination: ExportDestination,
        head_oid: &str,
        open_pull: bool,
        article: Option<(&str, &str, &str)>,
        changed_files: serde_json::Value,
    ) -> TestResult<Fixture> {
        let github = MockServer::start().await;
        let octo_sts = MockServer::start().await;
        let token_file = tempfile::NamedTempFile::new()?;
        fs::write(token_file.path(), "service-account-token\n")?;
        Mock::given(method("GET"))
            .and(path("/sts/exchange"))
            .and(query_param("scope", "writer/notes"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"token":"test-token"})))
            .mount(&octo_sts)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls"))
            .and(query_param("state", "closed"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([])))
            .mount(&github)
            .await;
        let open_pulls = if open_pull {
            json!([{
                "html_url":"https://example.test/pull/7",
                "number":7,
                "state":"open",
                "head":{"sha":head_oid}
            }])
        } else {
            json!([])
        };
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls"))
            .and(query_param("state", "open"))
            .respond_with(ResponseTemplate::new(200).set_body_json(open_pulls))
            .mount(&github)
            .await;
        let branch_head = Arc::new(Mutex::new(head_oid.to_owned()));
        let response_head = Arc::clone(&branch_head);
        Mock::given(method("GET"))
            .and(path(
                "/repos/writer/notes/git/ref/heads/blog-writer/article-example",
            ))
            .respond_with(move |_request: &MockRequest| {
                let sha = response_head
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .clone();
                ResponseTemplate::new(200).set_body_json(json!({"object":{"sha":sha}}))
            })
            .mount(&github)
            .await;
        let compare_path = format!("/repos/writer/notes/compare/main...{head_oid}");
        Mock::given(method("GET"))
            .and(path(compare_path))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "files":changed_files
            })))
            .mount(&github)
            .await;
        let article_reads = Arc::new(AtomicUsize::new(0));
        if let Some((article_path, article_sha, article_content)) = article {
            let read_count = Arc::clone(&article_reads);
            let article_sha = article_sha.to_owned();
            let article_content = article_content.to_owned();
            Mock::given(method("GET"))
                .and(path(format!("/repos/writer/notes/contents/{article_path}")))
                .respond_with(move |_request: &MockRequest| {
                    read_count.fetch_add(1, Ordering::SeqCst);
                    ResponseTemplate::new(200).set_body_json(json!({
                        "content":STANDARD.encode(&article_content),
                        "sha":article_sha,
                        "encoding":"base64"
                    }))
                })
                .mount(&github)
                .await;
        }

        let export = ExportService::with_github_api_url(
            ExportConfig {
                destinations: vec![destination],
                octo_sts_url: octo_sts.uri(),
                octo_sts_identity: "writer-export".to_owned(),
                octo_sts_sa_token_path: token_file.path().to_path_buf(),
                images: None,
            },
            github.uri(),
        )?;
        let pool = db::initialize(Some("sqlite::memory:")).await?;
        let sync = SyncService::new(pool)?;
        seed_article_index(&sync).await?;

        Ok(Fixture {
            _github: github,
            _octo_sts: octo_sts,
            _token_file: token_file,
            export,
            sync,
            branch_head,
            article_reads,
        })
    }

    fn destination() -> ExportDestination {
        ExportDestination {
            id: "site-example".to_owned(),
            repository: "writer/notes".to_owned(),
            base_branch: "main".to_owned(),
            path_template: "posts/{slug}.mdx".to_owned(),
            article_url_template: None,
            format: ExportFormat::Mdx,
            frontmatter_template: String::new(),
            frontmatter_fields: Vec::new(),
            ogp_json_path: None,
            generated_paths: Vec::new(),
        }
    }

    fn publication_progress(content: &str) -> PublicationProgress {
        PublicationProgress {
            destination_id: "site-example".to_owned(),
            pull_number: 7,
            pull_url: "https://example.test/pull/7".to_owned(),
            slug: "example-article".to_owned(),
            date_to_apply: Some("2030-07-11T09:30:00+09:00".to_owned()),
            path: ARTICLE_PATH.to_owned(),
            article_paths: vec![ARTICLE_PATH.to_owned()],
            is_update: false,
            source_sha: "article-sha".to_owned(),
            desired_content_sha256: super::prepare::content_sha256(content),
            started_at: 1,
            confirmed_commit: None,
            status: PublicationStatus::Running,
            stage: PublicationStage::Reflection,
            checks_done: 0,
            checks_total: 0,
            waiting_for_generated_commits: false,
            failure: None,
        }
    }

    #[tokio::test]
    async fn deletes_extra_article_candidates_when_the_target_is_already_reflected() -> TestResult {
        let expected_content = crate::export::publication::frontmatter::set_frontmatter_date(
            ARTICLE_CONTENT,
            "2030-07-11T09:30:00+09:00",
        )
        .ok_or("article frontmatter was not updated")?;
        let fixture = fixture_with_article(
            "article-sha",
            &expected_content,
            json!([
                {"filename":ARTICLE_PATH,"status":"added"},
                {"filename":"posts/extra-article.mdx","status":"added"}
            ]),
        )
        .await?;
        Mock::given(method("POST"))
            .and(path("/graphql"))
            .and(body_json(json!({
                "query":"mutation CreateCommitOnBranch($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }",
                "variables":{"input":{
                    "branch":{
                        "repositoryNameWithOwner":"writer/notes",
                        "branchName":"blog-writer/article-example"
                    },
                    "expectedHeadOid":"head-sha",
                    "fileChanges":{
                        "additions":[],
                        "deletions":[{"path":"posts/extra-article.mdx"}]
                    },
                    "message":{"headline":"Publish posts/example-article.mdx","body":""}
                }}
            })))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "data":{"createCommitOnBranch":{"commit":{"oid":"confirmed-sha"}}}
            })))
            .expect(1)
            .mount(&fixture._github)
            .await;
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;

        let result = fixture
            .export
            .reflect_publication(
                destination,
                ARTICLE_ID,
                &publication_progress(&expected_content),
            )
            .await?;

        assert_eq!(
            result,
            ReflectionResult::Committed("confirmed-sha".to_owned())
        );
        fixture._github.verify().await;
        Ok(())
    }

    #[tokio::test]
    async fn skips_a_commit_when_the_target_is_already_reflected_without_extra_candidates()
    -> TestResult {
        let expected_content = crate::export::publication::frontmatter::set_frontmatter_date(
            ARTICLE_CONTENT,
            "2030-07-11T09:30:00+09:00",
        )
        .ok_or("article frontmatter was not updated")?;
        let fixture = fixture_with_article(
            "article-sha",
            &expected_content,
            json!([{"filename":ARTICLE_PATH,"status":"added"}]),
        )
        .await?;
        let commit_attempts = Arc::new(AtomicUsize::new(0));
        let attempted = Arc::clone(&commit_attempts);
        Mock::given(method("POST"))
            .and(path("/graphql"))
            .respond_with(move |_request: &MockRequest| {
                attempted.fetch_add(1, Ordering::SeqCst);
                ResponseTemplate::new(500)
            })
            .mount(&fixture._github)
            .await;
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;

        let result = fixture
            .export
            .reflect_publication(
                destination,
                ARTICLE_ID,
                &publication_progress(&expected_content),
            )
            .await?;

        assert_eq!(
            (result, commit_attempts.load(Ordering::SeqCst)),
            (ReflectionResult::AlreadyReflected("head-sha".to_owned()), 0)
        );
        fixture._github.verify().await;
        Ok(())
    }

    async fn seed_article_index(sync: &SyncService) -> TestResult {
        let doc = Doc::new();
        let articles = doc.get_or_insert_map("articles");
        let article = articles.insert(&mut doc.transact_mut(), ARTICLE_ID, MapPrelim::default());
        article.insert(&mut doc.transact_mut(), "createdAt", 1_i64);
        let update = doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default());
        sync.open_document("article-index")
            .await?
            .apply_update(&update)
            .await?;
        Ok(())
    }

    fn app(fixture: &Fixture) -> axum::Router {
        let publication = PublicationService::new(fixture.export.clone(), fixture.sync.clone());
        app::router(
            AppState {
                export: Some(fixture.export.clone()),
                publication: Some(publication),
                sync: Some(fixture.sync.clone()),
                ..AppState::default()
            },
            HostOriginPolicy::new(
                vec!["localhost:3000".to_owned()],
                vec!["http://localhost:3000".to_owned()],
            ),
        )
    }

    async fn post(
        app: axum::Router,
        path: &str,
        body: serde_json::Value,
    ) -> TestResult<axum::http::Response<Body>> {
        let request = Request::builder()
            .method("POST")
            .uri(path)
            .header("host", "localhost:3000")
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))?;
        Ok(app.oneshot(request).await?)
    }

    async fn check_snapshot(
        fixture: &Fixture,
        suites: serde_json::Value,
        runs: serde_json::Value,
        status_state: &str,
        status_count: usize,
        statuses: serde_json::Value,
    ) -> TestResult<CheckSnapshot> {
        let suite_count = suites.as_array().map_or(0, Vec::len);
        let run_count = runs.as_array().map_or(0, Vec::len);
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/commits/head-sha/check-suites"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "total_count":suite_count,
                "check_suites":suites
            })))
            .mount(&fixture._github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/commits/head-sha/check-runs"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "total_count":run_count,
                "check_runs":runs
            })))
            .mount(&fixture._github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/commits/head-sha/status"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "state":status_state,
                "total_count":status_count,
                "statuses":statuses
            })))
            .mount(&fixture._github)
            .await;
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;

        Ok(fixture
            .export
            .publication_check_snapshot(destination, "head-sha")
            .await?)
    }

    async fn mock_compare(
        fixture: &Fixture,
        comparison: &str,
        status: &str,
        merge_base: &str,
        files: serde_json::Value,
    ) {
        Mock::given(method("GET"))
            .and(path(format!("/repos/writer/notes/compare/{comparison}")))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "status":status,
                "merge_base_commit":{"sha":merge_base},
                "files":files
            })))
            .mount(&fixture._github)
            .await;
    }

    #[tokio::test]
    async fn prepares_the_open_pr_article_for_publication() -> TestResult {
        let fixture = fixture("article-sha").await?;
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;
        let prepared = fixture
            .export
            .prepare_publication(
                destination,
                ARTICLE_ID,
                "example-article",
                "2030-07-11T09:30:00+09:00",
                "article-sha",
            )
            .await?;
        let expected_content = crate::export::publication::frontmatter::set_frontmatter_date(
            ARTICLE_CONTENT,
            "2030-07-11T09:30:00+09:00",
        )
        .ok_or("article frontmatter was not updated")?;

        assert_eq!(
            prepared,
            super::prepare::PreparedPublication {
                pull_number: 7,
                pull_url: "https://example.test/pull/7".to_owned(),
                head_oid: "head-sha".to_owned(),
                slug: "example-article".to_owned(),
                path: ARTICLE_PATH.to_owned(),
                article_paths: vec![ARTICLE_PATH.to_owned()],
                date_to_apply: Some("2030-07-11T09:30:00+09:00".to_owned()),
                is_update: false,
                source_sha: "article-sha".to_owned(),
                desired_content_sha256: super::prepare::content_sha256(&expected_content),
            }
        );
        Ok(())
    }

    #[tokio::test]
    async fn accepts_publication_and_locks_article_writes_while_it_runs() -> TestResult {
        let fixture = fixture("article-sha").await?;
        let app = app(&fixture);
        let publication = post(
            app.clone(),
            "/api/export/site-example/articles/article-example/publication",
            json!({
                "slug":"example-article",
                "published_at":"2030-07-11T09:30:00+09:00",
                "sha":"article-sha"
            }),
        )
        .await?;
        let publication_status = publication.status();
        let duplicate = post(
            app.clone(),
            "/api/export/site-example/articles/article-example/publication",
            json!({
                "slug":"example-article",
                "published_at":"2030-07-11T09:30:00+09:00",
                "sha":"article-sha"
            }),
        )
        .await?;
        let article_update = post(
            app,
            "/api/export/site-example/articles/article-example",
            json!({
                "slug":"example-article",
                "date":null,
                "content":ARTICLE_CONTENT,
                "sha":"article-sha"
            }),
        )
        .await?;

        assert_eq!(
            (
                publication_status,
                duplicate.status(),
                article_update.status()
            ),
            (
                axum::http::StatusCode::ACCEPTED,
                axum::http::StatusCode::LOCKED,
                axum::http::StatusCode::LOCKED
            )
        );
        Ok(())
    }

    #[tokio::test]
    async fn rejects_stale_article_sha_without_writing_progress() -> TestResult {
        let fixture = fixture("latest-article-sha").await?;
        let document = fixture.sync.open_document("article-index").await?;
        let state_before = document.encode_state().await;
        let response = post(
            app(&fixture),
            "/api/export/site-example/articles/article-example/publication",
            json!({
                "slug":"example-article",
                "published_at":"2030-07-11T09:30:00+09:00",
                "sha":"stale-article-sha"
            }),
        )
        .await?;

        assert_eq!(
            (response.status(), document.encode_state().await),
            (axum::http::StatusCode::CONFLICT, state_before)
        );
        Ok(())
    }

    #[derive(Debug, Clone, Copy)]
    enum InvalidPublicationRequest {
        Slug,
        Timestamp,
        NoOpenPull,
        MissingArticle,
        MissingFrontmatter,
        OccupiedPath,
    }

    #[rstest]
    #[case::invalid_slug(InvalidPublicationRequest::Slug)]
    #[case::invalid_timestamp(InvalidPublicationRequest::Timestamp)]
    #[case::no_open_pull(InvalidPublicationRequest::NoOpenPull)]
    #[case::missing_pr_article(InvalidPublicationRequest::MissingArticle)]
    #[case::missing_frontmatter(InvalidPublicationRequest::MissingFrontmatter)]
    #[case::occupied_target_path(InvalidPublicationRequest::OccupiedPath)]
    #[tokio::test]
    async fn rejects_invalid_publication_requests_without_writes(
        #[case] case: InvalidPublicationRequest,
    ) -> TestResult {
        let mut destination = destination();
        let mut slug = "example-article";
        let mut published_at = "2030-07-11T09:30:00+09:00";
        let head_oid = "head-sha";
        let mut open_pull = true;
        let source_path = if matches!(case, InvalidPublicationRequest::OccupiedPath) {
            "posts/2030-07-10-example-article.mdx"
        } else {
            ARTICLE_PATH
        };
        let mut article = Some((source_path, "article-sha", ARTICLE_CONTENT));
        let mut changed_files = json!([{"filename":source_path,"status":"added"}]);
        let mut occupied_path = None;

        match case {
            InvalidPublicationRequest::Slug => slug = "invalid slug",
            InvalidPublicationRequest::Timestamp => published_at = "2030-07-11T09:30:00",
            InvalidPublicationRequest::NoOpenPull => open_pull = false,
            InvalidPublicationRequest::MissingArticle => {
                article = None;
                changed_files = json!([]);
            }
            InvalidPublicationRequest::MissingFrontmatter => {
                article = Some((
                    ARTICLE_PATH,
                    "article-sha",
                    indoc! {"
                        Body without frontmatter
                    "},
                ));
            }
            InvalidPublicationRequest::OccupiedPath => {
                destination.path_template = "posts/{date}-{slug}.mdx".to_owned();
                article = Some((
                    source_path,
                    "article-sha",
                    indoc! {"
                        ---
                        title: Example
                        ---

                        Body
                    "},
                ));
                changed_files = json!([{"filename":source_path,"status":"added"}]);
                occupied_path = Some("posts/2030-07-11-example-article.mdx");
            }
        }

        let fixture = fixture_with_article_at(
            destination.clone(),
            head_oid,
            open_pull,
            article,
            changed_files,
        )
        .await?;
        if let Some(occupied_file_path) = occupied_path {
            Mock::given(method("GET"))
                .and(path(format!(
                    "/repos/writer/notes/contents/{occupied_file_path}"
                )))
                .and(query_param("ref", head_oid))
                .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                    "content":STANDARD.encode(indoc! {"
                        Other file
                    "}),
                    "sha":"occupied-sha",
                    "encoding":"base64"
                })))
                .mount(&fixture._github)
                .await;
        }
        let mutation_count = Arc::new(AtomicUsize::new(0));
        let graphql_mutation_count = Arc::clone(&mutation_count);
        Mock::given(method("POST"))
            .and(path("/graphql"))
            .respond_with(move |_request: &MockRequest| {
                graphql_mutation_count.fetch_add(1, Ordering::SeqCst);
                ResponseTemplate::new(500)
            })
            .mount(&fixture._github)
            .await;
        let merge_mutation_count = Arc::clone(&mutation_count);
        Mock::given(method("PUT"))
            .and(path("/repos/writer/notes/pulls/7/merge-async"))
            .respond_with(move |_request: &MockRequest| {
                merge_mutation_count.fetch_add(1, Ordering::SeqCst);
                ResponseTemplate::new(500)
            })
            .mount(&fixture._github)
            .await;

        let document = fixture.sync.open_document("article-index").await?;
        let state_before = document.encode_state().await;
        let response = post(
            app(&fixture),
            "/api/export/site-example/articles/article-example/publication",
            json!({
                "slug":slug,
                "published_at":published_at,
                "sha":"article-sha"
            }),
        )
        .await?;
        let status = response.status();
        let body = serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await?)?;
        let expected_error = if matches!(case, InvalidPublicationRequest::OccupiedPath) {
            "The requested article path already contains another file"
        } else {
            "Invalid publication slug, date, article file, or frontmatter"
        };

        assert_eq!(
            (
                status,
                body,
                document.encode_state().await,
                mutation_count.load(Ordering::SeqCst),
            ),
            (
                axum::http::StatusCode::BAD_REQUEST,
                json!({"error":expected_error}),
                state_before,
                0
            )
        );
        fixture._github.verify().await;
        Ok(())
    }

    #[tokio::test]
    async fn reads_check_suites_and_commit_check_runs_for_the_head() -> TestResult {
        let fixture = fixture("article-sha").await?;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/commits/head-sha/check-suites"))
            .respond_with(|request: &MockRequest| {
                if request
                    .headers
                    .get("authorization")
                    .and_then(|value| value.to_str().ok())
                    == Some("Bearer test-token")
                {
                    ResponseTemplate::new(200).set_body_json(json!({
                        "total_count":2,
                        "check_suites":[{
                            "id":11,
                            "latest_check_runs_count":1,
                            "status":"completed",
                            "conclusion":"success",
                            "app":{"slug":"github-actions"},
                            "url":"https://example.test/suite/11"
                        },{
                            "id":12,
                            "latest_check_runs_count":0,
                            "status":"queued",
                            "conclusion":null,
                            "app":{"slug":"netlify"},
                            "url":"https://example.test/suite/12"
                        }]
                    }))
                } else {
                    ResponseTemplate::new(403)
                }
            })
            .mount(&fixture._github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/commits/head-sha/check-runs"))
            .respond_with(|request: &MockRequest| {
                if request
                    .headers
                    .get("authorization")
                    .and_then(|value| value.to_str().ok())
                    == Some("Bearer test-token")
                {
                    ResponseTemplate::new(200).set_body_json(json!({
                        "total_count":1,
                        "check_runs":[{
                            "name":"verify",
                            "html_url":"https://example.test/check/11",
                            "status":"completed",
                            "conclusion":"success"
                        }]
                    }))
                } else {
                    ResponseTemplate::new(403)
                }
            })
            .mount(&fixture._github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/commits/head-sha/status"))
            .respond_with(|request: &MockRequest| {
                if request
                    .headers
                    .get("authorization")
                    .and_then(|value| value.to_str().ok())
                    == Some("Bearer test-token")
                {
                    ResponseTemplate::new(200).set_body_json(json!({
                        "state":"success",
                        "total_count":0,
                        "statuses":[]
                    }))
                } else {
                    ResponseTemplate::new(403)
                }
            })
            .mount(&fixture._github)
            .await;
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;

        let snapshot = fixture
            .export
            .publication_check_snapshot(destination, "head-sha")
            .await?;

        let expected: CheckSnapshot = serde_json::from_value(json!({
            "ready":true,
            "total":1,
            "completed":1,
            "failures":[],
            "suites":[
                {
                    "app_slug":"github-actions",
                    "status":"completed",
                    "conclusion":"success",
                    "run_count":1
                },
                {
                    "app_slug":"netlify",
                    "status":"queued",
                    "conclusion":null,
                    "run_count":0
                }
            ],
            "runs":[{
                "name":"verify",
                "url":"https://example.test/check/11",
                "status":"completed",
                "conclusion":"success"
            }],
            "statuses":[],
            "status_count":0,
            "status_state":"success",
        }))?;
        assert_eq!(snapshot, expected);
        Ok(())
    }

    #[tokio::test]
    async fn returns_the_check_suite_api_status_error() -> TestResult {
        let fixture = fixture("article-sha").await?;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/commits/head-sha/check-suites"))
            .respond_with(ResponseTemplate::new(403))
            .mount(&fixture._github)
            .await;
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;

        let result = fixture
            .export
            .publication_check_snapshot(destination, "head-sha")
            .await;

        assert_eq!(result, Err(ExportError::HttpStatus(403)));
        Ok(())
    }

    #[tokio::test]
    async fn returns_an_authenticated_check_run_api_status_error() -> TestResult {
        let fixture = fixture("article-sha").await?;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/commits/head-sha/check-suites"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "total_count":1,
                "check_suites":[{
                    "id":11,
                    "latest_check_runs_count":1,
                    "status":"completed",
                    "conclusion":"success",
                    "app":{"slug":"github-actions"},
                    "url":"https://example.test/suite/11"
                }]
            })))
            .mount(&fixture._github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/commits/head-sha/check-runs"))
            .respond_with(ResponseTemplate::new(429))
            .expect(1)
            .mount(&fixture._github)
            .await;
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;

        let result = fixture
            .export
            .publication_check_snapshot(destination, "head-sha")
            .await;

        assert_eq!(result, Err(ExportError::HttpStatus(429)));
        fixture._github.verify().await;
        Ok(())
    }

    #[rstest]
    #[case::running_check("in_progress", None, "success", false, 1, None, "")]
    #[case::failed_check(
        "completed",
        Some("failure"),
        "success",
        true,
        2,
        Some("verify"),
        "https://example.test/check/11"
    )]
    #[case::pending_status("completed", Some("success"), "pending", false, 1, None, "")]
    #[case::failed_status(
        "completed",
        Some("success"),
        "failure",
        true,
        2,
        Some("vrt"),
        "https://example.test/status/11"
    )]
    #[tokio::test]
    async fn tracks_finished_and_failed_check_results(
        #[case] run_status: &str,
        #[case] run_conclusion: Option<&str>,
        #[case] status_state: &str,
        #[case] ready: bool,
        #[case] completed: usize,
        #[case] failure_name: Option<&str>,
        #[case] failure_url: &str,
    ) -> TestResult {
        let fixture = fixture("article-sha").await?;
        let snapshot = check_snapshot(
            &fixture,
            json!([{
                "id":11,
                "latest_check_runs_count":1,
                "status":"completed",
                "conclusion":"success",
                "app":{"slug":"github-actions"},
                "url":"https://example.test/suite/11"
            }]),
            json!([{
                "name":"verify",
                "html_url":"https://example.test/check/11",
                "status":run_status,
                "conclusion":run_conclusion
            }]),
            status_state,
            1,
            json!([{
                "context":"vrt",
                "state":status_state,
                "target_url":"https://example.test/status/11"
            }]),
        )
        .await?;
        let failures = failure_name.map_or_else(Vec::new, |name| {
            vec![json!({"name":name,"url":failure_url})]
        });
        let expected: CheckSnapshot = serde_json::from_value(json!({
            "ready":ready,
            "total":2,
            "completed":completed,
            "failures":failures,
            "suites":[{
                "app_slug":"github-actions",
                "status":"completed",
                "conclusion":"success",
                "run_count":1
            }],
            "runs":[{
                "name":"verify",
                "url":"https://example.test/check/11",
                "status":run_status,
                "conclusion":run_conclusion
            }],
            "statuses":[{
                "context":"vrt",
                "state":status_state,
                "target_url":"https://example.test/status/11"
            }],
            "status_count":1,
            "status_state":status_state
        }))?;

        assert_eq!(snapshot, expected);
        Ok(())
    }

    #[tokio::test]
    async fn check_runs_are_required_before_the_snapshot_is_ready() -> TestResult {
        let fixture = fixture("article-sha").await?;
        let snapshot =
            check_snapshot(&fixture, json!([]), json!([]), "success", 0, json!([])).await?;

        let expected: CheckSnapshot = serde_json::from_value(json!({
            "ready":false,
            "total":0,
            "completed":0,
            "failures":[],
            "suites":[],
            "runs":[],
            "statuses":[],
            "status_count":0,
            "status_state":"success"
        }))?;
        assert_eq!(snapshot, expected);
        Ok(())
    }

    #[rstest]
    #[case::neutral("neutral")]
    #[case::skipped("skipped")]
    #[tokio::test]
    async fn accepts_neutral_and_skipped_check_conclusions(#[case] conclusion: &str) -> TestResult {
        let fixture = fixture("article-sha").await?;
        let snapshot = check_snapshot(
            &fixture,
            json!([{
                "id":11,
                "latest_check_runs_count":1,
                "status":"completed",
                "conclusion":conclusion,
                "app":{"slug":"github-actions"},
                "url":"https://example.test/suite/11"
            }]),
            json!([{
                "name":"verify",
                "html_url":"https://example.test/check/11",
                "status":"completed",
                "conclusion":conclusion
            }]),
            "success",
            0,
            json!([]),
        )
        .await?;

        let expected: CheckSnapshot = serde_json::from_value(json!({
            "ready":true,
            "total":1,
            "completed":1,
            "failures":[],
            "suites":[{
                "app_slug":"github-actions",
                "status":"completed",
                "conclusion":conclusion,
                "run_count":1
            }],
            "runs":[{
                "name":"verify",
                "url":"https://example.test/check/11",
                "status":"completed",
                "conclusion":conclusion
            }],
            "statuses":[],
            "status_count":0,
            "status_state":"success"
        }))?;
        assert_eq!(snapshot, expected);
        Ok(())
    }

    #[rstest]
    #[case::startup_failure("startup_failure", true)]
    #[case::failure("failure", true)]
    #[case::action_required("action_required", true)]
    #[case::cancelled("cancelled", false)]
    #[tokio::test]
    async fn handles_zero_run_github_actions_suite_conclusions(
        #[case] conclusion: &str,
        #[case] has_failure: bool,
    ) -> TestResult {
        let fixture = fixture("article-sha").await?;
        let snapshot = check_snapshot(
            &fixture,
            json!([{
                "id":11,
                "latest_check_runs_count":0,
                "status":"completed",
                "conclusion":conclusion,
                "app":{"slug":"github-actions"},
                "url":"https://example.test/suite/11"
            }]),
            json!([]),
            "success",
            0,
            json!([]),
        )
        .await?;
        let failures = if has_failure {
            json!([{
                "name":"github-actions",
                "url":"https://github.com/writer/notes/commit/head-sha/checks"
            }])
        } else {
            json!([])
        };
        let expected: CheckSnapshot = serde_json::from_value(json!({
            "ready":has_failure,
            "total":0,
            "completed":0,
            "failures":failures,
            "suites":[{
                "app_slug":"github-actions",
                "status":"completed",
                "conclusion":conclusion,
                "run_count":0
            }],
            "runs":[],
            "statuses":[],
            "status_count":0,
            "status_state":"success"
        }))?;
        assert_eq!(snapshot, expected);
        Ok(())
    }

    #[tokio::test]
    async fn combines_check_run_and_commit_status_counts() -> TestResult {
        let fixture = fixture("article-sha").await?;
        let snapshot = check_snapshot(
            &fixture,
            json!([{
                "id":11,
                "latest_check_runs_count":2,
                "status":"completed",
                "conclusion":"success",
                "app":{"slug":"github-actions"},
                "url":"https://example.test/suite/11"
            }]),
            json!([{
                "name":"verify",
                "html_url":"https://example.test/check/11",
                "status":"completed",
                "conclusion":"success"
            },{
                "name":"deploy",
                "details_url":"https://example.test/check/12",
                "status":"queued",
                "conclusion":null
            }]),
            "success",
            1,
            json!([{
                "context":"vrt",
                "state":"success",
                "target_url":"https://example.test/status/vrt"
            }]),
        )
        .await?;

        let expected: CheckSnapshot = serde_json::from_value(json!({
            "ready":false,
            "total":3,
            "completed":2,
            "failures":[],
            "suites":[{
                "app_slug":"github-actions",
                "status":"completed",
                "conclusion":"success",
                "run_count":2
            }],
            "runs":[{
                "name":"verify",
                "url":"https://example.test/check/11",
                "status":"completed",
                "conclusion":"success"
            },{
                "name":"deploy",
                "url":"https://example.test/check/12",
                "status":"queued",
                "conclusion":null
            }],
            "statuses":[{
                "context":"vrt",
                "state":"success",
                "target_url":"https://example.test/status/vrt"
            }],
            "status_count":1,
            "status_state":"success"
        }))?;
        assert_eq!(snapshot, expected);
        Ok(())
    }

    #[rstest]
    #[case::suite_run_count_mismatch(2)]
    #[tokio::test]
    async fn keeps_a_suite_and_commit_check_run_count_mismatch_not_ready(
        #[case] suite_run_count: usize,
    ) -> TestResult {
        let fixture = fixture("article-sha").await?;
        let snapshot = check_snapshot(
            &fixture,
            json!([{
                "id":11,
                "latest_check_runs_count":suite_run_count,
                "status":"completed",
                "conclusion":"success",
                "app":{"slug":"github-actions"},
                "url":"https://example.test/suite/11"
            }]),
            json!([{
                "name":"verify",
                "html_url":"https://example.test/check/11",
                "status":"completed",
                "conclusion":"success"
            }]),
            "success",
            0,
            json!([]),
        )
        .await?;

        let expected: CheckSnapshot = serde_json::from_value(json!({
            "ready":false,
            "total":1,
            "completed":1,
            "failures":[],
            "suites":[{
                "app_slug":"github-actions",
                "status":"completed",
                "conclusion":"success",
                "run_count":suite_run_count
            }],
            "runs":[{
                "name":"verify",
                "url":"https://example.test/check/11",
                "status":"completed",
                "conclusion":"success"
            }],
            "statuses":[],
            "status_count":0,
            "status_state":"success"
        }))?;
        assert_eq!(snapshot, expected);
        Ok(())
    }

    #[tokio::test]
    async fn reports_every_failed_check_name_and_url() -> TestResult {
        let fixture = fixture("article-sha").await?;
        let snapshot = check_snapshot(
            &fixture,
            json!([{
                "id":11,
                "latest_check_runs_count":2,
                "status":"completed",
                "conclusion":"failure",
                "app":{"slug":"github-actions"},
                "url":"https://example.test/suite/11"
            }]),
            json!([{
                "name":"zeta",
                "html_url":"https://example.test/check/zeta",
                "status":"completed",
                "conclusion":"failure"
            },{
                "name":"alpha",
                "html_url":null,
                "details_url":"https://example.test/check/alpha",
                "status":"completed",
                "conclusion":"action_required"
            }]),
            "error",
            1,
            json!([{
                "context":"vrt",
                "state":"error",
                "target_url":"https://example.test/status/vrt"
            }]),
        )
        .await?;

        let expected: CheckSnapshot = serde_json::from_value(json!({
            "ready":true,
            "total":3,
            "completed":3,
            "failures":[
                {"name":"alpha","url":"https://example.test/check/alpha"},
                {"name":"vrt","url":"https://example.test/status/vrt"},
                {"name":"zeta","url":"https://example.test/check/zeta"}
            ],
            "suites":[{
                "app_slug":"github-actions",
                "status":"completed",
                "conclusion":"failure",
                "run_count":2
            }],
            "runs":[{
                "name":"zeta",
                "url":"https://example.test/check/zeta",
                "status":"completed",
                "conclusion":"failure"
            },{
                "name":"alpha",
                "url":"https://example.test/check/alpha",
                "status":"completed",
                "conclusion":"action_required"
            }],
            "statuses":[{
                "context":"vrt",
                "state":"error",
                "target_url":"https://example.test/status/vrt"
            }],
            "status_count":1,
            "status_state":"error"
        }))?;
        assert_eq!(snapshot, expected);
        Ok(())
    }

    #[tokio::test]
    async fn requests_and_reads_only_the_async_squash_merge_result() -> TestResult {
        let fixture = fixture("article-sha").await?;
        Mock::given(method("PUT"))
            .and(path("/repos/writer/notes/pulls/7/merge-async"))
            .and(body_json(json!({
                "sha":"head-sha",
                "merge_method":"squash",
                "merge_action":"direct_merge",
                "bypass_rules":false
            })))
            .respond_with(ResponseTemplate::new(202).set_body_json(json!({
                "details":{"uuid":"merge-operation-id"}
            })))
            .mount(&fixture._github)
            .await;
        Mock::given(method("GET"))
            .and(path(
                "/repos/writer/notes/pulls/7/merge-async/merge-operation-id",
            ))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "status":"merged",
                "details":{"message":"merged"}
            })))
            .mount(&fixture._github)
            .await;
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;

        let request = fixture
            .export
            .request_publication_merge(destination, 7, "head-sha")
            .await?;
        let result = fixture
            .export
            .publication_merge_result(destination, 7, "merge-operation-id")
            .await?;

        assert_eq!(
            (request, result),
            (
                MergeRequestResult::Accepted("merge-operation-id".to_owned()),
                MergeResult::Merged
            )
        );
        Ok(())
    }

    #[derive(Debug, Clone, Copy)]
    enum MergeEndpoint {
        Request,
        Result,
    }

    #[rstest]
    #[case::merge_request_rate_limit(MergeEndpoint::Request, 429)]
    #[case::merge_result_forbidden(MergeEndpoint::Result, 403)]
    #[case::merge_result_rejected(MergeEndpoint::Result, 422)]
    #[case::merge_result_rate_limit(MergeEndpoint::Result, 429)]
    #[tokio::test]
    async fn preserves_http_status_for_merge_endpoint_errors(
        #[case] endpoint: MergeEndpoint,
        #[case] status: u16,
    ) -> TestResult {
        let fixture = fixture("article-sha").await?;
        match endpoint {
            MergeEndpoint::Request => {
                Mock::given(method("PUT"))
                    .and(path("/repos/writer/notes/pulls/7/merge-async"))
                    .respond_with(ResponseTemplate::new(status))
                    .mount(&fixture._github)
                    .await;
            }
            MergeEndpoint::Result => {
                Mock::given(method("GET"))
                    .and(path(
                        "/repos/writer/notes/pulls/7/merge-async/merge-operation-id",
                    ))
                    .respond_with(ResponseTemplate::new(status))
                    .mount(&fixture._github)
                    .await;
            }
        }
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;
        let result = match endpoint {
            MergeEndpoint::Request => fixture
                .export
                .request_publication_merge(destination, 7, "head-sha")
                .await
                .map(|_| ()),
            MergeEndpoint::Result => fixture
                .export
                .publication_merge_result(destination, 7, "merge-operation-id")
                .await
                .map(|_| ()),
        };

        assert_eq!(result, Err(ExportError::HttpStatus(status)));
        Ok(())
    }

    #[tokio::test]
    async fn validates_the_previous_filename_of_a_rename() -> TestResult {
        let fixture = fixture("article-sha").await?;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/compare/confirmed-sha...head-sha"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "status":"ahead",
                "merge_base_commit":{"sha":"confirmed-sha"},
                "files":[{
                    "filename":"src/data/embeddings/article.json",
                    "previous_filename":"notes/unexpected.json",
                    "status":"renamed"
                }]
            })))
            .mount(&fixture._github)
            .await;
        let destination = ExportDestination {
            generated_paths: vec!["src/data/embeddings".to_owned()],
            ..fixture
                .export
                .destinations()
                .first()
                .ok_or("missing export destination")?
                .clone()
        };

        let result = fixture
            .export
            .validate_publication_changes(
                &destination,
                "head-sha",
                "confirmed-sha",
                &[ARTICLE_PATH.to_owned()],
            )
            .await?;

        assert_eq!(
            result,
            ChangeValidation::Unexpected {
                paths: vec!["notes/unexpected.json".to_owned()],
                details: String::new()
            }
        );
        Ok(())
    }

    #[tokio::test]
    async fn reports_an_article_change_after_the_confirmed_commit() -> TestResult {
        let fixture = fixture("article-sha").await?;
        mock_compare(
            &fixture,
            "confirmed-sha...head-sha",
            "ahead",
            "confirmed-sha",
            json!([{"filename":ARTICLE_PATH,"previous_filename":null}]),
        )
        .await;
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;

        let result = fixture
            .export
            .validate_publication_changes(
                destination,
                "head-sha",
                "confirmed-sha",
                &[ARTICLE_PATH.to_owned()],
            )
            .await?;

        assert_eq!(result, ChangeValidation::ArticleChanged);
        Ok(())
    }

    #[tokio::test]
    async fn reports_an_unexpected_file_after_the_confirmed_commit() -> TestResult {
        let fixture = fixture("article-sha").await?;
        mock_compare(
            &fixture,
            "confirmed-sha...head-sha",
            "ahead",
            "confirmed-sha",
            json!([{"filename":"notes/unexpected.json","previous_filename":null}]),
        )
        .await;
        let destination = ExportDestination {
            generated_paths: vec!["src/generated".to_owned()],
            ..fixture
                .export
                .destinations()
                .first()
                .ok_or("missing export destination")?
                .clone()
        };

        let result = fixture
            .export
            .validate_publication_changes(
                &destination,
                "head-sha",
                "confirmed-sha",
                &[ARTICLE_PATH.to_owned()],
            )
            .await?;

        assert_eq!(
            result,
            ChangeValidation::Unexpected {
                paths: vec!["notes/unexpected.json".to_owned()],
                details: String::new()
            }
        );
        Ok(())
    }

    #[tokio::test]
    async fn allows_only_the_configured_ogp_file_in_base_changes() -> TestResult {
        let fixture = fixture("article-sha").await?;
        mock_compare(
            &fixture,
            "main...confirmed-sha",
            "ahead",
            "main-sha",
            json!([{"filename":"data/link-cards.json","previous_filename":null}]),
        )
        .await;
        let destination = ExportDestination {
            ogp_json_path: Some("data/link-cards.json".to_owned()),
            ..fixture
                .export
                .destinations()
                .first()
                .ok_or("missing export destination")?
                .clone()
        };

        let result = fixture
            .export
            .validate_publication_changes(
                &destination,
                "confirmed-sha",
                "confirmed-sha",
                &[ARTICLE_PATH.to_owned()],
            )
            .await?;

        assert_eq!(result, ChangeValidation::Valid);
        Ok(())
    }

    #[rstest]
    #[case::unrelated_file("notes/unexpected.json")]
    #[case::other_article_with_matching_path_template("posts/other-article.mdx")]
    #[tokio::test]
    async fn rejects_unexpected_files_in_base_changes(#[case] path: &str) -> TestResult {
        let fixture = fixture("article-sha").await?;
        mock_compare(
            &fixture,
            "main...confirmed-sha",
            "ahead",
            "main-sha",
            json!([{"filename":path,"previous_filename":null}]),
        )
        .await;
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;

        let result = fixture
            .export
            .validate_publication_changes(
                destination,
                "confirmed-sha",
                "confirmed-sha",
                &[ARTICLE_PATH.to_owned()],
            )
            .await?;

        assert_eq!(
            result,
            ChangeValidation::Unexpected {
                paths: vec![path.to_owned()],
                details: String::new()
            }
        );
        Ok(())
    }

    #[tokio::test]
    async fn rejects_base_comparisons_at_the_three_hundred_file_limit() -> TestResult {
        let fixture = fixture("article-sha").await?;
        let files = (0..300)
            .map(|index| {
                json!({
                    "filename":format!("unexpected/file-{index}.json"),
                    "previous_filename":null
                })
            })
            .collect::<Vec<_>>();
        let mut expected_paths = (0..300)
            .map(|index| format!("unexpected/file-{index}.json"))
            .collect::<Vec<_>>();
        expected_paths.sort();
        mock_compare(
            &fixture,
            "main...confirmed-sha",
            "ahead",
            "main-sha",
            serde_json::Value::Array(files),
        )
        .await;
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;

        let result = fixture
            .export
            .validate_publication_changes(
                destination,
                "confirmed-sha",
                "confirmed-sha",
                &[ARTICLE_PATH.to_owned()],
            )
            .await?;

        assert_eq!(
            result,
            ChangeValidation::Unexpected {
                paths: expected_paths,
                details: "GitHub compare returned the 300-file limit".to_owned()
            }
        );
        Ok(())
    }

    #[tokio::test]
    async fn rejects_a_head_that_is_not_a_descendant_of_the_confirmed_commit() -> TestResult {
        let fixture = fixture("article-sha").await?;
        mock_compare(
            &fixture,
            "confirmed-sha...head-sha",
            "diverged",
            "base-sha",
            json!([]),
        )
        .await;
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;

        let result = fixture
            .export
            .validate_publication_changes(
                destination,
                "head-sha",
                "confirmed-sha",
                &[ARTICLE_PATH.to_owned()],
            )
            .await?;

        assert_eq!(
            result,
            ChangeValidation::Unexpected {
                paths: Vec::new(),
                details: "Pull request head is not a descendant of the confirmed commit".to_owned()
            }
        );
        Ok(())
    }

    #[tokio::test]
    async fn relocates_the_article_with_one_add_and_delete_commit() -> TestResult {
        let old_path = "posts/2030-07-10-example-article.mdx";
        let new_path = "posts/2030-07-11-example-article.mdx";
        let original_content = indoc! {"
            ---
            title: Example
            date: 2020-01-01
            ---

            Body
        "};
        let expected_content = crate::export::publication::frontmatter::set_frontmatter_date(
            original_content,
            "2030-07-11T09:30:00+09:00",
        )
        .ok_or("article frontmatter was not updated")?;
        let destination = ExportDestination {
            path_template: "posts/{date}-{slug}.mdx".to_owned(),
            ..destination()
        };
        let fixture = fixture_with_article_at(
            destination.clone(),
            "head-sha",
            true,
            Some((old_path, "article-sha", original_content)),
            json!([{"filename":old_path,"status":"added"}]),
        )
        .await?;
        Mock::given(method("POST"))
            .and(path("/graphql"))
            .and(body_json(json!({
                "query":"mutation CreateCommitOnBranch($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }",
                "variables":{"input":{
                    "branch":{
                        "repositoryNameWithOwner":"writer/notes",
                        "branchName":"blog-writer/article-example"
                    },
                    "expectedHeadOid":"head-sha",
                    "fileChanges":{
                        "additions":[{
                            "path":new_path,
                            "contents":STANDARD.encode(&expected_content)
                        }],
                        "deletions":[{"path":old_path}]
                    },
                    "message":{"headline":format!("Publish {new_path}"),"body":""}
                }}
            })))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "data":{"createCommitOnBranch":{"commit":{"oid":"confirmed-sha"}}}
            })))
            .expect(1)
            .mount(&fixture._github)
            .await;
        let mut progress = publication_progress(&expected_content);
        progress.date_to_apply = Some("2030-07-11T09:30:00+09:00".to_owned());
        progress.path = new_path.to_owned();
        progress.article_paths = vec![old_path.to_owned(), new_path.to_owned()];
        progress.desired_content_sha256 = super::prepare::content_sha256(&expected_content);
        let result = fixture
            .export
            .reflect_publication(&destination, ARTICLE_ID, &progress)
            .await?;

        assert_eq!(
            result,
            ReflectionResult::Committed("confirmed-sha".to_owned())
        );
        fixture._github.verify().await;
        Ok(())
    }

    #[tokio::test]
    async fn rereads_the_pull_head_after_a_concurrent_commit_conflict() -> TestResult {
        let fixture = fixture("article-sha").await?;
        mock_compare(
            &fixture,
            "main...concurrent-sha",
            "ahead",
            "main-sha",
            json!([{"filename":ARTICLE_PATH,"status":"added"}]),
        )
        .await;
        let requested_heads = Arc::new(Mutex::new(Vec::new()));
        let request_heads = Arc::clone(&requested_heads);
        let branch_head = Arc::clone(&fixture.branch_head);
        Mock::given(method("POST"))
            .and(path("/graphql"))
            .respond_with(move |request: &MockRequest| {
                let head = serde_json::from_slice::<serde_json::Value>(&request.body)
                    .ok()
                    .and_then(|body| {
                        body.pointer("/variables/input/expectedHeadOid")
                            .and_then(serde_json::Value::as_str)
                            .map(str::to_owned)
                    });
                let mut heads = request_heads
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                let first_request = heads.is_empty();
                heads.push(head);
                drop(heads);
                if first_request {
                    *branch_head
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner) =
                        "concurrent-sha".to_owned();
                    ResponseTemplate::new(200).set_body_json(json!({
                        "errors":[{"message":"expected head does not match"}]
                    }))
                } else {
                    ResponseTemplate::new(200).set_body_json(json!({
                        "data":{"createCommitOnBranch":{"commit":{"oid":"confirmed-sha"}}}
                    }))
                }
            })
            .expect(2)
            .mount(&fixture._github)
            .await;
        let expected_content = crate::export::publication::frontmatter::set_frontmatter_date(
            ARTICLE_CONTENT,
            "2030-07-11T09:30:00+09:00",
        )
        .ok_or("article frontmatter was not updated")?;
        let progress = publication_progress(&expected_content);
        let destination = fixture
            .export
            .destinations()
            .first()
            .ok_or("missing export destination")?;

        let first = fixture
            .export
            .reflect_publication(destination, ARTICLE_ID, &progress)
            .await?;
        let second = fixture
            .export
            .reflect_publication(destination, ARTICLE_ID, &progress)
            .await?;
        let actual_heads = requested_heads
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();

        assert_eq!(
            (
                first,
                second,
                actual_heads,
                fixture.article_reads.load(Ordering::SeqCst),
            ),
            (
                ReflectionResult::Retry,
                ReflectionResult::Committed("confirmed-sha".to_owned()),
                vec![
                    Some("head-sha".to_owned()),
                    Some("concurrent-sha".to_owned())
                ],
                2
            )
        );
        fixture._github.verify().await;
        Ok(())
    }
}
