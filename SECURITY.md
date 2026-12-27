# Security Policy

## Supported Versions

Security fixes are released on the active `v1` major tag and `main` branch of `hyeonse-swing/qa-action`.

## Built-in Safeguards

- **Zero Runtime Dependencies:** All orchestration scripts in `scripts/` use built-in Node.js APIs only. Required `@ihyeon/*` CLI packages are installed into an isolated temporary directory under `os.tmpdir()` and never mutate the target repository's `node_modules` or lockfile.
- **Pinned tool defaults:** The four supported CLI tools use exact npm version defaults. Installations skip lifecycle scripts and occur in a temporary directory. Version overrides must also be exact stable versions.
- **Shareable output:** PR comments and video recording require explicit inputs. Job summaries, PR comments, and the two shareable summary files use statuses and numeric aggregates. Detailed reports and suite data require `include-raw-artifacts: "true"`. Review and restrict access to opt-in artifacts before uploading them. Raw or legacy files prevent reuse of the output directory and stay untouched. Upload the current shareable output paths from a successful run, never the entire directory.
- **Loopback Static Server (`serve-dir`):** Binds strictly to `127.0.0.1` on an ephemeral port and enforces canonical `realpath` containment under the served root directory to prevent path traversal and symlink escapes.
- **Injection-Safe Action Plumbing:** Inputs are passed via environment variables rather than interpolated into shell commands, and `GITHUB_OUTPUT` values are written with randomized multiline delimiters.
- **Private targets:** Pass the full HTTPS URL through a caller environment variable backed by a GitHub secret. Composite runner logs can show unmasked values before runtime validation, so use the public target input only for public URLs without credentials, query, or fragment.
- **Least-Privilege PR Comments:** Upserts a single idempotent PR comment using `GITHUB_TOKEN`, never echoes token values to logs or summaries, and degrades gracefully when a fork pull request has read-only permissions (HTTP 403).

## Reporting a Vulnerability

Please report security issues privately via [GitHub Security Advisories](https://github.com/hyeonse-swing/qa-action/security/advisories/new).
