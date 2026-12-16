# Dependency decisions

Pin direct external dependencies to exact versions in [package.json](../package.json). Use Node.js 24 or 25, pnpm 10.34.5 and the [frozen lockfile](../pnpm-lock.yaml). The workspace disables dependency build scripts. Document the purpose of new dependencies and review the lockfile diff before merging.

## Direct dependencies

| Packages                                                                        | Purpose                                                                                                                        |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| react and react-dom 19.3.0                                                      | Enhance filtering and handoff controls while keeping the static pages readable without JavaScript. Keep both versions aligned. |
| valibot 1.5.0                                                                   | Validate catalog records and extension responses. The build checks the exact version against the upstream contract.            |
| @valibot/to-json-schema 1.8.0                                                   | Match the upstream protocol package’s JSON Schema conversion dependency.                                                       |
| vite 8.3.3 and @vitejs/plugin-react 6.1.1                                       | Transform JSX and emit hashed browser assets and the asset manifest.                                                           |
| typescript 6.0.3, @types/node 24.13.4, @types/react and @types/react-dom 19.3.0 | Type-check scripts, browser code and React components.                                                                         |
| vitest 5.0.3 and @playwright/test 1.63.0                                        | Run unit and browser tests.                                                                                                    |
| eslint 10.11.0, typescript-eslint 8.70.1 and eslint-plugin-react-hooks 7.1.1    | Enforce typed lint rules, React Hooks usage and DOM safety checks.                                                             |
| prettier 3.9.9                                                                  | Format source and documentation consistently.                                                                                  |

The catalog, contracts and generator packages use workspace links. The AgentTabset domain and protocol packages come from a [pinned snapshot](../packages/contracts/README.md). The build verifies its digest. Bilingual rendering uses built-in Node.js functionality and the document language.

## Security updates for v0.1.0

The initial npm registry audit reported 17 findings. We updated Vite and Vitest, including @vitest/mocker, and added version-specific overrides in [pnpm-workspace.yaml](../pnpm-workspace.yaml).

| Dependency    | Version change                  | Review focus                                                                                                                    |
| ------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| cross-spawn   | 7.0.6 → 7.1.1                   | ESLint subprocess handling                                                                                                      |
| minimatch     | 10.2.6 → 11.0.13                | Major version change affecting ESLint file matching and the [cache advisory](https://github.com/advisories/GHSA-3924-r96c-gp9w) |
| semver        | 6.3.1 → 6.3.2 and 7.8.5 → 7.8.6 | Keep each consumer on its existing major version                                                                                |
| source-map-js | 1.2.1 → 1.2.2                   | CSS build tooling                                                                                                               |
| zod           | 4.6.5 → 4.6.6                   | Developer tooling input validation                                                                                              |

Run `pnpm install --frozen-lockfile`, `pnpm audit --registry=https://registry.npmjs.org` and the [repository checks](../README.md#verify-changes). Audits only cover vulnerabilities known to the registry at the time of the check. After upgrading a parent dependency, remove an override only when the dependency resolves to a fixed version without it.

## Container images

The [Dockerfile](../Dockerfile) pins both official images by digest. Node 24 on Debian provides Corepack and the build environment. The Nginx Alpine runtime serves static files without the Node.js toolchain. Review image updates independently of the npm lockfile. Rebuild and run the [container checks](deployment-runbook.md#local-verification) after each digest change.
