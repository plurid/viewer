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
  /** What Viewer does instead today and what is proposed, for a feature that is not built. */
  planned?: { today: string; proposal: string };
}

export interface ManualCheck {
  number: number;
  title: string;
  section: string;
  setup?: string;
  /** Absent when the setup is all there is to do. */
  steps?: string;
  mustSee: string;
  /** The commands the check is about, whose features show it. */
  about?: string;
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

/** The part of the map that holds what a preview's own commands do, a row for each preview. */
export const previewGroup = 'In each preview';

/** The first cell and the width of each table this reads; any other table is a test's failure. */
export const featureTables = { Feature: 5, Preview: 3 } as const;

/** Every row of the page's feature tables, in the page's order. */
export function readFeatures(markdown: string): Feature[] {
  const features: Feature[] = [];
  let area = '';
  let group: string | undefined;
  let table: keyof typeof featureTables | undefined;
  for (const line of markdown.split('\n')) {
    const heading = /^(##|###) (.+)$/.exec(line);
    if (heading) {
      if (heading[1] === '##') {
        area = heading[2]!;
        group = undefined;
      } else group = heading[2]!;
    }
    if (!line.startsWith('|')) {
      table = undefined;
      continue;
    }
    const row = cells(line);
    if (row[0] === 'Feature' || row[0] === 'Preview') {
      table = row.length === featureTables[row[0]] ? row[0] : undefined;
      continue;
    }
    if (!table || row.every((cell) => /^-+$/.test(cell))) continue;
    if (table === 'Preview') {
      const [name, command, learn] = row as [string, string, string];
      const commands = commandsIn(command);
      // a preview without command ids says in words what it offers
      const menu = commands.length ? '' : command;
      features.push({ area, group: previewGroup, name, key: '', commands, menu, learn });
      continue;
    }
    const [name, key, command, menu, learn] = row as [string, string, string, string, string];
    features.push({ area, group, name, key, commands: commandsIn(command), menu, learn });
  }
  return features;
}

/** Every gap of docs/research/file-manager-gaps.md, as a feature that is not built. */
export function readGaps(markdown: string): Feature[] {
  const gaps: Feature[] = [];
  let group = '';
  let inTable = false;
  for (const line of markdown.split('\n')) {
    if (line.startsWith('## ')) group = line.slice(3);
    if (!line.startsWith('|')) {
      inTable = false;
      continue;
    }
    // the map reads links from the reference folder, and this page is beside the research
    const row = cells(line).map((cell) => cell.replace(/\]\((?=[\w-]+\.md)/g, '](../research/'));
    const [name, today, proposal] = row as [string, string, string];
    if (name === 'Feature') inTable = true;
    else if (inTable && !/^-+$/.test(name))
      gaps.push({
        area: 'Not built',
        group,
        name,
        key: '',
        commands: [],
        menu: '',
        learn: '',
        planned: { today, proposal },
      });
  }
  return gaps;
}

/** Every numbered check of the page, with its lines joined. */
export function readChecks(markdown: string): ManualCheck[] {
  const checks: ManualCheck[] = [];
  let section = '';
  let current: ManualCheck | undefined;
  let part: 'setup' | 'steps' | 'mustSee' | 'about' | undefined;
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
    const item = /^\s+- (Setup|Steps|Must see|About): (.*)$/.exec(line);
    if (item) {
      const parts = {
        Setup: 'setup',
        Steps: 'steps',
        'Must see': 'mustSee',
        About: 'about',
      } as const;
      part = parts[item[1] as keyof typeof parts];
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
