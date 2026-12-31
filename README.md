# blog-writer

@fohte's personal blog writing tool

## Backend configuration

- `BACKEND_BIND_ADDR` sets the listening address. It defaults to `127.0.0.1:3000`; the container image defaults to `0.0.0.0:3000`.
- `DATABASE_URL` is required to start the backend. `postgres://` and `postgresql://` URLs connect to PostgreSQL; `sqlite://` URLs use a SQLite file, which is created when it does not exist. Migrations run automatically at startup.
- `SENTRY_DSN` enables Sentry error reporting when non-empty. `SENTRY_ENVIRONMENT` is required when a DSN is set, and `SENTRY_RELEASE` is optional. Without a DSN, Sentry is disabled. Panic events are captured; `ERROR`-level `tracing` and `log` events are sent subject to the `RUST_LOG` filter.
- `BACKEND_MCP_ENABLED=true` enables the Streamable HTTP MCP endpoint at `/mcp`, which can read articles, create articles, create and update memos, read full memo content, add URL sources, and propose title, slug, and body edits for review in the editor. It saves readable source page content with each URL source. It defaults to `false`. `1` and `true` enable it; `0` and `false` disable it.
- `BACKEND_ALLOWED_HOSTS` sets comma-separated Host values, including ports when needed.
- `BACKEND_ALLOWED_ORIGINS` sets comma-separated origins in `scheme://host[:port]` form.
- `BLOG_EXPORT_DESTINATIONS` enables article export when set to a non-empty JSON array. Each destination has a unique `id`, `repository` (`owner/repo`), `base_branch`, `path_template` with exactly one `{slug}` and at most one `{date}`, `format` (`markdown` or `mdx`), and `frontmatter_template`. An optional `frontmatter_fields` array defines ordered field metadata with a `key`, `label`, and `type`: `text` describes a string value, `list` a list of strings, and `image` a filename from the destination repository. These fields can be edited in the article writing screen. `key` and `label` must be non-blank, and each `key` must be unique within its destination. An `image` field requires a repository-relative `directory` with no empty, `.` or `..` path segments. `GET /api/export/destinations` returns these field definitions in the configured order with only `key`, `label`, and `type`; the response contains an empty array when the setting is omitted. An optional `article_url_template` is a full `http` or `https` article URL with exactly one `{slug}` in its URL path and at most one `{date}` in its URL path; `{date}` is allowed only when `path_template` contains it. `GET /api/export/destinations` returns `article_url_template`, or `null` when it is not configured. When the path template contains `{date}`, the web app uses a `YYYY-MM-DD-` slug prefix first and removes it, or falls back to the `YYYY-MM-DD` portion of the frontmatter date. The web app sends the resolved date and slug to the API, and the backend uses those values as sent. Export requests must include `date` in `YYYY-MM-DD` format for a date template. Article and OGP JSON changes are committed together. On an open PR, an unpublished article uses the requested path when the PR added, renamed, or copied that matching file; otherwise, the backend reads the first such matching file, or the requested path when no such file exists. If another file occupies the requested path while a different candidate is selected, publishing returns `400` instead of overwriting it. Publishing removes every other matching file added, renamed, or copied by the PR in the same commit, leaving only the requested path; matching files with status `modified` are preserved. If publishing would not change any files, the backend returns the open PR URL without committing, or returns `400` when no PR exists. The backend returns the `frontmatter_template` to the client as-is. An optional `ogp_json_path` sets a repository-relative JSON file for `CardLink` metadata. Entries present on the base branch are reused without fetching again. While a PR is open, entries present only on its article branch are refreshed; successful fetches replace `title`, `description`, and `image` while preserving other fields, and failed fetches preserve existing metadata. Explicit `CardLink` attribute overrides are applied after fetching. An empty or invalid value makes the server fail at startup.
- Each destination's `frontmatter_template` replaces `{{ title }}` and `{{ date }}` only when a marker is the entire unquoted value on a non-indented key line. Nested keys, list items, quoted values, partial values, and values with trailing comments remain literal. Generated and article-specific YAML follow this rule: when the GitHub article file does not exist yet, saved frontmatter keeps a `{{ title }}` marker and replaces a `{{ date }}` marker with the date used in the exported content; literal values remain unchanged. Updating an existing GitHub article file leaves saved frontmatter unchanged.
- `BLOG_EXPORT_OCTO_STS_URL`, `BLOG_EXPORT_OCTO_STS_IDENTITY`, and `BLOG_EXPORT_OCTO_STS_SA_TOKEN_PATH` configure the per-request GitHub App token exchange. All three are required when destinations are configured.
- An optional `generated_paths` array on a `BLOG_EXPORT_DESTINATIONS` entry lists repository-relative paths, validated like `ogp_json_path`. Each entry matches that path and files below it. The field defaults to an empty array. During publication, changes outside the article file, `ogp_json_path`, and `generated_paths` fail validation; use `generated_paths` for files that CI generates on the PR branch. For example, `"generated_paths":["build/generated"]` allows files under that repository-relative directory.
- `POST /api/export/{destination_id}/articles/{article_id}/publication` accepts `slug`, `published_at` with a numeric UTC offset (for example, `2030-07-11T09:30:00+09:00`), and the article file `sha` shown by the client. It returns `202 Accepted` after validating the open PR and persisting publication progress in the article's `article-index` Yjs map. For a new publication, the timestamp replaces or adds the top-level frontmatter `date`, and its `YYYY-MM-DD` part and the slug determine the path. The backend then waits for all check runs and commit statuses, validates later PR changes, and requests a squash merge through GitHub's asynchronous merge API with rule bypass disabled. Work continues if the HTTP connection closes, and running publications resume after a server restart. Failed attempts leave the PR open and can be retried with a new request. While publication is running, both another publication request and the regular article export request return `423 Locked`. Check suites, check runs, and commit statuses for public destinations can be read without the `checks: read` and `statuses: read` permissions. Private destinations require both permissions on the GitHub token. A publication requires at least one check run and a completed `github-actions` check suite; configure GitHub Actions to run for article PRs. Check runs must conclude with `success`, `neutral`, or `skipped`; commit statuses must conclude with `success`. The completed check result must be observed twice with the same PR head before merge. After 60 minutes, the backend checks the PR once more: a merged PR is recorded as published, and any other state fails. GitHub connection failures fail after five continuous minutes. For an already published article, the published path and frontmatter date are retained, and the request's `slug` and `published_at` do not change them.
- `BLOG_EXPORT_IMAGE_ENDPOINT`, `BLOG_EXPORT_IMAGE_BUCKET`, `BLOG_EXPORT_IMAGE_ACCESS_KEY_ID`, `BLOG_EXPORT_IMAGE_SECRET_ACCESS_KEY`, and `BLOG_EXPORT_IMAGE_PUBLIC_URL` configure the S3-compatible bucket, signed for the region `auto` as Cloudflare R2 requires, that receives an article's images when it is published. Objects are written to `images/<name>` and linked as `<public URL>/images/<name>`. Set all five or none; a partial configuration makes the server fail at startup. Without them, publishing an article that contains stored images returns `503 Service Unavailable`.
- `BLOG_SYNC_DIRECTORY` enables local Markdown file synchronization for article bodies when `DATABASE_URL` is also configured. Article paths must be relative `.md` paths beneath this directory. If either setting is missing, article file synchronization endpoints return `503 Service Unavailable` and the configuration endpoint reports `enabled: false`.
- Published article URLs and first publication dates stay fixed. The editor does not show slug proposals for published articles.

```sh
export BLOG_EXPORT_DESTINATIONS='[{"id":"site-one","repository":"writer/notes","base_branch":"main","path_template":"posts/{slug}.mdx","article_url_template":"https://writer.example/posts/{slug}","format":"mdx","frontmatter_template":"title: {{ title }}","ogp_json_path":"data/link-cards.json"}]'
export BLOG_EXPORT_OCTO_STS_URL=https://sts.example
export BLOG_EXPORT_OCTO_STS_IDENTITY=writer-export
export BLOG_EXPORT_OCTO_STS_SA_TOKEN_PATH=/var/run/secrets/service-token
export BLOG_SYNC_DIRECTORY=/path/to/notes
```

For example, a `frontmatter_fields` entry can use this fictional value:

```json
{
  "key": "sampleImage",
  "label": "Sample image",
  "type": "image",
  "directory": "sample/images"
}
```

When `BLOG_EXPORT_DESTINATIONS` is unset, export is disabled and its endpoints return `503 Service Unavailable`.

The Vite development proxy preserves the browser's `Host` and `Origin` headers. Add the dev server's host to `BACKEND_ALLOWED_HOSTS` and its origin to `BACKEND_ALLOWED_ORIGINS` to allow proxied HTTP and WebSocket requests. This example uses fictional backend and dev-server hosts:

```sh
BACKEND_ALLOWED_HOSTS=writer.example,dev.example:4567
BACKEND_ALLOWED_ORIGINS=https://writer.example,http://dev.example:4567
```

When the allowlists are unset, the backend allows `localhost`, `127.0.0.1`, and `[::1]` on the listening port. Requests without an `Origin` header are accepted after the Host check when `Sec-Fetch-Site` is absent, `same-origin`, or `none`, or when they are `GET` or `HEAD` page navigations (`Sec-Fetch-Mode: navigate` and `Sec-Fetch-Dest: document`) outside `/api`. An empty `BACKEND_ALLOWED_HOSTS` rejects every request, and an empty `BACKEND_ALLOWED_ORIGINS` rejects every request with an `Origin` header; rejected requests receive `403 Forbidden`.

### Published article paths

The backend checks merged PRs among the 100 most recently created closed PRs from the article's `blog-writer/<article_id>` branch to the configured base branch, newest first. For each merged PR, it checks up to 100 changed files and uses the first file that matches the destination's `path_template`, is not removed, and still exists on the base branch. This also finds PRs merged manually. The published date is the file's frontmatter `date` value with surrounding single or double quotes removed, or `null` when the field is absent.

The article GET response includes the current file path (or `null` when missing) and `published` (the published path and date, or `null` when unpublished). A published article uses its published path regardless of the requested slug or date. With an open PR, the backend reads that path from the PR branch when it exists there; if the PR removed or renamed it, the existing open-PR candidate selection applies. Publishing a published article at a different path, or with different frontmatter `date` when the published file has one, returns `400` with the published path and date before writing to GitHub. A published file without a `date` does not restrict the submitted date. When an open PR contains extra matching article files added, renamed, or copied, publishing removes those files in the same commit. The pulls response reports `published: true` when any PR for the article among the 100 newest PRs in the repository is merged, even if its newest PR is open.

The article GET response also includes `updated_at` for the latest commit that changed the article file (or `null` when the file is missing) and `pull_request` for its open PR or merged publication PR (or `null` when neither exists).

### Article previews

`GET /api/export/{destination_id}/articles/{article_id}/preview` accepts the same `slug` and optional `date` query parameters as the article read endpoint. It returns `{ "preview": null }` when the destination has no `article_url_template`, no open article PR exists, or the PR head does not contain the article file. Otherwise, `preview.status` is `ready` with the preview article `url`, `failed` with a `log_url` that can be `null`, or `building`. The status comes from the newest deployment for the article branch head commit. A successful status with an `environment_url` anywhere in that deployment's status history makes it ready; the newest `failure` or `error` status makes it failed. No deployment or a status without a successful environment URL or latest failure returns `building`.

The destination's preview build must report a GitHub deployment for the article branch head. Its successful status must include an `environment_url`; the `url` returned by the API uses that environment's origin with the `article_url_template` path. The template's scheme, host, query, and fragment are not used. The date and slug in the returned path come from the current article file. GitHub exposes deployment and status reads for public repositories, so this lookup does not require adding a GitHub App permission for public destinations. For private destinations, the exchanged token must already have read access to deployments and deployment statuses.

### Frontmatter field images

`GET /api/export/{destination_id}/frontmatter-fields/{key}/images` resolves the image field's configured `directory` and reads it on the destination's `base_branch`. The response includes that `directory` and top-level files with `.avif`, `.gif`, `.jpg`, `.jpeg`, `.png`, `.svg`, or `.webp` extensions (case-insensitive), using GitHub's `download_url` and response order. Callers provide only the destination ID and field key. GitHub's Contents API returns up to 1,000 entries per directory, so larger directories may yield an incomplete list.

## Run the container image

The image `ghcr.io/fohte/blog-writer:latest` is published from pushes to `main`. It listens on port `3000` and requires `DATABASE_URL`. For SQLite, use a named volume mounted at `/data`:

```sh
docker volume create blog-writer-data
docker run --rm -p 127.0.0.1:3000:3000 \
  -e DATABASE_URL=sqlite:///data/blog-writer.sqlite \
  -v blog-writer-data:/data \
  ghcr.io/fohte/blog-writer:latest
```

The image runs as UID `65534`; `/data` is writable by that user.

## Build and run locally

Install the tools in `.mise.toml` and the Rust toolchain in `backend/rust-toolchain.toml`. Then run these commands from the repository root:

```sh
mise install
corepack enable pnpm
pnpm install --frozen-lockfile
cd backend
rustup show
../scripts/build-release
DATABASE_URL=sqlite://blog-writer.sqlite BACKEND_BIND_ADDR=127.0.0.1:3000 cargo run --release
```

The SQLite file is created in `backend/` if it does not exist. The frontend is included in the backend executable during the release build.
