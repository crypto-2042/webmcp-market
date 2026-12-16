import type { Guide } from './guides.ts';

export const englishGuides: readonly Guide[] = [
  {
    path: '/guides/get-started/',
    title: 'Get started with AgentTabset',
    description: 'Find a site, review its tools and use them in a Task.',
    intro:
      'Choose a native site or an adapter in the catalog. Native tools work without installing an adapter.',
    sections: [
      {
        heading: '1. Pair your agent and open a Task',
        body: '<p>Pair your agent in AgentTabset. Open the target site in a tab owned by your Task. Only that Task can call tools on the page. The market cannot see your pairing or Tasks.</p>',
      },
      {
        heading: '2. Review an adapter',
        body: '<p>Check the target site, version, risk, data destinations, host permissions and source. Verify a signing key independently on first use. On a handoff site, grant the market site access in AgentTabset Settings. Chrome grants site access beyond downloads.</p><p>Choose a compatible client if several respond. Click Install or Update to stage the package. Confirm the review in Settings and grant target permissions if needed. A download alone does not install anything.</p><p>For a download-only site, save the JSON. Developers can enable Debug mode, open Adapters in the developer panel, choose Import local adapter and select Review adapter.</p>',
      },
      {
        heading: '3. Discover tools and approve calls',
        body: '<p>Discover tools in your Task on a matching page. Check the input and risk before approving a call. Discover new tools again after updates.</p>',
      },
      {
        heading: '4. Update or revoke access',
        body: '<p>Return to the detail page to check for updates. Review each update, downgrade or reinstall explicitly. Disable or remove installed adapters in Settings.</p><p id="native-revoke">For native tools, revoke site access or remove the corresponding script in the extension. Reload the tab if necessary.</p>',
      },
    ],
  },
  {
    path: '/guides/publish/',
    title: 'Contribute an adapter',
    description: 'Build, verify and submit a versioned adapter package.',
    intro:
      'Start with the adapters/_template directory in the market repository. Use a separate adapter ID for each origin.',
    sections: [
      {
        heading: '1. Describe your tools',
        body: '<p>Copy the template to adapters/my-site. In adapter.json, set schemaVersion to 3, choose a stable ID and version, and set origin to the exact scheme, host and port without a trailing slash. Declare domRead, domWrite, network, openTabs and storage. List up to 32 network origins.</p><p>Give each tool a name, description and object inputSchema. Use readOnlyHint only for reads. The default risk is WRITE. Flag consequential actions explicitly. Limit page scope with a pathMatches template such as /items/:id. Each parameter matches one segment. Case and trailing slashes matter. Omit the template to cover the entire origin.</p>',
      },
      {
        heading: '2. Register callbacks',
        body: '<p>In index.js bind each declared name to a callback. Validate arguments, respect cancellation and return JSON. Keep page access inside callbacks.</p><pre><code>toolManager.registerTool({\n  name: "read_page_title",\n  execute(_args, { signal }) {\n    signal.throwIfAborted();\n    return { title: document.title };\n  }\n});</code></pre>',
      },
      {
        heading: '3. Build and verify',
        body: '<pre><code>pnpm build\npnpm adapter:pack adapters/my-site/adapter.json adapters/my-site/index.js package.json.new</code></pre><p>Use a fresh output path. The market parses the manifest and source without running them. Keep optional Ed25519 signing keys outside the repository. Signed updates must keep the same key and increase the version.</p><p>Review the package in a compatible AgentTabset extension. Test tool discovery on matching and excluded pages. Record the environment, date and evidence.</p>',
      },
      {
        heading: '4. Open a pull request',
        body: '<p>Add the entry under content/entries and the publisher under content/publishers. Place package.json and release.json under content/releases/&lt;id&gt;/&lt;version&gt;/. Include provenance, license, verification, data use and review records. Ask maintainers to verify ownership. Run pnpm validate:catalog before submitting.</p><p>Never change published bytes or reuse a withdrawn version. Native sites need an entry, domains and verification instead of a package.</p>',
      },
    ],
  },
  {
    path: '/guides/troubleshooting/',
    title: 'Troubleshooting',
    description: 'Resolve extension handoff issues.',
    intro:
      'If delivery is uncertain, check the extension panel for a pending review before retrying.',
    sections: [
      {
        heading: 'No response from the extension',
        body: '<p>Check that the extension is enabled, the origin matches the configured market and the client supports the bridge on adapter pages. Return to the page or select Check again. If several clients respond, select one before sending. Download-only builds offer JSON files.</p>',
      },
      {
        heading: 'Handoff errors',
        body: `<dl>
<dt>INVALID_ARGUMENT</dt><dd>Check the package format and size with the author.</dd>
<dt>ADAPTER_OFFER_REJECTED</dt><dd>Check the allowed origin and download availability.</dd>
<dt>HOST_PERMISSION_REQUIRED</dt><dd>Grant the market site access in Settings.</dd>
<dt>ADAPTER_OFFER_BUSY</dt><dd>Finish the pending download or review first.</dd>
<dt>ADAPTER_OFFER_RATE_LIMITED</dt><dd>Wait at least ten seconds between attempts, including failures.</dd>
<dt>ADAPTER_INTEGRITY_FAILED</dt><dd>Stop using the package and notify the maintainer about the digest mismatch.</dd>
<dt>REQUEST_TIMEOUT / INTERNAL_ERROR</dt><dd>Check the panel. The package may already be staged. Treat unknown or malformed responses as unconfirmed too.</dd></dl>`,
      },
      {
        heading: 'Pending installation',
        body: '<p>Confirm the review in Settings. The extension may need separate target site access. Return to the detail page to refresh the reported state.</p>',
      },
    ],
  },
  {
    path: '/privacy/',
    title: 'Privacy and logs',
    description: 'Understand local filtering, extension queries and hosting logs.',
    intro: 'This static site has no accounts, analytics or third-party scripts.',
    sections: [
      {
        heading: 'Search and hosting',
        body: '<p>Filtering runs in your browser. The public index is fetched from this origin. Filters appear in the URL. Opening a shared URL can expose them in hosting logs along with the IP address, time, request path and user agent. The host controls retention.</p>',
      },
      {
        heading: 'Extension status',
        body: '<p>In handoff mode, only adapter detail and version pages query compatible clients for the current adapter via same-origin window.postMessage. Responses can include the installed version, digest, enabled state, extension version and download access. Checks run on load and when returning to the page. Client selection stays in memory.</p><p>The market does not enumerate installations, read Task data or browsing history, or store installation status in cookies or local storage.</p>',
      },
      {
        heading: 'Downloads and external links',
        body: '<p>When you request handoff, the extension downloads and verifies the package and stages it for review. Installation requires your confirmation. External links can take you to sites with their own privacy practices.</p>',
      },
    ],
  },
];
