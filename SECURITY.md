# Security Policy

## Supported Versions

Security fixes are released on the active `v1` major tag and `main` branch of `hyeonse-swing/qa-action`.

## Built-in Safeguards

- **Zero Runtime Dependencies:** All orchestration scripts in `scripts/` use built-in Node.js APIs only. Required `@ihyeon/*` CLI packages are installed into an isolated temporary directory under `os.tmpdir()` and never mutate the target repository's `node_modules` or lockfile.
- **Loopback Static Server (`serve-dir`):** Binds strictly to `127.0.0.1` on an ephemeral port and enforces canonical `realpath` containment under the served root directory to prevent path traversal and symlink escapes.
- **Injection-Safe Action Plumbing:** Inputs are passed via environment variables rather than interpolated into shell commands, and `GITHUB_OUTPUT` values are written with randomized multiline delimiters.
- **Least-Privilege PR Comments:** Upserts a single idempotent PR comment using `GITHUB_TOKEN`, never echoes token values to logs or summaries, and degrades gracefully when a fork pull request has read-only permissions (HTTP 403).

## Reporting a Vulnerability

Please report security issues privately via [GitHub Security Advisories](https://github.com/hyeonse-swing/qa-action/security/advisories/new).
