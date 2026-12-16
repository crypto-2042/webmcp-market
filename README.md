# WebMCP Market

[简体中文](README.zh-CN.md) · English · [AgentTabset](https://github.com/crypto-2042/agent-tabset)

Find native WebMCP sites, inspect adapter tools and permissions, compare versions and download JSON packages. Users confirm installation in AgentTabset. The market parses, validates and displays submitted source without executing it.

**v0.1.0 is a source release.** The public catalog starts empty. Test fixtures stay out of the public build.

## Run locally

Use Node.js 24 or 25 and pnpm 10.34.5. The repository includes a pinned AgentTabset contract snapshot so the standard build works without a separate upstream checkout.

```bash
git clone https://github.com/crypto-2042/webmcp-market.git
cd webmcp-market
pnpm install --frozen-lockfile
pnpm build
pnpm preview
```

Open the [English catalog](http://127.0.0.1:4173/en/) or [Chinese catalog](http://127.0.0.1:4173/). Switch languages in the navigation bar. Each page is generated at build time and remains readable without JavaScript. Both languages share the original submissions, public index and package files.

- `dist/` contains the public, download-only build from `content/`. Preview it separately with `node scripts/preview.ts --out-dir dist --port 4174`.
- `pnpm preview` prefers the local handoff build in `.generated/sites/local/`. Copy the [template](adapters/_template/README.md) into `adapters/<id>/`, edit it and rebuild. Handoff requires a compatible extension that allows the preview origin.
- Supported browsers expose read-only catalog tools and a separate action on eligible adapter pages. See the [WebMCP reference](docs/native-webmcp.md).

For extension handoff, use the default Chinese adapter or version page. The [pinned extension contract](packages/contracts/README.md) only recognizes the default detail paths. English pages support direct JSON downloads.

## Run with Docker

Build the public catalog directly from source with Docker BuildKit. No host Node.js installation is required.

```bash
docker build -t webmcp-market:local .
docker run --rm --read-only --tmpfs /tmp -p 127.0.0.1:8080:8080 webmcp-market:local
```

Open [the English site](http://127.0.0.1:8080/en/). The container serves only the public build. See [Docker deployment](docs/deployment-runbook.md#docker-deployment) for GHCR publishing and HTTPS setup.

## Repository layout

| Path                    | Purpose                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| `config/`               | Maintainer-controlled site settings, local preview settings, tag vocabulary and release baseline |
| `content/`              | Public catalog records and required publication rights in `ownership.json`                       |
| `adapters/`             | Local adapter sources and a starter template                                                     |
| `apps/web/`             | Browser enhancements, native tools and styles                                                    |
| `packages/`             | Catalog validation, pinned contracts and static page generation                                  |
| `scripts/` and `tests/` | Build and release tooling, fixtures and automated checks                                         |

The default build needs no environment file. See [optional environment variables](docs/deployment-runbook.md#optional-environment-variables) for signing, browser tests and external checkouts.

## Verify changes

```bash
pnpm typecheck && pnpm lint && pnpm format:check
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
pnpm build
pnpm audit
```

Browser tests use port 4183. Set `AGENT_TABSET_CHROME_NATIVE` to the Chrome for Testing 155 executable for native tool tests. These tests skip if the browser is unavailable. Real extension integration requires additional artifacts.

## Contribute and release

1. Follow the [English submission guide](http://127.0.0.1:4173/en/guides/publish/) in your preview or the [authoring reference](docs/adapter-authoring.md). Prepare the entry, publisher, versioned package and verification evidence. Run `pnpm validate:catalog` after the initial build.
2. Open a pull request. Maintainers verify ownership and review records. Published digests are immutable. Use a new version for fixes.
3. Follow the [deployment runbook](docs/deployment-runbook.md) before going live. Pushes to `main` run [Code check](.github/workflows/code-check.yml). To publish, verify the hosting log retention period and manually run [Release](.github/workflows/release.yml) from `main` in GitHub Actions.

[Report a vulnerability privately](https://github.com/crypto-2042/webmcp-market/security/advisories/new). Keep sensitive details out of public issues.

Developer references cover [catalog schemas](packages/catalog/README.md), [upstream snapshots](packages/contracts/README.md) and [dependency decisions](docs/dependency-decisions.md). Keep private keys, local environment files, internal site settings and build outputs out of Git.
