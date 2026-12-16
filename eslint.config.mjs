import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.generated/**',
      'artifacts/**',
      'dist-fixture*/**',
      'dist-handoff/**',
      'docs/**',
      'packages/contracts/vendor/agent-tabset/**',
      '.npm-cache/**',
      '.pw-browsers/**',
    ],
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-ignore': true, 'ts-nocheck': true, 'ts-expect-error': false },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/prefer-nullish-coalescing': 'error',
      '@typescript-eslint/prefer-optional-chain': 'error',
      'no-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector: 'TSAsExpression > TSAsExpression',
          message: 'Do not bypass typing with double assertions.',
        },
      ],
      // Published page content is untrusted text. Rendering it as markup is the one
      // mistake that would turn a catalog field into script execution, so the escape
      // hatch is banned rather than reviewed case by case.
      'no-restricted-properties': [
        'error',
        {
          object: 'dangerouslySetInnerHTML',
          message: 'Catalog text must render as text, never as markup.',
        },
      ],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    // The plugin's top-level `recommended-latest` is still eslintrc-shaped (plugins as a
    // string array), which flat config rejects. `configs.flat` is the flat-config entry
    // point and carries the same rule set.
    extends: [reactHooks.configs.flat['recommended-latest']],
  },
);
