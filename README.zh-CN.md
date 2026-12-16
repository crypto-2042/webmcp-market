# WebMCP Market

[English](README.md) · 简体中文 · [AgentTabset](https://github.com/crypto-2042/agent-tabset)

WebMCP Market 是一个静态目录，用于查找原生 WebMCP 站点、查看 Adapter 的工具和权限、对比版本并下载 JSON 包。安装需要用户在 AgentTabset 中确认。市场只解析、校验和展示投稿源码，绝不执行它。

**v0.1.0 是源码首版。** 正式目录尚无审核通过的条目。首页显示空状态，测试数据不会进入正式产物。

## 本地预览

使用 Node.js 24 或 25 和 pnpm 10.34.5。仓库内置锁定的 AgentTabset 契约快照，普通构建无需另行克隆上游。

```bash
git clone https://github.com/crypto-2042/webmcp-market.git
cd webmcp-market
pnpm install --frozen-lockfile
pnpm build
pnpm preview
```

打开 [中文首页](http://127.0.0.1:4173/) 或 [English](http://127.0.0.1:4173/en/)。导航栏可切换当前页面的语言。页面和指南在构建时生成，关闭 JavaScript 仍可阅读和下载。投稿内容保留原文，两个语言版本共用包和公开索引。

- `dist/` 是从 `content/` 生成的正式产物，默认仅下载。用 `node scripts/preview.ts --out-dir dist --port 4174` 单独预览。
- `.generated/sites/local/` 是 `pnpm preview` 优先使用的本地移交预览。复制 [起始模板](adapters/_template/README.md) 到 `adapters/<id>/`，修改后重新构建即可预览。移交还需要允许该来源的兼容扩展。
- 站点支持原生 WebMCP 目录查询，部分页面可请求打开目标网站。见[工具与权限边界](docs/native-webmcp.md)。

如需移交给扩展，请使用默认中文 Adapter 详情页或版本页。[当前锁定的扩展契约](packages/contracts/README.md)只识别默认详情路径。英文页可直接下载 JSON。

## 使用 Docker 运行

使用 Docker BuildKit 从源码构建公开目录，宿主机无需安装 Node.js。

```bash
docker build -t webmcp-market:local .
docker run --rm --read-only --tmpfs /tmp -p 127.0.0.1:8080:8080 webmcp-market:local
```

打开[中文首页](http://127.0.0.1:8080/)。镜像仅提供正式构建的静态文件。GHCR 发布流程和 HTTPS 配置见 [Docker 部署手册](docs/deployment-runbook.md#docker-deployment)。

## 仓库结构

| 路径                   | 用途                                                   |
| ---------------------- | ------------------------------------------------------ |
| `config/`              | 维护者管理的站点配置、本地预览配置、标签词表和发布基线 |
| `content/`             | 公开目录记录和必需的发布权映射 `ownership.json`        |
| `adapters/`            | 本地 Adapter 源码和起始模板                            |
| `apps/web/`            | 浏览器交互、原生工具和样式                             |
| `packages/`            | 目录校验、锁定的契约和静态页面生成                     |
| `scripts/` 和 `tests/` | 构建与发布脚本、测试数据和自动化检查                   |

默认构建无需环境文件。签名、浏览器测试和外部仓库联调所用的[可选环境变量](docs/deployment-runbook.md#optional-environment-variables)在部署手册中说明。

## 开发与验证

```bash
pnpm typecheck && pnpm lint && pnpm format:check
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
pnpm build
pnpm audit
```

端到端测试使用独立的 4183 端口。要运行原生工具测试，请用 `AGENT_TABSET_CHROME_NATIVE` 指向 Chrome for Testing 155 可执行文件。缺少可用浏览器时该组会跳过。真实扩展联调另见[部署手册](docs/deployment-runbook.md)。

## 投稿和发布

1. 阅读 [Adapter 编写与投稿指南](docs/adapter-authoring.md)。准备条目、发布者、版本包与验证证据，构建后用 `pnpm validate:catalog` 校验。
2. 通过 PR 提交。维护者核验发布权和审核记录。已发布版本的摘要不可更改，修复需发布新版本。
3. 站点上线前按[部署与撤回手册](docs/deployment-runbook.md)完成配置。推送到 `main` 自动运行 [Code check](.github/workflows/code-check.yml)。核实托管日志保留天数并更新配置后，在 GitHub Actions 中选择 `main` 分支手动运行 [Release](.github/workflows/release.yml) 发布。

如发现安全问题，请[私密报告漏洞](https://github.com/crypto-2042/webmcp-market/security/advisories/new)，避免在公开 Issue 中披露敏感信息。

维护参考包括[目录契约](packages/catalog/README.md)、[上游快照升级](packages/contracts/README.md)和[依赖决策](docs/dependency-decisions.md)。请勿提交私钥、个人环境文件、内部站点配置或本地构建产物。
