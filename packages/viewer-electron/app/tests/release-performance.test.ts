/** The release measurement's readings and its comparison; the run itself needs a packaged app. */
import { describe, expect, it } from 'vitest';
import { performanceReportPrefix, performanceReportsIn } from '@/desktop/diagnostics/performance';
import {
  compareMeasurements,
  comparisonText,
  median,
  medianMarks,
  memoryByRole,
  parseMeasurement,
  processReadings,
  processTree,
  processorByRole,
  processorSeconds,
} from '@tools/performance/measurements';
import type { ReleaseMeasurement } from '@tools/performance/measurements';

const helper = '/Applications/Viewer.app/Contents/Frameworks/Viewer Helper';
const listing = `
    1     0  10240   9:00.00 /sbin/launchd
  100     1 204800   0:02.50 /Applications/Viewer.app/Contents/MacOS/Viewer --use-mock-keychain
  101   100 102400   0:01.00 ${helper} (GPU).app/Contents/MacOS/Viewer Helper (GPU) --type=gpu-process
  102   100 307200   0:03.00 ${helper} (Renderer) --type=renderer --lang=en
  103   100  51200   0:00.10 ${helper} --type=utility --utility-sub-type=node.mojom.NodeService
  104   100  51200   0:00.20 ${helper} --type=utility --utility-sub-type=node.mojom.NodeService
  105   100  20480   0:00.05 ${helper} --type=utility --utility-sub-type=network.mojom.NetworkService
  106   103   1024   0:00.01 /Applications/Viewer.app/Contents/Resources/viewer-ocr
  200     1 999999   5:00.00 /Applications/Other.app/Contents/MacOS/Other --type=renderer
`;

describe('process readings', () => {
  it('reads processor time with and without hours and days', () => {
    expect(processorSeconds('0:02.50')).toBe(2.5);
    expect(processorSeconds('61:01.00')).toBe(3661);
    expect(processorSeconds('01:02:03')).toBe(3723);
    expect(processorSeconds('2-01:00:00')).toBe(176_400);
  });

  it('keeps the app’s own processes, however deep, and no other app’s', () => {
    const tree = processTree(processReadings(listing), 100);
    expect(tree.map((reading) => reading.pid)).toEqual([100, 101, 102, 103, 104, 105, 106]);
    expect(processTree(processReadings(listing), 999)).toEqual([]);
  });

  it('adds memory up by what each process is for', () => {
    expect(memoryByRole(processTree(processReadings(listing), 100), 100)).toEqual({
      main: { processes: 1, residentMB: 200 },
      gpu: { processes: 1, residentMB: 100 },
      renderer: { processes: 1, residentMB: 300 },
      worker: { processes: 2, residentMB: 100 },
      network: { processes: 1, residentMB: 20 },
      helper: { processes: 1, residentMB: 1 },
    });
  });

  it('counts processor time between two readings, and all of a process started since', () => {
    const before = processTree(processReadings(listing), 100);
    const after = before
      .filter((reading) => reading.pid !== 106)
      .map((reading) => ({ ...reading, processorSeconds: reading.processorSeconds + 0.25 }));
    after.push({ ...before[3]!, pid: 107, processorSeconds: 0.5 });
    expect(processorByRole(before, after, 100)).toEqual({
      main: 0.25,
      gpu: 0.25,
      renderer: 0.25,
      worker: 1,
      network: 0.25,
    });
  });
});

describe('startup marks', () => {
  it('takes the middle of each mark, in the order they come', () => {
    expect(median([9, 1, 5])).toBe(5);
    expect(median([4, 1, 9, 6])).toBe(5);
    expect(() => median([])).toThrow('at least one');
    const marks = medianMarks([
      { rows: 600, ready: 270 },
      { rows: 640, ready: 280, paint: 500 },
      { rows: 610, ready: 260 },
    ]);
    expect(Object.entries(marks)).toEqual([
      ['ready', 270],
      ['paint', 500],
      ['rows', 610],
    ]);
  });

  it('reads the main process’s reports past other output and a line cut short', () => {
    const report = { time: 1, marks: { 'main:ready': 5 }, requests: {}, events: {}, delay: {} };
    const line = performanceReportPrefix + JSON.stringify(report);
    const output = `DevTools listening\n${line}\nother ${line}\n${line.slice(0, 40)}`;
    expect(performanceReportsIn(output)).toEqual([report, report]);
  });
});

const measurement = (changes: Partial<ReleaseMeasurement> = {}): ReleaseMeasurement => ({
  version: 1,
  started: '2026-12-23T10:00:00.000Z',
  release: '0.1.0 (12)',
  binary: '/Viewer.app/Contents/MacOS/Viewer',
  machine: { model: 'Apple M', processors: 12, system: 'darwin 24', loadAverage: 1 },
  start: {
    first: { 'viewer:first-rows': 900 },
    warm: { 'first-contentful-paint': 500, 'viewer:first-rows': 600 },
    warmStarts: 5,
  },
  scripts: { files: 40, bytes: 2_800_000 },
  memory: {
    main: { processes: 1, residentMB: 200 },
    renderer: { processes: 1, residentMB: 300 },
  },
  idle: { seconds: 60, processorSeconds: { main: 0.2, renderer: 0.3 } },
  size: { app: 500 * 1024 * 1024, archive: 90 * 1024 * 1024 },
  ...changes,
});

describe('comparing two measurements', () => {
  const verdicts = (current: ReleaseMeasurement, previous?: ReleaseMeasurement) =>
    Object.fromEntries(
      compareMeasurements(current, previous).map((metric) => [metric.name, metric.verdict]),
    );

  it('calls a change only past what two runs of one build differ by', () => {
    const later = measurement({
      start: {
        first: { 'viewer:first-rows': 950 },
        warm: { 'first-contentful-paint': 400, 'viewer:first-rows': 700 },
        warmStarts: 5,
      },
      idle: { seconds: 60, processorSeconds: { main: 0.2, renderer: 1.3 } },
    });
    expect(verdicts(later, measurement())).toEqual({
      'First start, folder usable': 'same',
      'Start, first paint': 'better',
      'Start, folder usable': 'worse',
      'Script loaded by then': 'same',
      'Memory, all processes': 'same',
      'Processor time, idle minute': 'worse',
      'App size': 'same',
      'Code archive': 'same',
    });
  });

  it('brings the idle time to one minute, whatever the reading took', () => {
    const slow = measurement({ idle: { seconds: 120, processorSeconds: { main: 1 } } });
    expect(verdicts(slow, measurement())['Processor time, idle minute']).toBe('same');
  });

  it('prints the numbers alone the first time', () => {
    const text = comparisonText(measurement());
    expect(text).toContain('Viewer 0.1.0 (12)');
    expect(text).toMatch(/Start, folder usable +600 ms\n/);
    expect(text).toContain('Nothing to compare with yet.');
    expect(new Set(Object.values(verdicts(measurement())))).toEqual(new Set(['new']));
  });

  it('prints each change, and says when a run cannot be trusted', () => {
    const busy = measurement({
      size: { app: 450 * 1024 * 1024, archive: 90 * 1024 * 1024 },
      machine: { model: 'Apple X', processors: 12, system: 'darwin 24', loadAverage: 8 },
    });
    const text = comparisonText(busy, measurement());
    expect(text).toMatch(/App size +450\.0 MB +better +-50\.0 MB \(-10\.0%\)/);
    expect(text).toContain('another Mac');
    expect(text).toContain('busy');
  });

  it('skips a damaged file and one of another version', () => {
    const saved = JSON.stringify(measurement());
    expect(parseMeasurement(saved)).toEqual(measurement());
    expect(parseMeasurement(saved.slice(0, 90))).toBeUndefined();
    expect(parseMeasurement(JSON.stringify({ ...measurement(), version: 2 }))).toBeUndefined();
    expect(parseMeasurement(JSON.stringify({ version: 1 }))).toBeUndefined();
    expect(parseMeasurement('')).toBeUndefined();
  });
});
