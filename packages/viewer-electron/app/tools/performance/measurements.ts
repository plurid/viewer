/**
 * What a release measurement holds, how its raw readings are read, and how two are compared. All of
 * it is pure; `release.ts` runs the app.
 */

/** One line of `ps`: a process, its parent, resident memory in KB and processor time in seconds. */
export interface ProcessReading {
  pid: number;
  parent: number;
  residentKB: number;
  processorSeconds: number;
  command: string;
}

/** The columns `processReadings` reads, for `ps -axo`. */
export const processColumns = 'pid=,ppid=,rss=,time=,command=';

/** `ps`'s processor time: `[[days-]hours:]minutes:seconds`, with hundredths on macOS. */
export function processorSeconds(text: string): number {
  const [clock = '', days = '0'] = text.split('-').reverse();
  const seconds = clock.split(':').reduce((total, part) => total * 60 + Number(part), 0);
  return Number(days) * 86_400 + seconds;
}

export function processReadings(output: string): ProcessReading[] {
  return output.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d:.-]+)\s+(.+)$/.exec(line);
    if (!match) return [];
    const [, pid, parent, resident, time, command] = match;
    return {
      pid: Number(pid),
      parent: Number(parent),
      residentKB: Number(resident),
      processorSeconds: processorSeconds(time!),
      command: command!,
    };
  });
}

/** A process and everything it started, itself first. */
export function processTree(readings: readonly ProcessReading[], root: number): ProcessReading[] {
  const tree = readings.filter((reading) => reading.pid === root);
  for (const parent of tree)
    tree.push(
      ...readings.filter((reading) => reading.parent === parent.pid && reading.pid !== root),
    );
  return tree;
}

/** What a process of the app is for, from its command: the first is the app's own. */
export function processRole(reading: ProcessReading, root: number): string {
  if (reading.pid === root) return 'main';
  const type = /--type=([\w-]+)/.exec(reading.command)?.[1];
  if (type === 'gpu-process') return 'gpu';
  if (type !== 'utility') return type ?? 'helper';
  const service = /--utility-sub-type=(\w+)/.exec(reading.command)?.[1];
  // Electron names every worker Viewer forks alike
  return service === 'node' ? 'worker' : (service ?? 'utility');
}

export interface RoleUse {
  processes: number;
  residentMB: number;
}

const rounded = (value: number, digits = 1) => Number(value.toFixed(digits));

export function memoryByRole(
  tree: readonly ProcessReading[],
  root: number,
): Record<string, RoleUse> {
  const roles: Record<string, RoleUse> = {};
  for (const reading of tree) {
    const role = (roles[processRole(reading, root)] ??= { processes: 0, residentMB: 0 });
    role.processes++;
    role.residentMB = rounded(role.residentMB + reading.residentKB / 1024);
  }
  return roles;
}

/**
 * Processor time each role used between two readings. A process that started between them counts
 * from its start; what one that ended used after the first reading is not known, and is left out.
 */
export function processorByRole(
  before: readonly ProcessReading[],
  after: readonly ProcessReading[],
  root: number,
): Record<string, number> {
  const earlier = new Map(before.map((reading) => [reading.pid, reading.processorSeconds]));
  const roles: Record<string, number> = {};
  for (const reading of after) {
    const role = processRole(reading, root);
    const used = reading.processorSeconds - (earlier.get(reading.pid) ?? 0);
    roles[role] = rounded((roles[role] ?? 0) + Math.max(0, used), 2);
  }
  return roles;
}

export function median(values: readonly number[]): number {
  if (!values.length) throw new Error('A median needs at least one value.');
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Milliseconds from starting the program to each mark, main process and window together. */
export type StartMarks = Readonly<Record<string, number>>;

/** The middle of each mark, over the starts that have it. */
export function medianMarks(starts: readonly StartMarks[]): Record<string, number> {
  const names = [...new Set(starts.flatMap((start) => Object.keys(start)))];
  return Object.fromEntries(
    names
      .map((name) => {
        const values = starts.flatMap((start) => start[name] ?? []);
        return [name, Math.round(median(values))] as const;
      })
      .sort((left, right) => left[1] - right[1]),
  );
}

export const measurementVersion = 1;

export interface ReleaseMeasurement {
  version: typeof measurementVersion;
  started: string;
  release: string;
  binary: string;
  machine: { model: string; processors: number; system: string; loadAverage: number };
  /** The first start on a new profile, then the middle of the starts after the warm-up. */
  start: { first: StartMarks; warm: StartMarks; warmStarts: number };
  /** The scripts the window had loaded when its first rows showed. */
  scripts: { files: number; bytes: number };
  memory: Record<string, RoleUse>;
  idle: { seconds: number; processorSeconds: Record<string, number> };
  size: { app: number; archive: number };
}

interface Metric {
  name: string;
  unit: 'ms' | 'MB' | 's' | 'KB';
  value: number;
  /** A change smaller than this is what two runs of one build differ by. */
  noise: number;
}

const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);
const megabytes = (bytes: number) => bytes / 1024 / 1024;

/** The few numbers a release is judged by, in the order they are printed. */
export function headlineMetrics(measured: ReleaseMeasurement): Metric[] {
  const mark = (name: string, start: StartMarks, key: string, noise: number): Metric[] =>
    start[key] === undefined ? [] : [{ name, unit: 'ms', value: start[key], noise }];
  const { first, warm } = measured.start;
  return [
    ...mark('First start, folder usable', first, 'viewer:first-rows', 100),
    ...mark('Start, first paint', warm, 'first-contentful-paint', 25),
    ...mark('Start, folder usable', warm, 'viewer:first-rows', 25),
    {
      name: 'Script loaded by then',
      unit: 'KB',
      value: measured.scripts.bytes / 1024,
      noise: 5,
    },
    {
      name: 'Memory, all processes',
      unit: 'MB',
      value: total(Object.values(measured.memory).map((role) => role.residentMB)),
      noise: 15,
    },
    {
      name: 'Processor time, idle minute',
      unit: 's',
      value: (total(Object.values(measured.idle.processorSeconds)) * 60) / measured.idle.seconds,
      noise: 0.1,
    },
    { name: 'App size', unit: 'MB', value: megabytes(measured.size.app), noise: 0.5 },
    { name: 'Code archive', unit: 'MB', value: megabytes(measured.size.archive), noise: 0.1 },
  ];
}

export type Verdict = 'better' | 'worse' | 'same' | 'new';

export interface ComparedMetric extends Metric {
  previous?: number;
  verdict: Verdict;
}

/** Every number is one where less is better. */
export function compareMeasurements(
  current: ReleaseMeasurement,
  previous?: ReleaseMeasurement,
): ComparedMetric[] {
  const earlier = new Map(
    (previous ? headlineMetrics(previous) : []).map((metric) => [metric.name, metric.value]),
  );
  return headlineMetrics(current).map((metric) => {
    const before = earlier.get(metric.name);
    if (before === undefined) return { ...metric, verdict: 'new' };
    const change = metric.value - before;
    const verdict = Math.abs(change) <= metric.noise ? 'same' : change < 0 ? 'better' : 'worse';
    return { ...metric, previous: before, verdict };
  });
}

const shown = (value: number, unit: Metric['unit']) =>
  `${value.toFixed(unit === 's' ? 2 : unit === 'MB' ? 1 : 0)} ${unit}`;

/** Load above a quarter of the processors: other programs take part in the numbers. */
export const busyMachine = (machine: ReleaseMeasurement['machine']) =>
  machine.loadAverage > machine.processors / 4;

export function comparisonText(current: ReleaseMeasurement, previous?: ReleaseMeasurement): string {
  const rows = compareMeasurements(current, previous).map((metric) => {
    const now = shown(metric.value, metric.unit).padStart(10);
    if (metric.previous === undefined) return `${metric.name.padEnd(28)}${now}`;
    const change = metric.value - metric.previous;
    const percent = metric.previous ? ` (${((change / metric.previous) * 100).toFixed(1)}%)` : '';
    const difference = `${change > 0 ? '+' : ''}${shown(change, metric.unit)}${percent}`;
    return `${metric.name.padEnd(28)}${now}  ${metric.verdict.padEnd(6)}  ${difference}`;
  });
  const notes = [
    previous
      ? `Compared with ${previous.release}, measured ${previous.started}.`
      : 'Nothing to compare with yet.',
  ];
  if (previous && previous.machine.model !== current.machine.model)
    notes.push('The earlier one ran on another Mac: compare only the sizes.');
  if (busyMachine(current.machine) || (previous && busyMachine(previous.machine)))
    notes.push('The Mac was busy during a run: its times are not reliable. Measure again.');
  return [`Viewer ${current.release}`, ...rows, '', ...notes].join('\n');
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A saved measurement, or undefined for a damaged file or one of another version. */
export function parseMeasurement(text: string): ReleaseMeasurement | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || value.version !== measurementVersion) return undefined;
  const parts = ['machine', 'start', 'scripts', 'memory', 'idle', 'size'];
  if (!parts.every((part) => isRecord(value[part]))) return undefined;
  return value as unknown as ReleaseMeasurement;
}
