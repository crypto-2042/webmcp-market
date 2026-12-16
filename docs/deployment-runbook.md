# Build, release and withdrawal runbook

Version 0.1.0 is a source release. The public catalog starts empty. The release pipeline can publish an image to GitHub Container Registry (GHCR). No server is configured for automatic deployment. [Private vulnerability reporting](https://github.com/crypto-2042/webmcp-market/security/advisories/new) is enabled. The release check blocks publication until a maintainer verifies the hosting log retention period. The Vercel [runtime log window](https://vercel.com/docs/logs/runtime) alone does not establish how long the platform retains static access logs.

## Build inputs

Run the [quick start](../README.md#run-locally) first. A clean build generates the browser contract before type checking. Keep these inputs under version control.

| Input                          | Consumer and purpose                                                                                                                                |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config/site.json`             | The generator and release checks read the public site settings. The default mode is download-only.                                                  |
| `config/site.handoff.json`     | The second stage of `pnpm build` generates a local handoff preview for `http://127.0.0.1:4173/`. The installation URL and contact are placeholders. |
| `config/tags.json`             | The catalog validator and generator read the allowed tags. An empty list allows entries without tags.                                               |
| `config/release-baseline.json` | Release checks compare package digests and withdrawals against this protected history. Restore a missing or corrupt baseline from a trusted copy.   |
| `content/ownership.json`       | The catalog loader requires this file even when the owner list is empty. Maintainers verify contributor accounts during review.                     |
| `content/publishers/`          | Each record generates a public profile. Entries must reference a known publisher. An empty catalog can omit this directory.                         |

Add entries and releases as described in the [authoring guide](adapter-authoring.md). The public build reads reviewed records from `content/`. Only the local preview includes unpublished adapter sources from `adapters/`.

## Optional environment variables

The default build uses the bundled contract snapshot. Set variables in the shell running the command. The Node scripts read the process environment directly.

| Variable                     | When to set it                                                                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENT_TABSET_CHROME_NATIVE` | Point to a Chrome for Testing 155 executable for native WebMCP browser tests.                                                                      |
| `AGENT_TABSET_SOURCE_DIR`    | Point to a [prepared AgentTabset checkout](../packages/contracts/README.md#external-checkouts) for cross-repository tests or contract development. |
| `AGENT_TABSET_SIGNING_KEY`   | Point to an Ed25519 private PEM file outside the repository when [signing a package](adapter-authoring.md#signing).                                |
| `AGENT_TABSET_ALLOW_DIRTY`   | Local diagnostics only. A value of `1` permits changes to an external checkout at the pinned revision. Leave it unset for CI and releases.         |

## Verification

1. Run the [repository checks](../README.md#verify-changes). Playwright uses port 4183 and a separate [fixture configuration](../tests/fixtures/site.handoff.json). Check the test summary for skipped native tests.
2. The [handoff tests](../tests/e2e/handoff.spec.ts) use simulated clients. They exercise the UI, message validation and error handling. The [native tool tests](../tests/e2e/native-tools.spec.ts) use the browser WebMCP testing interface.
3. To test a real extension, build the development extension and gateway in [AgentTabset](https://github.com/crypto-2042/agent-tabset). Check [artifact paths](../tests/integration/native-chain.spec.ts), set the source and browser variables above and run `pnpm test:integration`. Record production HTTPS verification separately.

## Prepare a release

1. Protect main and require status checks and CODEOWNERS review. Verify account ownership, review evidence and changes to the baseline.
2. Set the public support URL, security contact and actual log retention period. Document retention on both privacy pages. Set the canonical HTTPS origin when known. For handoff, confirm the extension installation URL, minimum version, protocol and allowed origin against [SiteConfigSchema](../packages/catalog/src/entry.ts).
3. Run `pnpm build` and `pnpm check:release`. Stop on any failure. Only run `pnpm release:manifest` for an intended release. It writes `dist/manifest.json` and advances the protected baseline.
4. Every push to `main` runs [Code check](../.github/workflows/code-check.yml) without publishing. When ready to publish, open GitHub Actions, select [Release](../.github/workflows/release.yml), choose **Run workflow** and select `main`. The workflow only runs release jobs on that branch. After the tests and release checks pass, it uploads the site and baseline artifacts. A separate job attempts to commit baseline changes. Coordinate its permissions with branch protection. Deployment to a host remains a separate step.

## Docker deployment

The [Dockerfile](../Dockerfile) builds the site with Node.js and the frozen pnpm lockfile. The final image serves only the public static tree through Nginx as an unprivileged user on port 8080. The [configuration generator](../scripts/docker-nginx.ts) checks the artifact’s header policy against the generator and translates the shared rules into Nginx locations. The local handoff preview and unpublished adapters stay out of the image.

### Local verification

From a checkout with Docker BuildKit, run the following commands. The smoke test uses an ephemeral loopback port, a read-only filesystem and temporary storage at `/tmp`. It checks both languages, response headers, asset caching and missing routes.

```bash
docker build -t webmcp-market:local .
bash scripts/docker-smoke.sh webmcp-market:local
```

A local build works with the initial placeholder settings. Use the release pipeline for production.

### Publish and serve an image

- The [Docker workflow](../.github/workflows/docker.yml) builds and tests source on relevant pull requests and when launched manually. These runs do not publish images.
- On main, the Release workflow calls Docker after the release gates pass and the baseline job succeeds. It downloads the same run’s `site` artifact, builds with `SITE_SOURCE=artifact`, tests the image and pushes it to GHCR using `GITHUB_TOKEN` with `packages: write`. The image tag uses the full source commit SHA of the workflow run. The hosted Linux runner builds for amd64. Source tags alone do not trigger this workflow.
- Ensure the repository can write the package. For private packages, authenticate the target host to GHCR with read-only package access. Use the digest printed by the successful push to select the exact image.

On the server, replace the digest placeholder with the published digest. Bind to loopback when the TLS reverse proxy runs on the same host.

```bash
image='ghcr.io/crypto-2042/webmcp-market@sha256:<digest>'
docker pull "$image"
docker run -d --name webmcp-market --restart unless-stopped \
  --read-only --tmpfs /tmp -p 127.0.0.1:8080:8080 "$image"
```

Terminate HTTPS at the proxy and forward the entire origin to `http://127.0.0.1:8080`. Preserve the original path, status, CSP and cache headers. Keep the package route free of redirects and proxy caching. Match the configured log retention to the proxy and container logging settings. For upgrades, test the new container on a separate port, switch the proxy upstream and retire the old container. Check withdrawals before rolling back any image.

## Verify the deployed site

Deploy only `dist/` to an HTTPS host that supports custom response headers. Apply the rules in `dist/_headers`, disable SPA fallback and replace the site atomically to prevent stale files. GitHub Pages cannot enforce the required response headers.

- Open both `/` and `/en/`, then check direct links to detail and version pages. Missing paths must return 404.
- Check that `/catalog/v1/index.json` serves JSON. Published packages must serve JSON with `Cache-Control: no-store` and no redirects. Verify the effective CSP and cache headers after the host applies its routing rules.
- For handoff, use a real extension at the production HTTPS origin. Verify download, review, user confirmation and status refresh. The pinned URL parser accepts only the default detail paths. Use the Chinese page for handoff and direct downloads on English pages. Record any untested environment explicitly.

## Withdraw a version

Set its status to `withdrawn` and record the reason. Preserve the original package, version and digests. Update the recommended version or change the entry status if no suitable release remains. Repeat the checks and release process. Verify that the old package URL returns 404 or 410 and the historical page shows the reason without a download link. Never reuse a withdrawn version number. Users manage existing installations in the extension.
