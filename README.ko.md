# @ihyeon Browser QA Action (`hyeonse-swing/qa-action`)

[English](https://github.com/hyeonse-swing/qa-action/blob/main/README.md) · **한국어**

한 줄로 [`@ihyeon/flow-qa`](https://www.npmjs.com/package/@ihyeon/flow-qa) 브라우저 테스트, [`@ihyeon/demo-video`](https://www.npmjs.com/package/@ihyeon/demo-video) 실패/항상 리플레이 녹화(FFmpeg 보유 시 MP4, 미설치 시 WebM 자동 폴백), [`@ihyeon/perf-median`](https://www.npmjs.com/package/@ihyeon/perf-median) 성능 중앙값 회귀 게이트, [`@ihyeon/a11y-gate`](https://www.npmjs.com/package/@ihyeon/a11y-gate) WCAG 2.0/2.1 A/AA 접근성 회귀 게이트, `$GITHUB_STEP_SUMMARY` 출력, 그리고 단일 PR 코멘트(`<!-- ihyeon-qa-action -->`) 멱등 업데이트까지 실행하는 GitHub Composite Action입니다.

> [@ihyeon QA Suite](https://qa.hyeonse.dev/) 구성 요소입니다. 액션 자체의 런타임 의존성은 0개이며, 필요한 `@ihyeon/*` CLI만 격리된 임시 디렉터리에 설치하므로 사용자 저장소의 `node_modules`나 `package-lock.json`을 건드리지 않습니다.

저장소 주소는 그대로입니다. 기존 워크플로에서는 `hyeonse-swing/qa-action@v1`을 계속 사용할 수 있습니다. 아래 예시는 같은 버전으로 실행할 수 있도록 `v1.1.3`으로 고정했습니다.

## 빠른 시작

### 1. 정적 빌드(`serve-dir`) + Flow QA + Perf Median + A11y Gate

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

### 2. 프리뷰 URL(`target-url`) 대상 실행

```yaml
- uses: hyeonse-swing/qa-action@v1.1.3
  with:
    target-url: https://preview.example.com
    suite: qa/checkout-suite.json
    record-video: always
    video-format: auto
```

### 3. 성능 회귀 게이트 단독 실행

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

### 4. 접근성 회귀 게이트 단독 실행 (`@ihyeon/a11y-gate`)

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

## 입력(Inputs)

| 입력 | 기본값 | 설명 |
| --- | --- | --- |
| `suite` | `""` | Flow QA 스위트 JSON 경로(`flow-qa/suite-1`). `perf-runs > 0` 또는 `a11y-routes` 지정 시 생략 가능. |
| `target-url` | `""` | 테스트할 라이브 HTTP(S) URL. `serve-dir` 사용 시 생략 가능. |
| `serve-dir` | `""` | `target-url` 미지정 시 임시 `127.0.0.1` 포트로 서빙할 정적 폴더. |
| `serve-path` | `"/"` | `serve-dir` 사용 시 `@ihyeon/perf-median`이 측정할 경로. |
| `record-video` | `"never"` | Demo Video 녹화 정책: `on-failure`, `always`, `never`. |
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
| `post-pr-comment` | `"false"` | `<!-- ihyeon-qa-action -->` 마커로 단일 PR 코멘트 생성/업데이트 여부. |
| `github-token` | `${{ github.token }}` | PR 코멘트 REST API 호출용 토큰. |
| `node-version` | `"24"` | `actions/setup-node`로 설정할 Node.js 버전. |
| `working-directory` | `"."` | 상대 경로 입력과 `artifact-dir` 기준 디렉터리. |
| `flow-qa-version` | `"0.16.5"` | `@ihyeon/flow-qa` npm 정확한 버전. |
| `demo-video-version` | `"0.5.3"` | `@ihyeon/demo-video` npm 정확한 버전. |
| `perf-median-version` | `"0.1.7"` | `@ihyeon/perf-median` npm 정확한 버전. |
| `a11y-gate-version` | `"0.1.5"` | `@ihyeon/a11y-gate` npm 정확한 버전. |
| `include-raw-artifacts` | `"false"` | 값이 true이면 원본 리포트와 스위트 및 상세 요약을 보관합니다. |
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
| `summary-json-path` | 공유용 `summary.json` 경로. |
| `summary-path` | 생성된 `summary.md` 경로. |

## 공유용 요약과 원본 보관

기본 설정은 영상과 PR 댓글을 끕니다. GitHub 작업 요약, 활성화한 PR 댓글, `summary.json`과 `summary.md`에는 상태와 집계 수치만 담깁니다. URL·테스트명·원본 오류·파일 경로는 공유 요약에 포함되지 않습니다.

상세 리포트가 필요할 때만 `include-raw-artifacts: "true"`를 지정하세요. 사용하면 `summary-details.json`, 스위트와 자세한 리포트의 경로가 생깁니다. 해당 옵션이 꺼져 있을 때는 세 리포트 경로 출력이 비어 있습니다. `record-video: "on-failure"` 또는 `"always"`는 영상이 필요한 경우에만 지정하세요. 원본 파일이나 영상에는 개인정보와 화면 내용이 들어갈 수 있습니다. 공개 저장소에서 결과 디렉터리 전체를 업로드하지 말고, 위 예시의 공유 요약 파일만 업로드하세요. 신뢰할 수 없는 PR에서는 권한 있는 워크플로 컨텍스트로 이 액션을 실행하지 마세요.

### 이전 워크플로 이전

공유 JSON 스키마는 `qa-action/shareable-summary-1`입니다. 기존 `qa-action/summary-1`과 같은 상세 포맷은 명시적으로 켠 `summary-details.json`에서만 사용합니다. 이전 파일이 있거나 원본이 남은 디렉터리는 그대로 보존하고 실행을 중지하므로, 실행마다 새 `artifact-dir`를 쓰세요. 위 예시처럼 이번 단계가 성공하고 새 출력이 만들어졌을 때 두 공유 요약 경로만 올리세요. 기존 `if: always()` 전체 폴더 업로드는 실행이 거부돼도 과거 원본을 업로드할 수 있습니다.

비밀 URL을 `target-url` 값에 직접 넣지 마세요. GitHub Actions가 단계 실행 전에 입력과 환경을 로그에 표시할 수 있습니다. 전체 HTTPS URL을 저장소 Secret으로 등록하고 신뢰된 워크플로의 호출 단계 `env`에 `QA_ACTION_TARGET_URL: ${{ secrets.QA_PRIVATE_TARGET_URL }}`로 전달하세요. 전체 URL을 Secret으로 등록해야 로그가 먼저 마스킹됩니다. 이때 `target-url`은 비워 두세요. 코드에서 별도로 파생하는 민감값은 로그에 넣기 전에 마스킹해야 합니다.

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
