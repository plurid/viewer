/** What a person found, one line a result, kept in out/try so the feature page can show it. */
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

export interface TryResult {
  /** `check:74` for a numbered check, `scene:list-view` for a review scene. */
  item: string;
  result: 'pass' | 'fail';
  note?: string;
  /** The build tried: when its app was packaged. */
  build: string;
  at: string;
}

const fileIn = (appRoot: string) => path.join(appRoot, 'out/try/results.jsonl');

export async function recordResult(appRoot: string, result: TryResult): Promise<void> {
  const file = fileIn(appRoot);
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, JSON.stringify(result) + '\n');
}

/** The last result of each item; a line that is not a result is passed over. */
export async function lastResults(appRoot: string): Promise<Map<string, TryResult>> {
  const text = await readFile(fileIn(appRoot), 'utf8').catch(() => '');
  const last = new Map<string, TryResult>();
  for (const line of text.split('\n').filter(Boolean)) {
    try {
      const value = JSON.parse(line) as Partial<TryResult>;
      if (typeof value.item === 'string' && (value.result === 'pass' || value.result === 'fail'))
        last.set(value.item, value as TryResult);
    } catch {
      // a line cut short by a crash
    }
  }
  return last;
}
