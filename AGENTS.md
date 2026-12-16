# 项目约束（AGENTS）

面向在本仓库工作的 AI Agent 与贡献者。本文是硬约束，不是建议。

## 1. 不可协商的安全边界

| 约束                                          | 原因                                                                                                      |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **绝不执行**投稿的 Adapter source             | 市场只解析、校验、计算摘要。`parseAdapterBundle` 不执行代码，任何"顺手 eval 一下"都是越界                 |
| 绝不把目录字段插入 `innerHTML`                | 所有文本经 `escapeHtml`；React 侧 `dangerouslySetInnerHTML` 被 ESLint 禁止                                |
| 绝不引入内联 `<script>` 传数据                | CSP 是 `script-src 'self'` 且无 `unsafe-inline`。用 `<script type="application/json">` 或 `data-*`        |
| 绝不放宽 CSP                                  | 不得加入 `unsafe-eval` / `unsafe-inline` / 第三方脚本源                                                   |
| 绝不在发布路径设置 `AGENT_TABSET_ALLOW_DIRTY` | 它会让未审核的工作区 schema 进入产物，使 lock 的 revision 保证失效                                        |
| 绝不从 URL 参数、DOM 或索引读取 extension ID  | 只能来自构建配置。否则页面能指向任意扩展                                                                  |
| 绝不从隐式信号推断安装状态                    | 不读 localStorage/Cookie、不枚举其它条目、不把"已下载"记为"已安装"；仅详情/版本页可查询当前条目的同源状态 |
| 从未知响应推导状态                            | 未知错误码 / 畸形响应一律 `unconfirmed`，绝不当作 `failed` 或 `staged`                                    |

## 2. 数据与契约

- 目录 schema 与共享包 schema **都不允许**手写第二份。Adapter schema 来自
  `packages/contracts/agent-tabset.lock.json` 固定的上游提交。
  构建默认校验并编译由该提交导出的源码快照。
- **`valibot` 版本必须与上游完全一致**。页面用与扩展相同的 schema 对象校验响应；
  版本不同即两个校验器。`contracts:prepare` 会断言。
- `packages/catalog` **保持环境无关**：其 tsconfig 刻意不含 `"types": ["node"]`，
  所以 `node:` import 或 `process` 引用会编译失败。需要 Node 能力的代码放
  `scripts/` 或 `packages/contracts/`。
- 构建产物字段（`packagePath` / `packageBytes` / `*Digest` / `manifest`）
  **一律从实际包派生**，不接受投稿覆盖。
- digest 必须调用共享 `adapterDigests`，**不得**自行对文件字节做 SHA-256 ——
  canonical digest 是 `sha256([manifest, sourceDigest])`，不是文件哈希。
- **发布基线必须受保护且失败即阻断**。`config/release-baseline.json` 是受版本控制的
  已发布摘要记录；缺失或损坏都是发布失败，不得当作首次发布重置。
- **发布权映射必须被消费**。`content/ownership.json` 为每个 Adapter 声明 publisher；
  构建会校验它与条目、release 和 publisher 记录一致。`contributorAccounts` 的人工核验
  仍由维护者在 PR 中完成，不能由构建自动替代。

## 2.1 本站自身的原生 WebMCP 工具

本站**也是一个原生 WebMCP 站点**。默认注册两个只读目录工具
（`apps/web/src/lib/marketplace-tools.ts`）；Adapter 详情页另外注册一个页面级动作工具
（`apps/web/src/lib/site-action-tools.ts`）：

| 工具               | 作用域                          | 作用                                                     |
| ------------------ | ------------------------------- | -------------------------------------------------------- |
| `search_webmcp`    | 所有路由                        | 按全文与 `kind`/`category`/`status`/`domain` 检索目录    |
| `get_webmcp`       | 所有路由                        | 按 `entryId` 读取单条条目的公开详情                      |
| `open_target_site` | 仅 Adapter 详情页（含本地预览） | 尝试激活站点链接；只报告点击已派发，不确认新标签页已打开 |

约束：

- **目录工具只读**。`search_webmcp` / `get_webmcp` 注册时必须带
  `annotations: { readOnlyHint: true }`；调用不得产生副作用。不得把动作塞进这两个工具。
- **动作工具如实标注**。`open_target_site` 会打开新标签页，注册时必须带
  `annotations: { readOnlyHint: false }`，不能冒充只读工具。
- **动作结果不得冒充已打开**。返回必须区分“点击已派发”和“新标签页已确认”，页面
  无法确认打开时不得把整个动作报告为成功；浏览器可能因缺少用户激活而拦截。
- **动作工具只点生成器链接**。仅当页面存在生成器写入的 `data-site-open` 链接时注册；
  参数只能是页面已渲染 origin 的枚举，绝不接受任意 URL，也不把参数当作导航目标。
- **目录工具只读已公开数据**。它们读取的是 `/catalog/v1/index.json`，与页面同源同数据，
  不得读取页面内容、DOM 或任何用户状态。动作工具为定位链接只读取生成器链接属性，
  另外可以读取 `visibilityState`、`hasFocus`、`userActivation` 与 `hasBeenActive` 来
  说明点击是否具备短暂用户激活；不得借此读取或回传其它页面内容或用户状态。
- **不探测安装状态**。不得因为工具被调用而推断或回报扩展、安装或 Task 的存在；
  `open_target_site` 只点击链接，不接触扩展桥接。
- **必须按方法调用**。`document.modelContext` 的方法经 brand check，
  用 `Reflect.get` 取出后单独调用会抛 `Illegal invocation`；必须绑定 `this`
  （统一走 `apps/web/src/lib/model-context.ts`）。
- **缺失是正常的**。`modelContext` 只在安全上下文且浏览器支持 WebMCP 时存在，
  注册必须 best-effort，绝不能让页面其余部分依赖它。目录工具和动作工具必须分别容错，
  一个注册失败不得阻止另一个。
- **索引是公开契约**。`detail` 块只能包含已发布在条目页上的事实；
  包字节、Adapter source、审核记录、投稿元数据**永不**进入索引
  （`tests/unit/web/native-tools.test.ts` 有对应断言）。

## 3. 站点结构

- 页面内容**构建期生成**。关闭 JS 必须能阅读详情、浏览版本、下载文件。
- React 只做增强岛。**岛的初始渲染必须与生成器输出文本一致** ——
  `tests/e2e/render-parity.spec.ts` 是强制门禁，失败即阻断。
- 岛组件必须渲染生成器放进 island 的**全部**元素。React 会替换 island 子节点，
  漏渲染的元素会在水合时消失（曾导致下载链接消失）。
- 每个路由生成独立 `index.html`，**不依赖 SPA rewrite**。
- 托管必须支持自定义响应头。**GitHub Pages 不合规**（无法设置 `no-store` 与 CSP）。
- 生成器读 Vite asset manifest 取真实 hash 名，**不猜文件名**。

## 4. 目录数据

- 正式内容在 `content/`。**`tests/fixtures/` 下的内容永不进入 `dist/`**，
  且 `check:release` 会断言 fixtures 未泄漏。
- 已发布的 `adapterId@version` 的摘要**永远不可改变**。修复必须发新版本。
- 已撤回版本不得通过重新发布同一版本号复活。
- 空目录是合法状态，渲染空状态即可；**不得**用虚构审核记录填充。

## 5. 可复现性

- 排序用**码点比较**，不用 `localeCompare`（collation 依赖 ICU 数据，会跨机器不同）。
- 生成的索引**不含构建时间戳或随机数**。
- 依赖精确固定（`.npmrc` 的 `save-exact=true`），CI 用 `--frozen-lockfile`。
- 新依赖必须写进 `docs/dependency-decisions.md`。

## 6. 变更流程

| 变更类型                                            | 要求                                                 |
| --------------------------------------------------- | ---------------------------------------------------- |
| `content/`                                          | 走 PR 检查（无 secret，只取内容文件）                |
| `scripts/` `packages/` `apps/` `.github/` `config/` | code-check（无 secret）+ 维护者审核（CODEOWNERS）    |
| 升级 lock 的 revision                               | 按 `packages/contracts/README.md` 的步骤，并记录差异 |

## 7. 提交前必须通过

```bash
pnpm typecheck && pnpm lint && pnpm format:check
pnpm test          # 单元
pnpm test:e2e      # 端到端（会先构建两个 fixture）
pnpm build
```

`pnpm test:integration` 额外验证与真实扩展的链路，需要**已构建**的跨仓库构件，
因此不在上面的门禁内，需要时单独运行：

```bash
export AGENT_TABSET_SOURCE_DIR=/path/to/AgentTabset
pnpm test:integration
```

`pnpm test:e2e` 显式指定 `--project`。**不要**改成裸 `playwright test`：
那会把集成项目一起跑起来，让普通端到端套件依赖扩展构建产物。

**不得**用 `skipLibCheck`、`@ts-ignore`、放宽 schema 或删除断言来让检查通过。
`@ts-expect-error` 在测试中允许（用于断言类型确实不兼容），生产代码不允许。

## 8. 报告纪律

- 模拟通过**不等于**通过。stub 驱动的结果必须标注为模拟。
- 未运行的项目写「未验证」，不写「通过」。
- 缺少 HTTPS 环境时标 blocked，**不**用 mock fetch / HTTP / 忽略 TLS 冒充真实联调。
- 只声明实际观察到的行为。
