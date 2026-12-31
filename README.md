# @ihyeon Browser QA Action (`hyeonse-swing/qa-action`)

**English** · [한국어](https://github.com/hyeonse-swing/qa-action/blob/main/README.ko.md)

One-line GitHub Composite Action that runs [`@ihyeon/flow-qa`](https://www.npmjs.com/package/@ihyeon/flow-qa) browser suites, records [`@ihyeon/demo-video`](https://www.npmjs.com/package/@ihyeon/demo-video) replays (MP4 with FFmpeg or automatic WebM fallback), enforces [`@ihyeon/perf-median`](https://www.npmjs.com/package/@ihyeon/perf-median) performance regression gates and [`@ihyeon/a11y-gate`](https://www.npmjs.com/package/@ihyeon/a11y-gate) WCAG 2.0/2.1 A/AA accessibility regression gates, writes `$GITHUB_STEP_SUMMARY`, and idempotently upserts a single PR comment (`<!-- ihyeon-qa-action -->`).

> Part of the [@ihyeon QA Suite](https://qa.hyeonse.dev/). Zero runtime dependencies in the action itself; required `@ihyeon/*` CLIs are installed into an isolated temporary directory and never modify your repository's `node_modules` or lockfile.

The repository path is unchanged. Existing workflows can keep using `hyeonse-swing/qa-action@v1`. The examples pin `v1.1.3` for reproducible installs.

## Quick Start

### 1. Static build (`serve-dir`) + Flow QA + Perf Median + A11y Gate

```yaml
name: QA Gate

on:
  pull_request:

permissions:
  contents: read

jobs:
  qa:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
      - run: npm ci && npm run build
      - id: qa
        uses: hyeonse-swing/qa-action@v1.1.3
        with:
          serve-dir: dist
          artifact-dir: .ihyeon-qa-action-${{ github.run_id }}-${{ github.run_attempt }}
          suite: qa/smoke-suite.json
          perf-runs: "3"
          perf-budget: qa/perf-budget.json
          a11y-routes: "/,/pricing"
          a11y-fail-on: moderate
      - uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4
        if: success() && steps.qa.outputs.summary-path != '' && steps.qa.outputs.summary-json-path != ''
        with:
          name: qa-summary
          path: |
            ${{ steps.qa.outputs.summary-json-path }}
            ${{ steps.qa.outputs.summary-path }}
          include-hidden-files: true
          retention-days: 3
```

### 2. Live Preview URL (`target-url`)

```yaml
- uses: hyeonse-swing/qa-action@v1.1.3
  with:
    target-url: https://preview.example.com
    suite: qa/checkout-suite.json
    record-video: always
    video-format: auto
```

### 3. Performance regression gate only (no Flow QA suite)

```yaml
- uses: hyeonse-swing/qa-action@v1.1.3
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
- uses: hyeonse-swing/qa-action@v1.1.3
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
| `record-video` | `"never"` | When to run `@ihyeon/demo-video replay`: `on-failure`, `always`, or `never`. |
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
| `post-pr-comment` | `"false"` | Upsert a single idempotent PR comment marked with `<!-- ihyeon-qa-action -->`. |
| `github-token` | `${{ github.token }}` | Token used for GitHub REST API PR comment upsert. |
| `node-version` | `"24"` | Node.js version configured by `actions/setup-node`. |
| `working-directory` | `"."` | Base directory for resolving relative input paths and `artifact-dir`. |
| `flow-qa-version` | `"0.16.5"` | Exact npm version for `@ihyeon/flow-qa`. |
| `demo-video-version` | `"0.5.3"` | Exact npm version for `@ihyeon/demo-video`. |
| `perf-median-version` | `"0.1.7"` | Exact npm version for `@ihyeon/perf-median`. |
| `a11y-gate-version` | `"0.1.5"` | Exact npm version for `@ihyeon/a11y-gate`. |
| `include-raw-artifacts` | `"false"` | Keep raw reports, suite data, and the detailed local summary when enabled. |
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
| `summary-json-path` | Path to the shareable `summary.json`. |
| `summary-path` | Path to generated `summary.md`. |

## Shareable summaries and raw artifacts

Video replay and PR comments are off by default. GitHub job summaries, enabled comments, `summary.json`, and `summary.md` contain statuses and aggregate metrics. They omit target URLs, test names, raw errors, and file paths.

Set `include-raw-artifacts: "true"` only when detailed reports are necessary. This keeps `summary-details.json`, the suite, and detailed reports, and populates the three report-path outputs. Use `record-video: "on-failure"` or `"always"` only when a recording is needed. Raw files and videos can contain private data and visible content. On a public repository, upload only the two shareable summary files from the example, and keep any sensitive artifacts within approved private storage. Avoid privileged workflow contexts for untrusted pull requests.

### Migrate workflows that uploaded the entire folder

The shareable JSON uses `qa-action/shareable-summary-1`. The previous detailed shape `qa-action/summary-1` is available only in the opt-in `summary-details.json` file. Existing raw artifacts and legacy summaries are preserved and cause the run to stop, so use a fresh `artifact-dir` per run. Replace `if: always()` uploads of the entire output directory. Such a step could upload old files even after this action refuses to reuse that directory. The example above uploads only the new summary paths after this action succeeds.

Do not put a private URL in `target-url`. GitHub Actions can display inputs and environment before a script starts. Save the entire HTTPS URL as a repository secret and set `QA_ACTION_TARGET_URL: ${{ secrets.QA_PRIVATE_TARGET_URL }}` in the caller step’s `env` on a trusted workflow. Leave `target-url` unset in that case. Register the complete URL as a secret so it is masked before the action runs. If a trusted earlier step derives another sensitive value, mask it before any step prints it.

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
