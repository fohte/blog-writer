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
    use std::{error::Error, fs};

    use axum::{
        body::{Body, to_bytes},
        http::Request,
    };
    use base64::{Engine, engine::general_purpose::STANDARD};
    use indoc::indoc;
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
        export::{ExportService, publication::PublicationService},
        host_origin::HostOriginPolicy,
        sync::SyncService,
    };

    use super::{ChangeValidation, MergeRequestResult, MergeResult};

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
    }

    async fn fixture(article_sha: &str) -> TestResult<Fixture> {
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
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/pulls"))
            .and(query_param("state", "open"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([{
                "html_url":"https://example.test/pull/7",
                "number":7,
                "state":"open",
                "head":{"sha":"head-sha"}
            }])))
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path(
                "/repos/writer/notes/git/ref/heads/blog-writer/article-example",
            ))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "object":{"sha":"head-sha"}
            })))
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/compare/main...head-sha"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"files":[]})))
            .mount(&github)
            .await;
        Mock::given(method("GET"))
            .and(path(format!("/repos/writer/notes/contents/{ARTICLE_PATH}")))
            .and(query_param("ref", "head-sha"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "content":STANDARD.encode(ARTICLE_CONTENT),
                "sha":article_sha,
                "encoding":"base64"
            })))
            .mount(&github)
            .await;

        let export = ExportService::with_github_api_url(
            ExportConfig {
                destinations: vec![ExportDestination {
                    id: "site-example".to_owned(),
                    repository: "writer/notes".to_owned(),
                    base_branch: "main".to_owned(),
                    path_template: "posts/{slug}.mdx".to_owned(),
                    article_url_template: None,
                    format: ExportFormat::Mdx,
                    frontmatter_template: String::new(),
                    ogp_json_path: None,
                    generated_paths: Vec::new(),
                }],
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
        })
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

    #[tokio::test]
    async fn accepts_publication_and_locks_article_writes_until_it_finishes() -> TestResult {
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
        assert_eq!(
            (
                prepared.pull_number,
                prepared.slug.as_str(),
                prepared.path.as_str(),
                prepared.date_to_apply.as_deref(),
                prepared.is_update,
            ),
            (
                7,
                "example-article",
                ARTICLE_PATH,
                Some("2030-07-11T09:30:00+09:00"),
                false
            )
        );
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
        let publication_body = String::from_utf8(
            to_bytes(publication.into_body(), usize::MAX)
                .await?
                .to_vec(),
        )?;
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
            ),
            "publication response: {publication_body}"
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

    #[tokio::test]
    async fn reads_public_checks_without_the_app_token_check_permissions() -> TestResult {
        let fixture = fixture("article-sha").await?;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/commits/head-sha/check-suites"))
            .respond_with(|request: &MockRequest| {
                if request.headers.contains_key("authorization") {
                    ResponseTemplate::new(403)
                } else {
                    ResponseTemplate::new(200).set_body_json(json!({
                        "total_count":1,
                        "check_suites":[{
                            "id":11,
                            "status":"completed",
                            "conclusion":"success",
                            "app":{"slug":"github-actions"},
                            "url":"https://example.test/suite/11"
                        }]
                    }))
                }
            })
            .mount(&fixture._github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/check-suites/11/check-runs"))
            .respond_with(|request: &MockRequest| {
                if request.headers.contains_key("authorization") {
                    ResponseTemplate::new(403)
                } else {
                    ResponseTemplate::new(200).set_body_json(json!({
                        "total_count":1,
                        "check_runs":[{
                            "name":"verify",
                            "html_url":"https://example.test/check/11",
                            "status":"completed",
                            "conclusion":"success"
                        }]
                    }))
                }
            })
            .mount(&fixture._github)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/writer/notes/commits/head-sha/status"))
            .respond_with(|request: &MockRequest| {
                if request.headers.contains_key("authorization") {
                    ResponseTemplate::new(403)
                } else {
                    ResponseTemplate::new(200).set_body_json(json!({
                        "state":"success",
                        "total_count":1,
                        "statuses":[{
                            "context":"vrt",
                            "state":"success",
                            "target_url":"https://example.test/status/11"
                        }]
                    }))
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

        assert_eq!(
            (
                snapshot.ready,
                snapshot.total,
                snapshot.completed,
                snapshot.failures
            ),
            (true, 1, 1, Vec::new())
        );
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
        Mock::given(method("GET"))
            .and(path(
                "/repos/writer/notes/pulls/7/merge-async/rejected-operation",
            ))
            .respond_with(ResponseTemplate::new(422).set_body_json(json!({
                "message":"GitHub rejected the merge request"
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
        let rejected = fixture
            .export
            .publication_merge_result(destination, 7, "rejected-operation")
            .await?;

        assert_eq!(
            (request, result, rejected),
            (
                MergeRequestResult::Accepted("merge-operation-id".to_owned()),
                MergeResult::Merged,
                MergeResult::Failed("GitHub rejected the merge request".to_owned())
            )
        );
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
}
