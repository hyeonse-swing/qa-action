# @ihyeon QA Action (`hyeonse-swing/qa-action`)

**English** · [한국어](https://github.com/hyeonse-swing/qa-action/blob/main/README.ko.md)

One-line GitHub Composite Action that runs [`@ihyeon/flow-qa`](https://www.npmjs.com/package/@ihyeon/flow-qa) browser suites, records [`@ihyeon/demo-video`](https://www.npmjs.com/package/@ihyeon/demo-video) replays (MP4 with FFmpeg or automatic WebM fallback), enforces [`@ihyeon/perf-median`](https://www.npmjs.com/package/@ihyeon/perf-median) performance regression gates and [`@ihyeon/a11y-gate`](https://www.npmjs.com/package/@ihyeon/a11y-gate) WCAG 2.0/2.1 A/AA accessibility regression gates, writes `$GITHUB_STEP_SUMMARY`, and idempotently upserts a single PR comment (`<!-- ihyeon-qa-action -->`).

> Part of the [@ihyeon QA Suite](https://qa.hyeonse.dev/). Zero runtime dependencies in the action itself; required `@ihyeon/*` CLIs are installed into an isolated temporary directory and never modify your repository's `node_modules` or lockfile.

![@ihyeon QA Action PR summary comment preview](https://raw.githubusercontent.com/hyeonse-swing/qa-action/main/docs/assets/pr-summary-preview.png)

## Quick Start

### 1. Static build (`serve-dir`) + Flow QA + failure video + Perf Median + A11y Gate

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
          a11y-routes: "/,/pricing"
          a11y-fail-on: moderate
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

### 4. Accessibility regression gate only (`@ihyeon/a11y-gate`)

```yaml
- uses: hyeonse-swing/qa-action@v1
  with:
    serve-dir: dist
    a11y-routes: "/,/pricing,/docs"
    a11y-themes: "light,dark"
    a11y-viewports: "desktop,mobile"
    a11y-baseline: qa/a11y-baseline.json
    a11y-fail-on: serious
```

## Inputs

| Input | Default | Description |
| --- | --- | --- |
| `suite` | `""` | Path to a Flow QA suite JSON file (`flow-qa/suite-1`). Optional when `perf-runs > 0` or `a11y-routes` is set. |
| `target-url` | `""` | Live HTTP(S) target URL. Optional when `serve-dir` is provided. |
| `serve-dir` | `""` | Local static directory served on an ephemeral `127.0.0.1` port when `target-url` is omitted. |
| `serve-path` | `"/"` | Route path passed to `@ihyeon/perf-median` when using `serve-dir`. |
| `record-video` | `"on-failure"` | When to run `@ihyeon/demo-video replay`: `on-failure`, `always`, or `never`. |
| `video-format` | `"auto"` | Output format: `auto` (`mp4` if FFmpeg with `libx264` + FFprobe are available, otherwise `webm`), `mp4`, or `webm`. |
| `perf-runs` | `"0"` | Number of repeated Lighthouse runs via `@ihyeon/perf-median` (`0` disables the perf gate). |
| `perf-preset` | `"desktop"` | Lighthouse preset: `desktop` or `mobile`. |
| `perf-baseline` | `""` | Optional baseline `perf-median/report-1` JSON path for regression comparison. |
| `perf-budget` | `""` | Optional `perf-median/budget-1` JSON path for absolute and/or delta thresholds. |
| `a11y-routes` | `""` | Comma-separated routes for `@ihyeon/a11y-gate` (empty disables the accessibility gate). |
| `a11y-themes` | `"light,dark"` | Comma-separated color schemes audited by `@ihyeon/a11y-gate`. |
| `a11y-viewports` | `"desktop,mobile"` | Comma-separated viewport presets or `WxH` specs for `@ihyeon/a11y-gate`. |
| `a11y-baseline` | `""` | Optional baseline `a11y-gate/baseline-1` JSON path for regression comparison and waivers. |
| `a11y-fail-on` | `"moderate"` | Minimum new violation impact to fail: `critical`, `serious`, `moderate`, or `minor`. |
| `post-pr-comment` | `"true"` | Upsert a single idempotent PR comment marked with `<!-- ihyeon-qa-action -->`. |
| `github-token` | `${{ github.token }}` | Token used for GitHub REST API PR comment upsert. |
| `node-version` | `"24"` | Node.js version configured by `actions/setup-node`. |
| `working-directory` | `"."` | Base directory for resolving relative input paths and `artifact-dir`. |
| `flow-qa-version` | `"latest"` | npm version/tag for `@ihyeon/flow-qa`. |
| `demo-video-version` | `"latest"` | npm version/tag for `@ihyeon/demo-video`. |
| `perf-median-version` | `"latest"` | npm version/tag for `@ihyeon/perf-median`. |
| `a11y-gate-version` | `"latest"` | npm version/tag for `@ihyeon/a11y-gate`. |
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
| `a11y-status` | A11y Gate status (`passed`, `failed`, `error`, or `skipped`). |
| `a11y-new-violations` | Number of new accessibility violations reported by `@ihyeon/a11y-gate`, if run. |
| `a11y-report-path` | Path to saved `a11y-report.json`, if generated. |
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
