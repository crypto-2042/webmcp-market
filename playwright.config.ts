import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end configuration.
 *
 * The site is served over HTTP from a real origin rather than opened via `file://` or
 * `about:blank`. That is not a convenience: `crypto.subtle` and `crypto.randomUUID` are
 * unavailable in a non-secure context, so a file-based harness would silently skip the
 * code paths that use WebCrypto.
 */
/**
 * Chrome 155, which is the first local browser that exposes `document.modelContext`.
 *
 * Resolved from the sibling AgentTabset checkout, where the browser baseline is installed,
 * and overridable so another machine can point at its own copy. The native tests report
 * an explicit skip when the selected browser is unavailable.
 */
function nativeChrome(): string | undefined {
  const override = process.env['AGENT_TABSET_CHROME_NATIVE'];
  if (override !== undefined) return override;
  // The browser baseline installed by the sibling AgentTabset checkout.
  const home = process.env['HOME'] ?? '';
  const candidates = [
    `${process.cwd()}/../AgentTabset/.cache/chrome/155.0.8054.0/mac-arm64/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
    ...(home === ''
      ? []
      : [
          `${home}/.cache/agent-tabset/chrome/155.0.8054.0/mac-arm64/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
        ]),
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

/**
 * Launch options for the native-tools project.
 *
 * `executablePath` is only set when a suitable browser was found, because assigning an
 * explicit `undefined` is not the same as omitting the property under
 * `exactOptionalPropertyTypes`.
 */
function nativeLaunchOptions() {
  const chrome = nativeChrome();
  const args = ['--enable-features=WebMCPTesting', '--enable-blink-features=WebMCP'];
  return chrome === undefined ? { args } : { executablePath: chrome, args };
}

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: '.generated/playwright/results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  retries: process.env['CI'] === undefined ? 0 : 1,
  reporter: process.env['CI'] === undefined ? 'list' : 'github',
  use: {
    baseURL: 'http://127.0.0.1:4183',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      // The native WebMCP tests need Chrome 155 and its testing flags, so they run only in
      // the project below. Excluding them here keeps an ordinary run from reporting them
      // as skipped passes.
      testIgnore: ['**/native-tools.spec.ts'],
    },
    {
      // The full chain through the real extension. Excluded from the default run: it needs
      // the built extension, the built gateway and Chrome 155, none of which are committed.
      name: 'native-chain',
      testDir: 'tests/integration',
      testMatch: ['**/native-chain.spec.ts'],
      // Its own server: the test serves `.generated/sites/fixture` on a free port so the page origin is
      // a secure context the extension can be granted.
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'native-tools',
      testMatch: ['**/native-tools.spec.ts'],
      metadata: { chromeMajor: 155 },
      use: {
        ...devices['Desktop Chrome'],
        // Keep Chrome's normal popup policy for both activated and unattended calls.
        launchOptions: {
          ...nativeLaunchOptions(),
          ignoreDefaultArgs: ['--disable-popup-blocking'],
        },
      },
    },
  ],
  webServer: {
    command:
      'node scripts/preview.ts --out-dir .generated/sites/fixture --mount /handoff=.generated/sites/fixture-handoff --port 4183',
    url: 'http://127.0.0.1:4183/',
    reuseExistingServer: false,
    stdout: 'pipe',
  },
});
