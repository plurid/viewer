import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
// AGENTS.md: nothing is permanently deleted outside the app's reviewed removal module and the
// test runs' cleanup of the folders they made.
const removalMessage =
  'Permanent removal is limited to src/desktop/operations/removal.ts. Use the native Trash, a named function there, or tools/temporary.ts in tests and tools.';
const removalCalls = ['rm', 'rmSync', 'rmdir', 'rmdirSync', 'unlink', 'unlinkSync'].join('|');
const removal = [
  { selector: `CallExpression[callee.name=/^(${removalCalls})$/]`, message: removalMessage },
  {
    selector: `CallExpression[callee.property.name=/^(${removalCalls})$/]`,
    message: removalMessage,
  },
];
const importType = {
  selector: 'TSImportType',
  message: 'Use a top-level import type declaration.',
};
// A module's dependencies are read in one place; re-exports may sit among them.
const importsFirst = {
  selector:
    'Program > :not(ImportDeclaration, ExportNamedDeclaration[source], ExportAllDeclaration) ~ ImportDeclaration',
  message: 'Place imports before other statements.',
};
// Text people read is written in sentences: a full stop, comma or colon, never an em dash.
const dashMessage = 'Use a full stop, comma or colon instead of an em dash.';
const noEmDash = [
  'Literal[value=/\u2014/]',
  'TemplateElement[value.raw=/\u2014/]',
  'JSXText[value=/\u2014/]',
].map((selector) => ({ selector, message: dashMessage }));
// The words CONTRIBUTING.md bans on reader pages pad interface text too.
const fillerMessage = 'Cut the filler word; say what it means.';
const filler = '/\\b(simply|useful|familiar|rather than)\\b/i';
const noFiller = [
  `Literal[value=${filler}]`,
  `TemplateElement[value.raw=${filler}]`,
  `JSXText[value=${filler}]`,
].map((selector) => ({ selector, message: fillerMessage }));
// The interface speaks US English, as macOS does. A stored value such as the 'cancelled' status is
// one word with no space, so only text that reads as a phrase is held to it; a British search
// alias opts out with an eslint-disable comment.
const spellingMessage = 'Use US spelling in interface text: color, center, gray, canceled.';
const british =
  '/\\b(aluminium|neighbour|colour|centre|behaviour|favourite|millimetre|centimetre|labell(ed|ing)|utilis|optimis|recognis)|\\bgrey\\b|\\s.*\\bcancell(ed|ing)\\b|\\bcancell(ed|ing)\\b.*\\s/i';
const usSpelling = [
  `Literal[value=${british}]`,
  `TemplateElement[value.raw=${british}]`,
  `JSXText[value=${british}]`,
].map((selector) => ({ selector, message: spellingMessage }));
// Page code is a typed function (tests/native/runtime/page-function.ts): a string escapes the type
// check and the formatter. Every harness and tool is written this way.
const pageCode = {
  selector:
    'CallExpression:matches([callee.name="evaluate"], [callee.property.name="evaluate"])' +
    '[arguments.0.type=/^(Literal|TemplateLiteral|TaggedTemplateExpression|BinaryExpression)$/]',
  message: 'Pass page code to evaluate through pageCall or tests/native/runtime/page.ts.',
};
// One way to name a module: `./` for the same folder and below, `@/`, `@tests/` and `@tools/` above
// it. Electron Forge loads its configuration, and what that imports, without tsconfig.json's paths.
const parentImport = {
  selector:
    ':matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression)' +
    '[source.value=/^(\\.\\.\\u002F)+(?!\\.\\.|assets\\u002F|package\\.json|mac-app-store|forge\\.config|vite)/]',
  message: 'Import from @/ (src), @tests/ or @tools/ instead of a parent folder.',
};
const typedPageFiles = ['tests/**/*.ts', 'tools/**/*.ts'];
export default tseslint.config(
  { ignores: ['.vite/**', 'out/**', 'node_modules/**'] },
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        importType,
        importsFirst,
        parentImport,
        ...noEmDash,
        ...noFiller,
        ...usSpelling,
        ...removal,
      ],
    },
  },
  {
    // A translation answers to its own language's spelling, which the catalog tests check.
    files: ['src/domain/language/*.ts'],
    ignores: ['src/domain/language/{languages,text}.ts'],
    rules: { 'no-restricted-syntax': ['error', importType, importsFirst, ...noEmDash] },
  },
  {
    files: ['tests/**/*.ts', 'tests/**/*.tsx', 'tools/**/*.ts', '*.ts'],
    rules: { 'no-restricted-syntax': ['error', importType, parentImport, ...removal] },
  },
  {
    files: typedPageFiles,
    rules: {
      'no-restricted-syntax': ['error', importType, parentImport, ...removal, pageCode],
    },
  },
  {
    files: ['src/renderer/**/*.ts', 'src/renderer/**/*.tsx', 'src/renderer.tsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'error' },
  },
  {
    // Type-aware: a promise nobody awaits loses its failure; `void` marks a deliberate one.
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    // the policy tests lint virtual fixtures that belong to no tsconfig
    ignores: ['src/**/*-fixture.ts', 'src/**/*-fixture.tsx'],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.main.json', './tsconfig.renderer.json', './tsconfig.preload.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: true }],
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true },
      ],
    },
  },
  {
    // A sandboxed preload may require only Electron, and since Electron 45 it has no Buffer or
    // immediate timers: such an import or global would fail when the window opens, not here.
    files: ['src/preload.ts', 'src/report-preload.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!electron$|electron/(renderer|common)$|\\.|@/)',
              allowTypeImports: true,
              message:
                'A sandboxed preload can require only electron, electron/renderer and electron/common.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...['Buffer', 'setImmediate', 'clearImmediate', 'require', 'process'].map((name) => ({
          name,
          message: 'Sandboxed preloads have no ' + name + ' since Electron 45.',
        })),
      ],
    },
  },
  {
    // Electron Forge loads these with its configuration, before any path alias exists.
    files: ['src/domain/previews/data/provision.ts', 'src/domain/previews/documents/embedded.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        importType,
        importsFirst,
        ...noEmDash,
        ...noFiller,
        ...usSpelling,
        ...removal,
      ],
    },
  },
  {
    files: ['tools/bundle-version.ts', 'tools/document-types.ts', 'tools/native-build/headers.ts'],
    rules: { 'no-restricted-syntax': ['error', importType, ...removal, pageCode] },
  },
  {
    files: ['tools/test-cleanup.ts'],
    rules: { 'no-restricted-syntax': ['error', importType, parentImport] },
  },
  {
    files: ['src/desktop/operations/removal.ts'],
    rules: { 'no-restricted-syntax': ['error', importType, importsFirst, ...noEmDash] },
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
);
