import { tr } from '@/domain/language/text';
import { bibliographyFormats } from '@/domain/previews/bibliography/formats';
import type { FileEntry } from '@/domain/contracts';

/** A language text is highlighted in: the files it is chosen for, and its Prism grammar. */
export interface TextLanguage {
  id: string;
  label: string;
  /** Prism's grammar id; none for plain text. */
  prism?: string;
  /** Lower-case extensions, without the dot. */
  extensions: string[];
  /** Whole file names, for files named by convention rather than by extension. */
  names?: string[];
}

/**
 * Common languages. Seven grammars were loaded and every other extension fell through
 * to a grammar name nothing defined, so Rust, Go, YAML and the rest showed plain. The table is the
 * one place a language is named: highlighting, the text preview's detection and the editor read it.
 */
export const textLanguages: TextLanguage[] = [
  {
    id: 'plaintext',
    label: tr('Plain text'),
    extensions: ['txt', 'log', 'text', 'org', ...bibliographyFormats],
  },
  {
    id: 'javascript',
    label: tr('JavaScript'),
    prism: 'javascript',
    extensions: ['js', 'mjs', 'cjs'],
  },
  { id: 'jsx', label: tr('JSX'), prism: 'jsx', extensions: ['jsx'] },
  {
    id: 'typescript',
    label: tr('TypeScript'),
    prism: 'typescript',
    extensions: ['ts', 'mts', 'cts'],
  },
  { id: 'tsx', label: tr('TSX'), prism: 'tsx', extensions: ['tsx'] },
  {
    id: 'json',
    label: tr('JSON'),
    prism: 'json',
    extensions: ['json', 'jsonc', 'json5', 'webmanifest', 'geojson', 'topojson'],
  },
  {
    id: 'html',
    label: tr('HTML'),
    prism: 'markup',
    extensions: ['html', 'htm', 'xhtml', 'vue', 'svelte'],
  },
  {
    id: 'xml',
    label: tr('XML'),
    prism: 'markup',
    extensions: ['xml', 'svg', 'plist', 'xsl', 'xsd', 'gpx', 'kml', 'urdf'],
  },
  { id: 'css', label: tr('CSS'), prism: 'css', extensions: ['css'] },
  { id: 'scss', label: tr('SCSS'), prism: 'scss', extensions: ['scss'] },
  { id: 'less', label: tr('Less'), prism: 'less', extensions: ['less'] },
  {
    id: 'markdown',
    label: tr('Markdown'),
    prism: 'markdown',
    extensions: ['md', 'markdown', 'mdx', 'rmd', 'qmd'],
  },
  { id: 'python', label: tr('Python'), prism: 'python', extensions: ['py', 'pyw', 'pyi'] },
  {
    id: 'bash',
    label: tr('Shell'),
    prism: 'bash',
    extensions: ['sh', 'bash', 'zsh', 'ksh'],
    names: ['.bashrc', '.bash_profile', '.zshrc', '.zprofile', '.zshenv', '.profile'],
  },
  { id: 'c', label: 'C', prism: 'c', extensions: ['c', 'h'] },
  { id: 'cpp', label: 'C++', prism: 'cpp', extensions: ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx'] },
  { id: 'csharp', label: 'C#', prism: 'csharp', extensions: ['cs', 'csx'] },
  { id: 'go', label: tr('Go'), prism: 'go', extensions: ['go'] },
  { id: 'rust', label: tr('Rust'), prism: 'rust', extensions: ['rs'] },
  { id: 'java', label: tr('Java'), prism: 'java', extensions: ['java'] },
  { id: 'kotlin', label: tr('Kotlin'), prism: 'kotlin', extensions: ['kt', 'kts'] },
  { id: 'swift', label: tr('Swift'), prism: 'swift', extensions: ['swift'] },
  {
    id: 'ruby',
    label: tr('Ruby'),
    prism: 'ruby',
    extensions: ['rb', 'rake', 'gemspec'],
    names: ['Gemfile', 'Rakefile'],
  },
  { id: 'php', label: tr('PHP'), prism: 'php', extensions: ['php', 'phtml'] },
  { id: 'sql', label: tr('SQL'), prism: 'sql', extensions: ['sql'] },
  { id: 'yaml', label: tr('YAML'), prism: 'yaml', extensions: ['yaml', 'yml'] },
  { id: 'toml', label: tr('TOML'), prism: 'toml', extensions: ['toml'] },
  {
    id: 'ini',
    label: tr('INI'),
    prism: 'ini',
    extensions: ['ini', 'cfg', 'conf'],
    names: ['.editorconfig', '.gitconfig'],
  },
  {
    id: 'docker',
    label: tr('Dockerfile'),
    prism: 'docker',
    extensions: ['dockerfile'],
    names: ['Dockerfile', 'Containerfile'],
  },
  { id: 'diff', label: tr('Diff'), prism: 'diff', extensions: ['diff', 'patch'] },
  { id: 'graphql', label: tr('GraphQL'), prism: 'graphql', extensions: ['graphql', 'gql'] },
  { id: 'lua', label: tr('Lua'), prism: 'lua', extensions: ['lua'] },
  { id: 'r', label: 'R', prism: 'r', extensions: ['r'] },
  { id: 'perl', label: tr('Perl'), prism: 'perl', extensions: ['pl', 'pm'] },
  {
    id: 'makefile',
    label: tr('Makefile'),
    prism: 'makefile',
    extensions: ['mk', 'mak'],
    names: ['Makefile', 'GNUmakefile', 'makefile'],
  },
  { id: 'scala', label: tr('Scala'), prism: 'scala', extensions: ['scala', 'sc'] },
  { id: 'dart', label: tr('Dart'), prism: 'dart', extensions: ['dart'] },
  { id: 'elixir', label: tr('Elixir'), prism: 'elixir', extensions: ['ex', 'exs'] },
  { id: 'erlang', label: tr('Erlang'), prism: 'erlang', extensions: ['erl', 'hrl'] },
  { id: 'haskell', label: tr('Haskell'), prism: 'haskell', extensions: ['hs', 'lhs'] },
  {
    id: 'clojure',
    label: tr('Clojure'),
    prism: 'clojure',
    extensions: ['clj', 'cljs', 'cljc', 'edn'],
  },
  { id: 'elm', label: tr('Elm'), prism: 'elm', extensions: ['elm'] },
  { id: 'zig', label: tr('Zig'), prism: 'zig', extensions: ['zig'] },
  { id: 'julia', label: tr('Julia'), prism: 'julia', extensions: ['jl'] },
  { id: 'ocaml', label: tr('OCaml'), prism: 'ocaml', extensions: ['ml', 'mli'] },
  { id: 'fsharp', label: 'F#', prism: 'fsharp', extensions: ['fs', 'fsi', 'fsx'] },
  { id: 'vbnet', label: tr('Visual Basic'), prism: 'vbnet', extensions: ['vb'] },
  {
    id: 'powershell',
    label: tr('PowerShell'),
    prism: 'powershell',
    extensions: ['ps1', 'psm1', 'psd1'],
  },
  { id: 'batch', label: tr('Batch'), prism: 'batch', extensions: ['bat', 'cmd'] },
  {
    id: 'cmake',
    label: tr('CMake'),
    prism: 'cmake',
    extensions: ['cmake'],
    names: ['CMakeLists.txt'],
  },
  {
    id: 'groovy',
    label: tr('Groovy'),
    prism: 'groovy',
    extensions: ['groovy', 'gradle'],
    names: ['Jenkinsfile'],
  },
  { id: 'nix', label: tr('Nix'), prism: 'nix', extensions: ['nix'] },
  { id: 'hcl', label: tr('HCL'), prism: 'hcl', extensions: ['tf', 'tfvars', 'hcl'] },
  { id: 'protobuf', label: tr('Protocol Buffers'), prism: 'protobuf', extensions: ['proto'] },
  { id: 'solidity', label: tr('Solidity'), prism: 'solidity', extensions: ['sol'] },
  { id: 'objectivec', label: tr('Objective-C'), prism: 'objectivec', extensions: ['m', 'mm'] },
  { id: 'nasm', label: tr('Assembly'), prism: 'nasm', extensions: ['asm', 'nasm'] },
  { id: 'properties', label: tr('Properties'), prism: 'properties', extensions: ['properties'] },
  { id: 'rest', label: 'reStructuredText', prism: 'rest', extensions: ['rst'] },
  { id: 'asciidoc', label: tr('AsciiDoc'), prism: 'asciidoc', extensions: ['adoc', 'asciidoc'] },
  { id: 'nginx', label: tr('Nginx'), prism: 'nginx', extensions: [], names: ['nginx.conf'] },
  {
    id: 'latex',
    label: tr('LaTeX'),
    prism: 'latex',
    extensions: ['tex', 'sty', 'cls', 'ltx', 'latex'],
  },
];

const byExtension = new Map(
  textLanguages.flatMap((language) =>
    language.extensions.map((extension) => [extension, language]),
  ),
);
const byName = new Map(
  textLanguages.flatMap((language) => (language.names ?? []).map((name) => [name, language])),
);

/** The language a file is written in, by its name first (Dockerfile, .zshrc), then its extension. */
export const languageFor = (
  entry: Pick<FileEntry, 'name' | 'extension'>,
): TextLanguage | undefined =>
  byName.get(entry.name) ?? byExtension.get(entry.extension.toLowerCase());

/** A language by its id (a scratch plane's choice). */
export const languageByID = (id: string | undefined) =>
  textLanguages.find((language) => language.id === id);

/** The name New file… starts with: `untitled`, with the configured extension. */
export const untitledFileName = (extension: string) => `untitled.${extension}`;

/**
 * The extension a new file in this language is named with: the first that reads back as the
 * language. None for a language known by file name alone: a new `.conf` file reads as INI, so
 * Nginx has no extension of its own.
 */
export function newFileExtension(language: TextLanguage): string | undefined {
  return language.extensions.find(
    (extension) => languageFor({ name: untitledFileName(extension), extension }) === language,
  );
}

/** Every extension and file name the table names: the text preview's detection includes them. */
export const languageExtensions = [...byExtension.keys()];
export const languageNames = [...byName.keys()];
