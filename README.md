# @ihyeon QA Action (`hyeonse-swing/qa-action`)

**English** · [한국어](https://github.com/hyeonse-swing/qa-action/blob/main/README.ko.md)

One-line GitHub Composite Action that runs [`@ihyeon/flow-qa`](https://www.npmjs.com/package/@ihyeon/flow-qa) browser suites, records [`@ihyeon/demo-video`](https://www.npmjs.com/package/@ihyeon/demo-video) replays (MP4 with FFmpeg or automatic WebM fallback), enforces [`@ihyeon/perf-median`](https://www.npmjs.com/package/@ihyeon/perf-median) performance regression gates, writes `$GITHUB_STEP_SUMMARY`, and idempotently upserts a single PR comment (`<!-- ihyeon-qa-action -->`).

> Part of the [@ihyeon QA Suite](https://qa.hyeonse.dev/). Zero runtime dependencies in the action itself; required `@ihyeon/*` CLIs are installed into an isolated temporary directory and never modify your repository's `node_modules` or lockfile.

## Quick Start

### 1. Static build (`serve-dir`) + Flow QA + failure video + Perf Median

```yaml
name: QA Gate

on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  qa:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci && npm run build
      - id: qa
        uses: hyeonse-swing/qa-action@v1
        with:
          serve-dir: dist
          suite: qa/smoke-suite.json
          record-video: on-failure
          perf-runs: "3"
          perf-budget: qa/perf-budget.json
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: qa-artifacts
          path: .ihyeon-qa-action
```

### 2. Live Preview URL (`target-url`)

```yaml
- uses: hyeonse-swing/qa-action@v1
  with:
    target-url: https://preview.example.com
    suite: qa/checkout-suite.json
    record-video: always
    video-format: auto
```

### 3. Performance regression gate only (no Flow QA suite)

```yaml
- uses: hyeonse-swing/qa-action@v1
  with:
    serve-dir: out
    serve-path: /pricing
    perf-runs: "5"
    perf-preset: mobile
    perf-baseline: qa/perf-baseline.json
    perf-budget: qa/perf-budget.json
```

## Inputs

| Input | Default | Description |
| --- | --- | --- |
| `suite` | `""` | Path to a Flow QA suite JSON file (`flow-qa/suite-1`). Optional when `perf-runs > 0`. |
| `target-url` | `""` | Live HTTP(S) target URL. Optional when `serve-dir` is provided. |
| `serve-dir` | `""` | Local static directory served on an ephemeral `127.0.0.1` port when `target-url` is omitted. |
| `serve-path` | `"/"` | Route path passed to `@ihyeon/perf-median` when using `serve-dir`. |
| `record-video` | `"on-failure"` | When to run `@ihyeon/demo-video replay`: `on-failure`, `always`, or `never`. |
| `video-format` | `"auto"` | Output format: `auto` (`mp4` if FFmpeg with `libx264` + FFprobe are available, otherwise `webm`), `mp4`, or `webm`. |
| `perf-runs` | `"0"` | Number of repeated Lighthouse runs via `@ihyeon/perf-median` (`0` disables the perf gate). |
| `perf-preset` | `"desktop"` | Lighthouse preset: `desktop` or `mobile`. |
| `perf-baseline` | `""` | Optional baseline `perf-median/report-1` JSON path for regression comparison. |
| `perf-budget` | `""` | Optional `perf-median/budget-1` JSON path for absolute and/or delta thresholds. |
| `post-pr-comment` | `"true"` | Upsert a single idempotent PR comment marked with `<!-- ihyeon-qa-action -->`. |
| `github-token` | `${{ github.token }}` | Token used for GitHub REST API PR comment upsert. |
| `node-version` | `"24"` | Node.js version configured by `actions/setup-node`. |
| `working-directory` | `"."` | Base directory for resolving relative input paths and `artifact-dir`. |
| `flow-qa-version` | `"latest"` | npm version/tag for `@ihyeon/flow-qa`. |
| `demo-video-version` | `"latest"` | npm version/tag for `@ihyeon/demo-video`. |
| `perf-median-version` | `"latest"` | npm version/tag for `@ihyeon/perf-median`. |
| `artifact-dir` | `".ihyeon-qa-action"` | Output directory (relative to `working-directory`) for reports, video, and summaries. |

## Outputs

| Output | Description |
| --- | --- |
| `passed` | Overall gate result (`"true"` or `"false"`). |
| `flow-status` | Flow QA status (`passed`, `failed`, `blocked`, `error`, `interrupted`, or `skipped`). |
| `flow-report-path` | Path to saved `qa-report.json`, if generated. |
| `video-path` | Path to recorded `.mp4` or `.webm` replay, if generated. |
| `perf-status` | Perf Median status (`passed`, `failed`, `error`, or `skipped`). |
| `perf-score` | Median Lighthouse performance score (`0`–`100`), if measured. |
| `perf-report-path` | Path to saved `perf-report.json`, if generated. |
| `summary-path` | Path to generated `summary.md`. |

## Permissions & Fork Pull Requests

To enable automatic PR comments, grant minimal workflow permissions:

```yaml
permissions:
  contents: read
  pull-requests: write
```

- On non-PR events (such as `push` or `workflow_dispatch`), PR commenting is skipped cleanly while `$GITHUB_STEP_SUMMARY` is still written.
- On fork pull requests where `GITHUB_TOKEN` is read-only and GitHub returns HTTP `403`, the action logs a warning and skips the PR comment without failing your workflow.

## Local Development & Verification

```bash
npm run check
```

All tests run with Node.js's built-in `node:test` runner and zero external dependencies.

## License

MIT © Hyeonse
