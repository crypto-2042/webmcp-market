import { localizedPath, t } from '../i18n.ts';
import { escapeHtml } from '../html.ts';

/**
 * Maintainer-controlled guide content.
 *
 * These strings live in code rather than in the catalog on purpose. If guides came from
 * catalog records, a contributor could inject template content through a submission field
 * — which is exactly the boundary the schema keeps closed.
 *
 * The error code list is reproduced from the extension contract so a reader can find the
 * recovery step for the exact code the extension reports.
 */

export interface GuideSection {
  readonly heading: string;
  readonly body: string;
}

export interface Guide {
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly intro: string;
  readonly sections: readonly GuideSection[];
}

const ERROR_CODES: readonly { readonly code: string; readonly action: string }[] = [
  {
    code: 'INVALID_ARGUMENT',
    action: '包格式或体积不合格。下载 JSON 留档，或联系作者确认包是否完整。',
  },
  {
    code: 'ADAPTER_OFFER_REJECTED',
    action: '移交被拒绝。可能是来源不允许或下载失败；按本页指引检查后手动重试。',
  },
  { code: 'HOST_PERMISSION_REQUIRED', action: '缺少市场下载权限。到扩展 Settings 授权后重试。' },
  {
    code: 'ADAPTER_OFFER_BUSY',
    action: '已有下载或待审查项。先到侧栏处理当前审查，不要自动重试。',
  },
  {
    code: 'ADAPTER_OFFER_RATE_LIMITED',
    action: '距上次下载不足 10 秒。等待至少 10 秒后由你再次点击。',
  },
  {
    code: 'REQUEST_TIMEOUT',
    action: '超出下载时间预算，结果不确定。先查看面板是否已有待审查项，再决定是否重试。',
  },
  {
    code: 'ADAPTER_INTEGRITY_FAILED',
    action: '内容校验失败，摘要不匹配。请联系维护者，不要使用该包。',
  },
  {
    code: 'INTERNAL_ERROR',
    action: '未分类的内部失败，结果未确认。查看面板，不要据此判断未安装。',
  },
];

function errorCodeTable(): string {
  const rows = ERROR_CODES.map(
    (item) =>
      `            <tr><th scope="row"><code>${escapeHtml(item.code)}</code></th><td>${escapeHtml(item.action)}</td></tr>`,
  ).join('\n');
  return `        <div class="table-wrap">
          <table>
            <caption>扩展可能返回的错误码及对应动作</caption>
            <thead><tr><th scope="col">错误码</th><th scope="col">你可以做什么</th></tr></thead>
            <tbody>
${rows}
            </tbody>
          </table>
        </div>`;
}

export const GET_STARTED_GUIDE: Guide = {
  path: '/guides/get-started/',
  title: '入门：从查找到使用',
  description: '配对、授权、Task、工具发现与审批的完整流程。',
  intro:
    '本文说明从浏览目录到在 Task 中调用工具的完整流程。每一步都由你显式确认，本站不会替你安装或在后台执行任何东西。',
  sections: [
    {
      heading: '1. 让扩展与 Agent 配对',
      body: `<p>
        先在 AgentTabset 中完成与你所用 Agent 的配对。配对是扩展与外部 Agent 之间的连接，
        与本站无关：本站不参与、也无法观察这个过程。
      </p>
      <p>配对完成后，扩展侧栏应能显示当前 Task 列表。</p>`,
    },
    {
      heading: '2. 建立 Task 并拥有页面',
      body: `<p>
        Task 是权限的归属单位。Adapter 的工具只能作用于「被该 Task 拥有」的标签页；
        没有归属关系时，工具不会执行。
      </p>
      <p>
        这意味着打开目标网站这一步不能省略：即使 Adapter 已安装，
        若当前页面不属于任何 Task，工具调用仍会被拒绝。
      </p>`,
    },
    {
      heading: '3. 授予市场下载权限',
      body: `<p>
        若本站以移交模式运行，你需要先在扩展 Settings 中授予市场来源的下载权限。
        该按钮会直接请求 Chrome 的站点权限；拒绝只影响本站移交，仍可下载 JSON 留档。
      </p>
      <p class="notice">
        这个授权是共享的站点访问权限，Chrome 不会把它限定为「只能下载」。
        扩展 UI 不应声称它只用于下载。
      </p>`,
    },
    {
      heading: '4. 在详情页检测并安装/更新',
      body: `<p>
        打开 Adapter 详情页或具体版本页后，若本站以移交模式运行且浏览器中有兼容客户端，
        页面会通过同源的 <code>window.postMessage</code> 桥接
        （<code>webmcp-marketplace-v1</code>）查询<strong>当前这一个条目</strong>的本地状态，
        并按结果给出主操作：
      </p>
      <ul>
        <li><strong>安装 AgentTabset 插件</strong>：没有客户端应答。安装后回到本页会自动重新检测。</li>
        <li><strong>安装 Adapter</strong>：客户端可用，但本地没有该 Adapter。</li>
        <li><strong>更新 Adapter（vX → vY）</strong>：本地是旧版本。</li>
        <li><strong>已安装 vX</strong>：版本与包摘要一致，无需重复安装；停用时按提示到 Settings 启用。</li>
        <li><strong>降级 / 重新安装</strong>：本地是更高版本，或同版本但包摘要不同，需要你显式点击。</li>
      </ul>
      <p>
        若同时安装了多个兼容客户端（例如官方版与本地二开版），操作区会显示客户端选择器；
        「安装 / 更新」只会发送给当前选中的客户端。本站不绑定任何固定的 Chrome 扩展 ID，
        也不会从 URL 读取客户端标识。
      </p>
      <p>
        仍可下载 JSON。在 AgentTabset 设置中开启 Debug mode，再到开发者面板的
        Adapters 区展开 Import local adapter，选择 JSON 后点击 Review adapter。
      </p>
      <p>
        首页与原生站点页不会发起桥接消息，避免枚举已安装的 Adapter。
      </p>`,
    },
    {
      heading: '5. 人工审查',
      body: `<p>
        点击安装/更新后，扩展会下载并校验包，然后自动打开或聚焦 Settings 的
        Adapters 审查区。请核对名称、版本、目标域名、工具与风险，以及来源摘要；
        确认后才会进入安装。
      </p>
      <p>
        安装本身不会执行 Adapter 代码。执行只发生在工具的某次调用中。
        你在 Settings 确认后回到详情页，页面会重新检测并显示「已安装」。
      </p>`,
    },
    {
      heading: '6. 发现工具并批准调用',
      body: `<p>
        安装后进入目标网站，在 Task 中显式发现工具。工具不会自动执行，
        每次调用仍受风险等级与审批策略约束。
      </p>
      <p>新版本带来的新工具需要重新发现并批准，不会沿用旧的批准记录。</p>`,
    },
    {
      heading: '7. 更新与停用',
      body: `<p>
        本站不会自动安装或静默更新。详情页会检测到本地版本较旧并提示
        「更新 Adapter（vX → vY）」；每次更新仍需你点击并由扩展人工审查。
      </p>
      <p>
        要停止使用，请在扩展 Settings 中 disable 或 remove 对应 Adapter，必要时重新加载页面。
        停用后详情页会显示「已安装 vX（已停用）」。本站无法远程停用任何已安装内容。
      </p>
      <p id="native-revoke">要停止使用原生站点工具，请在扩展中移除对应的站点授权或脚本，必要时重新加载页面。
      </p>`,
    },
  ],
};

export const PUBLISH_GUIDE: Guide = {
  path: '/guides/publish/',
  title: 'Adapter 编写与投稿指南',
  description: '编写 Adapter 工具，声明页面范围，在 AgentTabset 验证并向市场投稿。',
  intro:
    '从一个读取页面标题的工具开始，完成 manifest、源码、打包和验证。准备好包和目录记录后，通过拉取请求投稿。',
  sections: [
    {
      heading: '1. 声明工具与适用页面',
      body: `<p>
        新 Adapter 使用 manifest v3。<code>origin</code> 是站点的精确协议、主机和端口，
        不含路径或尾斜杠。<code>capabilities</code> 的五个字段都必须如实声明。
        每个工具都需要 <code>description</code> 和对象类型的 <code>inputSchema</code>；
        可选 <code>title</code>、<code>outputSchema</code>、<code>annotations</code>、
        <code>risk</code> 和 <code>pathMatches</code>。
      </p>
      <p>把下面的合成示例保存为 <code>adapter.json</code>，开发时替换为目标站点和工具。</p>
      <pre><code>{
  "schemaVersion": 3,
  "id": "example-page-title",
  "name": "Example Page Title",
  "version": "1.0.0",
  "origin": "https://example.test",
  "entry": "index.js",
  "capabilities": {
    "domRead": true,
    "domWrite": false,
    "network": [],
    "openTabs": false,
    "storage": false
  },
  "tools": [
    {
      "name": "read_page_title",
      "title": "读取页面标题",
      "description": "读取当前页面标题。",
      "pathMatches": "/browse/:id",
      "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
      "outputSchema": { "type": "object", "required": ["title"] },
      "annotations": { "readOnlyHint": true }
    }
  ]
}</code></pre>
      <p>
        <code>pathMatches</code> 是完整路径模板：参数 <code>:id</code> 只占一个非空路径段，
        匹配区分大小写和尾斜杠并忽略查询参数。只有模板包含 <code>#</code> 时才拼接
        hash 路由并移除其查询后缀，例如 <code>/app/#/browse/:issueKey</code>。
        省略时适用于该 origin 的全部页面。旧版 v1 包继续使用原来的
        <code>matches</code> / <code>excludeMatches</code>，v2 包继续按原来的正则说明
        保留；v3 不再接受作者提供的正则。
      </p>
      <p>
        风险取共享解析器的归一化结果：显式 <code>CONSEQUENTIAL</code> 或
        <code>consequentialHint: true</code> 优先；其余工具只有明确
        <code>readOnlyHint: true</code> 且没有显式 <code>WRITE</code> 才是 READ，默认 WRITE。
        <code>network</code> 填最多 32 个规范 origin。能力是作者声明，审核页会另列
        Chrome 实际主机授权。
      </p>
      <p class="notice">
        市场构建用锁定的共享契约校验 v3 包。导入和调用时请使用支持 v3 的 AgentTabset 2.4 及以上扩展。
      </p>`,
    },
    {
      heading: '2. 编写工具回调',
      body: `<p>
        把源码保存为独立的 UTF-8 <code>index.js</code>。AgentTabset 在隔离的
        USER_SCRIPT 世界提供 <code>toolManager.registerTool({ name, execute })</code>，
        把处理函数绑定到 manifest 中已声明的工具名。旧的
        <code>agentTabset.registerTool</code> 不能用于 v3。
      </p>
      <pre><code>toolManager.registerTool({
  name: 'read_page_title',
  execute(_args, { signal }) {
    signal.throwIfAborted();
    return { title: document.title };
  },
});</code></pre>
      <p>
        也可以绕过静态清单，在源码顶层调用
        <code>defineTool({ name, description, inputSchema, ... })</code> 并交给上游
        <code>pnpm adapter:pack</code> 提取字面量；交付给市场的最终包必须已经含完整
        <code>tools</code>，市场打包器不执行或导入源码来提取定义。
      </p>
      <p>
        将页面读取、网络请求和写操作放在对应回调中。有参数的工具在回调内校验输入，
        异步操作传入 <code>signal</code> 并处理取消，结果返回可序列化的 JSON。
        按实际行为选择风险与 <code>annotations</code>。
        本地依赖应预先打包进脚本，源码请保持可审查。
      </p>`,
    },
    {
      heading: '3. 打包与验证',
      body: `<p>在安装好依赖的市场仓库根目录运行，将示例目录替换为你的目录：</p>
      <pre><code>pnpm adapter:pack adapters/my-site/adapter.json adapters/my-site/index.js my-site.package.json</code></pre>
      <p>
        输出路径须是新文件。包只含 <code>manifest</code> 和 <code>source</code>。
        源码上限 256 KiB，包上限 516096 字节。市场流水线只解析、校验并计算摘要。
        需要签名时，把 Ed25519 私钥 PEM 放在仓库外，并通过
        <code>AGENT_TABSET_SIGNING_KEY</code> 指向它；签名使用共享契约定义的载荷，
        市场与扩展都会先验证签名再接受包。未签名包可以发布，但界面会明确标注“未签名”。
        已签名包升级时不能移除签名或更换公钥，新版本号必须更高。
      </p>
      <p>
        通过 AgentTabset 设置导入包并确认审查。在真实目标站点建立 Task、归属标签页并发现工具。
        验证匹配页面可调用，范围外页面无法发现或继续调用已有工具句柄。
        记录 Chrome、AgentTabset、操作系统、时间和证据链接。
      </p>
      <p><a href="/guides/get-started/">AgentTabset 使用入门</a></p>`,
    },
    {
      heading: '4. 提交目录与版本记录',
      body: `<pre><code>content/entries/&lt;adapterId&gt;.json
content/releases/&lt;adapterId&gt;/&lt;version&gt;/package.json
content/releases/&lt;adapterId&gt;/&lt;version&gt;/release.json
content/publishers/&lt;publisherId&gt;.json</code></pre>
      <ul>
        <li>目录条目用 <code>kind: "adapter"</code>，其 <code>entryId</code> 与 manifest 的 <code>id</code> 相同。可用条目的 <code>recommendedVersion</code> 指向已发布版本。</li>
        <li>版本记录填写来源提交、许可证、最低扩展版本、真实验证、数据去向及审核记录。使用共享 <code>adapterDigests</code> 和序列化器，从包计算路径、字节数、摘要与 manifest，由市场重新核对。</li>
        <li>首次投稿时补充发布者记录。维护者依据 <code>content/ownership.json</code> 和 PR 审核确认发布者归属。</li>
      </ul>
      <p>
        在市场仓库运行 <code>pnpm validate:catalog</code> 并提交 PR。
        更新时沿用 ID，创建新版本目录，重新验证后再调整推荐版本。
        已发布包的摘要保持不变。撤回版本会停止分发，已安装副本由用户在扩展中停用或移除。
      </p>
      <p>
        原生 WebMCP 站点使用 <code>kind: "native"</code>，提交站点入口、域名和验证记录。
        该类型无需 Adapter 包或版本记录。
      </p>`,
    },
  ],
};

export const TROUBLESHOOTING_GUIDE: Guide = {
  path: '/guides/troubleshooting/',
  title: '故障排查',
  description: '扩展返回的错误码，以及每种情况下应该做什么。',
  intro:
    '移交过程可能失败。本文列出扩展会返回的封闭错误码集合，以及每个码对应的动作。本站不会展示底层异常，也不需要你提供任何诊断信息。',
  sections: [
    {
      heading: '错误码与动作',
      body: `<p>
        扩展只返回下列固定错误码。未知的错误码按「未确认送达」处理，
        本站不会据此断言「未安装」。
      </p>
${errorCodeTable()}`,
    },
    {
      heading: '结果不确定时怎么办',
      body: `<p>
        超时、通道断开或响应格式异常时，包<strong>可能已经</strong>被暂存。
        正确做法是先查看扩展面板是否已有待审查项，而不是立刻重试。
      </p>
      <p>
        重试前也请注意：同一来源的两次下载之间至少有 10 秒间隔，
        失败不会退还该间隔。
      </p>`,
    },
    {
      heading: '详情页显示「安装 AgentTabset 插件」',
      body: `<p>
        这表示页面没有收到任何兼容客户端的桥接应答：扩展未安装、已停用、未在
        <code>/adapters/*</code> 注入桥接，或当前浏览器不支持所需能力。安装并启用扩展后
        回到本页，或点击「重新检测」。
      </p>
      <p>
        本站无法读取你的扩展列表；这个判断只来自一次针对当前条目的同源只读查询，
        失败时也只会显示安装引导，不会断言「未安装」。
      </p>`,
    },
    {
      heading: '同时安装了多个兼容客户端',
      body: `<p>
        若官方版与二开版同时启用，详情页会出现客户端选择器。每个客户端各自返回当前条目的
        状态，切换后按钮与提示会随之更新；点击「安装 / 更新」只会把请求发给选中的客户端。
      </p>
      <p>
        客户端标识由页面在内存中分配，仅用于本次通信；本站不写 localStorage，
        也不从 URL 读取客户端标识。
      </p>`,
    },
    {
      heading: '页面一直没有反应',
      body: `<p>依次检查：</p>
      <ul>
        <li>当前页面来源是否与本站配置的来源完全一致。本地移交预览使用 <code>pnpm preview</code>，打开 <code>http://127.0.0.1:4173/</code>。</li>
        <li>扩展是否已安装并启用，以及在 Settings 中是否已授予市场下载权限。</li>
        <li>兼容客户端是否在该站点的 <code>/adapters/*</code> 页面注入了桥接；页面只接受同源消息。</li>
        <li>是否已有待处理的下载或审查占用（一次只允许一个）。</li>
        <li>若状态区显示「无法确认本地安装状态」，可手动点击移交重试，或先下载 JSON 留档。</li>
      </ul>
      <p>
        若页面只显示下载链接，查看提示确认是否为 download-only（仅下载）模式。
        要使用本地移交，需加载允许同一来源的 AgentTabset 开发版扩展。
      </p>`,
    },
    {
      heading: '点击安装/更新后装不上',
      body: `<p>
        移交成功只表示包已下载、校验并暂存，扩展随后会打开 Settings 审查区。
        安装还需要你在那里确认，并在需要时授予目标网站权限。
        缺少目标站点权限时安装会被拒绝，这与市场下载权限是两回事。
      </p>
      <p>
        普通用户没有「导入本地 JSON 文件」的设置项；本地导入只保留在 Debug 模式的
        开发者面板中。请以详情页的在线移交和 Settings 审查为准。
      </p>`,
    },
    {
      heading: '本站不会做的事',
      body: `<ul>
        <li>不会在首页或原生站点页探测安装状态，也不会读取你的安装列表或 Task 数据。</li>
        <li>不会因为探测失败就断言某个 Adapter 未安装。</li>
        <li>不提供静默或「一键安装」；安装始终需要你在扩展中确认。</li>
        <li>不自动安装更新，也不在后台轮询更新。</li>
        <li>不执行任何投稿或下载的代码。</li>
      </ul>`,
    },
  ],
};

export const PRIVACY_PAGE: Guide = {
  path: '/privacy/',
  title: '隐私与日志',
  description: '本站不采集遥测；搜索在浏览器本地完成。',
  intro:
    '本站是静态站点：没有账户、没有数据库、没有服务端应用逻辑。本文如实说明实际发生的数据流动，包括托管方会看到的常规访问日志。',
  sections: [
    {
      heading: '不采集什么',
      body: `<ul>
        <li>没有账户、登录或用户标识。</li>
        <li>没有遥测、分析脚本或第三方脚本。页面 CSP 只允许同源资源。</li>
        <li>不读取你的其他 Adapter、Task 数据或浏览历史。</li>
        <li>不把安装状态写入 Cookie、localStorage 或任何本地缓存。</li>
        <li>不记录「你下载了哪个包」作为安装事实。</li>
      </ul>`,
    },
    {
      heading: '详情页的状态查询',
      body: `<p>
        只有在 Adapter 详情页或版本页，页面才会向同源的兼容客户端查询
        <strong>当前这一个条目</strong>的状态：是否安装、版本、包摘要与是否启用，
        以及扩展版本和本站下载权限。查询通过 <code>window.postMessage</code> 在
        <code>webmcp-marketplace-v1</code> 频道发起，每次页面加载一次，切回页面时按
        至少 1 秒的间隔重新发起。
      </p>
      <p>
        页面只接受 <code>event.source === window</code> 且
        <code>event.origin === location.origin</code> 的应答，并按客户端返回的
        <code>providerId</code> 区分多个客户端。本站不绑定任何固定的 Chrome 扩展 ID，
        不把客户端标识写入 localStorage，也不从 URL 读取它。
      </p>
      <p>
        兼容客户端只在 <code>&lt;origin&gt;/adapters/*</code> 注入隔离世界桥接；
        扩展后台仍会校验 Chrome 报告的发送页来源与 URL。首页与原生站点页不发起查询，
        不能借此枚举已安装的 Adapter。
      </p>`,
    },
    {
      heading: '搜索与筛选在哪里进行',
      body: `<p>
        搜索与筛选完全在你的浏览器内完成。查询参数只写入地址栏用于分享与书签，
        重新打开或分享带查询参数的网址时，托管方可能在访问日志中看到这些参数。
      </p>
      <p>
        页面加载目录索引是一次普通的同源静态文件请求，不携带查询内容。
      </p>`,
    },
    {
      heading: '托管日志',
      body: `<p>
        本站由静态托管提供，托管方会像任何网站一样记录常规访问日志
        （例如来源 IP、请求路径、时间、User-Agent）。这类日志由托管方的策略决定，
        本站<strong>不能</strong>声称「没有任何网络日志」。
      </p>
      <p>
        页面本身不设置 Cookie，也不使用本地存储来推断你的状态。
      </p>`,
    },
    {
      heading: '移交时会发生什么',
      body: `<p>
        当你点击安装或更新时，页面会把包地址交给扩展，由扩展直接下载并校验，
        然后打开 Settings 审查页。下载请求不携带 Cookie 或身份信息，也不接受重定向。
      </p>
      <p>
        包如何审查与安装由扩展决定；本站不会把「已下载」记为「已安装」。
        切回详情页后，页面会重新查询当前条目的状态，以扩展返回的结果为准。
      </p>`,
    },
    {
      heading: '外部链接',
      body: `<p>
        指向作者仓库、证据页面等的链接会离开本站。本站对目标站点的隐私做法不作任何承诺，
        并且所有外链都不发送 Referer。
      </p>`,
    },
  ],
};

export const ALL_GUIDES: readonly Guide[] = [
  GET_STARTED_GUIDE,
  PUBLISH_GUIDE,
  TROUBLESHOOTING_GUIDE,
  PRIVACY_PAGE,
];

function relatedLinks() {
  return [
    { href: '/guides/get-started/', label: t('入门', 'Get started') },
    { href: '/guides/publish/', label: t('投稿', 'Contribute') },
    { href: '/guides/troubleshooting/', label: t('故障排查', 'Troubleshooting') },
    { href: '/privacy/', label: t('隐私', 'Privacy') },
  ];
}

export function renderGuide(guide: Guide): string {
  const isPrivacy = guide.path === '/privacy/';
  const crumbLabel = isPrivacy ? t('隐私', 'Privacy') : t('文档指南', 'Guides');
  const eyebrow = isPrivacy
    ? t('隐私与数据透明', 'Privacy and data')
    : t('使用文档', 'Documentation');

  const tocItems = guide.sections
    .map(
      (section, index) =>
        `            <li><a href="#section-${index}">${escapeHtml(section.heading)}</a></li>`,
    )
    .join('\n');

  const sections = guide.sections
    .map(
      (
        section,
        index,
      ) => `          <section id="section-${index}" class="surface-card guide-section">
            <h2>${escapeHtml(section.heading)}</h2>
            ${section.body}
          </section>`,
    )
    .join('\n');

  const related = relatedLinks()
    .map((item) => {
      const cls = item.href === guide.path ? ' class="is-current"' : '';
      return `<a href="${escapeHtml(localizedPath(item.href))}"${cls}>${escapeHtml(item.label)}</a>`;
    })
    .join('\n          ');

  return `      <section class="page-hero page-hero-reading">
        <div class="page-hero-inner">
          <nav class="breadcrumb" aria-label="${t('面包屑', 'Breadcrumb')}">
            <a href="${localizedPath('/')}">${t('目录', 'Catalog')}</a>
            <span class="breadcrumb-sep" aria-hidden="true">/</span>
            <span>${escapeHtml(crumbLabel)}</span>
          </nav>
          <p class="eyebrow">${escapeHtml(eyebrow)}</p>
          <h1>${escapeHtml(guide.title)}</h1>
          <p class="lede">${escapeHtml(guide.intro)}</p>
          <nav aria-label="${t('本页目录', 'On this page')}">
            <ul class="guide-toc">
${tocItems}
            </ul>
          </nav>
        </div>
      </section>

      <div class="page-body page-body-reading">
        <div class="surface-stack">
${sections}
        </div>
        <nav class="related-guides" aria-label="${t('相关文档', 'Related guides')}">
          <span class="related-guides-label">${t('相关：', 'Related')}</span>
          ${related}
        </nav>
      </div>`;
}
