/**
 * The feature map as data, read from the pages people read: every row of the tables in
 * docs/reference/capabilities.md, and every numbered check of docs/development/server-checks.md.
 * Nothing is copied here, so the map can only say what those pages say.
 */
export interface FeatureCommand {
  /** The command's id, as the registry has it; `<…>` stands for a part that varies. */
  id: string;
  /** Its label in **⌘K**, when the page gives one. */
  label?: string;
}

export interface Feature {
  /** The page's section, and the part of it when it has parts. */
  area: string;
  group?: string;
  /** What it does, in the page's words and its Markdown. */
  name: string;
  key: string;
  commands: FeatureCommand[];
  menu: string;
  learn: string;
  /** The switch that turns it on, for a feature no released build shows yet. */
  behind?: string;
  /** Review scenes that show it, beside those its commands lead to. */
  scenes?: readonly string[];
  /** Numbered checks a person makes. */
  checks?: readonly number[];
}

export interface ManualCheck {
  number: number;
  title: string;
  section: string;
  setup?: string;
  /** Absent when the setup is all there is to do. */
  steps?: string;
  mustSee: string;
}

/** A table row's cells; `\|` inside a cell is a bar, not an edge. */
function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll('\\|', '|'));
}

/** The commands a cell names: `**Label** \`id\``, or an id alone. */
export function commandsIn(cell: string): FeatureCommand[] {
  return [...cell.matchAll(/(?:\*\*([^*]+)\*\*[\s,]*)?`([a-z@][^`\s]*)`/g)].map((match) => ({
    id: match[2]!,
    ...(match[1] ? { label: match[1] } : {}),
  }));
}

/** Every row of the page's feature tables, in the page's order. */
export function readFeatures(markdown: string): Feature[] {
  const features: Feature[] = [];
  let area = '';
  let group: string | undefined;
  let inTable = false;
  for (const line of markdown.split('\n')) {
    const heading = /^(##|###) (.+)$/.exec(line);
    if (heading) {
      if (heading[1] === '##') {
        area = heading[2]!;
        group = undefined;
      } else group = heading[2]!;
    }
    if (!line.startsWith('|')) {
      inTable = false;
      continue;
    }
    const row = cells(line);
    if (row[0] === 'Feature' && row.length === 5) {
      inTable = true;
      continue;
    }
    if (!inTable || row.every((cell) => /^-+$/.test(cell))) continue;
    const [name, key, command, menu, learn] = row as [string, string, string, string, string];
    features.push({ area, group, name, key, commands: commandsIn(command), menu, learn });
  }
  return features;
}

/** Every numbered check of the page, with its lines joined. */
export function readChecks(markdown: string): ManualCheck[] {
  const checks: ManualCheck[] = [];
  let section = '';
  let current: ManualCheck | undefined;
  let part: 'setup' | 'steps' | 'mustSee' | undefined;
  for (const line of markdown.split('\n')) {
    const heading = /^## (.+)$/.exec(line);
    if (heading) {
      section = heading[1]!;
      current = part = undefined;
      continue;
    }
    const start = /^(\d+)\. \*\*(.+)\.\*\*$/.exec(line);
    if (start) {
      current = { number: Number(start[1]), title: start[2]!, section, mustSee: '' };
      checks.push(current);
      part = undefined;
      continue;
    }
    if (!current) continue;
    const item = /^\s+- (Setup|Steps|Must see): (.*)$/.exec(line);
    if (item) {
      part = ({ Setup: 'setup', Steps: 'steps', 'Must see': 'mustSee' } as const)[
        item[1] as 'Setup' | 'Steps' | 'Must see'
      ];
      current[part] = item[2]!;
    } else if (part && line.trim()) {
      const code = /^\s{6,}/.test(line) && (line.includes('```') || inCode(current[part]!));
      current[part] = current[part]! + (code ? '\n' + line.slice(6) : ' ' + line.trim());
    }
  }
  return checks;
}
/** Whether a part so far ends inside a fenced code block. */
const inCode = (text: string) => (text.match(/```/g)?.length ?? 0) % 2 === 1;

/** Markdown as a terminal shows it: links by their text, no marks. */
export const plain = (markdown: string): string =>
  markdown
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replaceAll('**', '')
    .replace(/`([^`\n]+)`/g, '$1');
