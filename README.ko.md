# @ihyeon QA Action (`hyeonse-swing/qa-action`)

[English](https://github.com/hyeonse-swing/qa-action/blob/main/README.md) · **한국어**

한 줄로 [`@ihyeon/flow-qa`](https://www.npmjs.com/package/@ihyeon/flow-qa) 브라우저 테스트, [`@ihyeon/demo-video`](https://www.npmjs.com/package/@ihyeon/demo-video) 실패/항상 리플레이 녹화(FFmpeg 보유 시 MP4, 미설치 시 WebM 자동 폴백), [`@ihyeon/perf-median`](https://www.npmjs.com/package/@ihyeon/perf-median) 성능 중앙값 회귀 게이트, [`@ihyeon/a11y-gate`](https://www.npmjs.com/package/@ihyeon/a11y-gate) WCAG 2.0/2.1 A/AA 접근성 회귀 게이트, `$GITHUB_STEP_SUMMARY` 출력, 그리고 단일 PR 코멘트(`<!-- ihyeon-qa-action -->`) 멱등 업데이트까지 실행하는 GitHub Composite Action입니다.

> [@ihyeon QA Suite](https://qa.hyeonse.dev/) 구성 요소입니다. 액션 자체의 런타임 의존성은 0개이며, 필요한 `@ihyeon/*` CLI만 격리된 임시 디렉터리에 설치하므로 사용자 저장소의 `node_modules`나 `package-lock.json`을 건드리지 않습니다.

![@ihyeon QA Action PR 요약 코멘트 미리보기](https://raw.githubusercontent.com/hyeonse-swing/qa-action/main/docs/assets/pr-summary-preview.png)

## 빠른 시작

### 1. 정적 빌드(`serve-dir`) + Flow QA + 실패 영상 + Perf Median + A11y Gate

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

### 2. 프리뷰 URL(`target-url`) 대상 실행

```yaml
- uses: hyeonse-swing/qa-action@v1
  with:
    target-url: https://preview.example.com
    suite: qa/checkout-suite.json
    record-video: always
    video-format: auto
```

### 3. 성능 회귀 게이트 단독 실행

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

### 4. 접근성 회귀 게이트 단독 실행 (`@ihyeon/a11y-gate`)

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

## 입력(Inputs)

| 입력 | 기본값 | 설명 |
| --- | --- | --- |
| `suite` | `""` | Flow QA 스위트 JSON 경로(`flow-qa/suite-1`). `perf-runs > 0` 또는 `a11y-routes` 지정 시 생략 가능. |
| `target-url` | `""` | 테스트할 라이브 HTTP(S) URL. `serve-dir` 사용 시 생략 가능. |
| `serve-dir` | `""` | `target-url` 미지정 시 임시 `127.0.0.1` 포트로 서빙할 정적 폴더. |
| `serve-path` | `"/"` | `serve-dir` 사용 시 `@ihyeon/perf-median`이 측정할 경로. |
| `record-video` | `"on-failure"` | Demo Video 녹화 정책: `on-failure`, `always`, `never`. |
| `video-format` | `"auto"` | 영상 포맷: `auto` (`libx264` 포함 FFmpeg + FFprobe 존재 시 `mp4`, 아니면 `webm` 폴백), `mp4`, `webm`. |
| `perf-runs` | `"0"` | `@ihyeon/perf-median` Lighthouse 반복 횟수(`0`이면 성능 게이트 비활성화). |
| `perf-preset` | `"desktop"` | Lighthouse 프리셋: `desktop` 또는 `mobile`. |
| `perf-baseline` | `""` | 회귀 비교용 기준 `perf-median/report-1` JSON 경로(선택). |
| `perf-budget` | `""` | 절대/델타 예산 기준 `perf-median/budget-1` JSON 경로(선택). |
| `a11y-routes` | `""` | `@ihyeon/a11y-gate`로 감사할 쉼표 구분 라우트 목록(비어 있으면 접근성 게이트 비활성화). |
| `a11y-themes` | `"light,dark"` | `@ihyeon/a11y-gate`에서 검사할 쉼표 구분 테마 목록. |
| `a11y-viewports` | `"desktop,mobile"` | `@ihyeon/a11y-gate`에서 검사할 쉼표 구분 뷰포트 프리셋 또는 `WxH` 목록. |
| `a11y-baseline` | `""` | 회귀 비교 및 waiver 적용용 `a11y-gate/baseline-1` JSON 경로(선택). |
| `a11y-fail-on` | `"moderate"` | 실패 처리할 신규 위반 최소 영향도: `critical`, `serious`, `moderate`, `minor`. |
| `post-pr-comment` | `"true"` | `<!-- ihyeon-qa-action -->` 마커로 단일 PR 코멘트 생성/업데이트 여부. |
| `github-token` | `${{ github.token }}` | PR 코멘트 REST API 호출용 토큰. |
| `node-version` | `"24"` | `actions/setup-node`로 설정할 Node.js 버전. |
| `working-directory` | `"."` | 상대 경로 입력과 `artifact-dir` 기준 디렉터리. |
| `flow-qa-version` | `"latest"` | `@ihyeon/flow-qa` npm 버전/태그. |
| `demo-video-version` | `"latest"` | `@ihyeon/demo-video` npm 버전/태그. |
| `perf-median-version` | `"latest"` | `@ihyeon/perf-median` npm 버전/태그. |
| `a11y-gate-version` | `"latest"` | `@ihyeon/a11y-gate` npm 버전/태그. |
| `artifact-dir` | `".ihyeon-qa-action"` | 리포트, 녹화 영상, 요약 파일이 저장되는 디렉터리(`working-directory` 기준). |

## 출력(Outputs)

| 출력 | 설명 |
| --- | --- |
| `passed` | 전체 게이트 통과 여부(`"true"` 또는 `"false"`). |
| `flow-status` | Flow QA 상태(`passed`, `failed`, `blocked`, `error`, `interrupted`, `skipped`). |
| `flow-report-path` | 저장된 `qa-report.json` 경로. |
| `video-path` | 녹화된 `.mp4` 또는 `.webm` 경로. |
| `perf-status` | Perf Median 상태(`passed`, `failed`, `error`, `skipped`). |
| `perf-score` | Lighthouse Performance 중앙값 점수(`0`–`100`). |
| `perf-report-path` | 저장된 `perf-report.json` 경로. |
| `a11y-status` | A11y Gate 상태(`passed`, `failed`, `error`, `skipped`). |
| `a11y-new-violations` | `@ihyeon/a11y-gate`에서 검출된 신규 접근성 위반 수. |
| `a11y-report-path` | 저장된 `a11y-report.json` 경로. |
| `summary-path` | 생성된 `summary.md` 경로. |

## 권한 및 Fork PR 동작

PR 코멘트를 자동으로 작성하려면 워크플로에 최소 권한을 지정하세요.

```yaml
permissions:
  contents: read
  pull-requests: write
```

- PR 이벤트가 아닌 경우(`push`, `workflow_dispatch` 등) PR 코멘트는 조용히 건너뛰고 `$GITHUB_STEP_SUMMARY`만 작성합니다.
- 외부 Fork PR에서 `GITHUB_TOKEN`이 읽기 전용이라 HTTP `403`이 반환되어도 워크플로를 실패시키지 않고 코멘트 단계만 안전하게 건너뜁니다.

## 로컬 검증

```bash
npm run check
```

외부 패키지 없이 Node.js 기본 `node:test`로 전체 단위·통합 테스트를 실행합니다.

## 라이선스

MIT © Hyeonse
