import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Feature } from '@tools/features/catalog';
import { allChecks } from '@tools/features/map';
import { reviewAreas } from '@tools/review/scenes';
import type { Scene } from '@tools/review/types';
import { findTrial } from '@tools/try/find';
import { fillHome, homeFiles } from '@tools/try/home';
import { lastResults, recordResult } from '@tools/try/results';
import { clientConfiguration } from '@tools/try/server';
import { dragVerdict, situations } from '@tools/try/situations';
import type { DragObservation } from '@tools/try/situations';
import { temporaryRoot } from '@tools/temporary';

const scene = (id: string, title: string, blocked?: string) =>
  ({ id, title, blocked }) as unknown as Scene;
const feature = (name: string, id: string, label: string): Feature => ({
  area: 'Files',
  name,
  key: '',
  commands: [{ id, label }],
  menu: '',
  learn: '',
});

describe('what to try', () => {
  const scenes = [scene('collage-layout', 'A collage'), scene('blocked-one', 'Later', 'not yet')];
  const features = [
    feature('Collages and contact sheets', 'lay-out', 'Lay Out…'),
    feature('Something later', 'later', 'Later…'),
    feature('Go back', 'back', 'Back'),
  ];
  const find = (query: string) =>
    findTrial(query, scenes, features, (command) =>
      command.id === 'lay-out' ? ['collage-layout'] : command.id === 'later' ? ['blocked-one'] : [],
    );

  it('takes a check’s number, a prepared check and a scene by name', () => {
    expect(find('74')).toMatchObject({ kind: 'situation', checks: [74] });
    expect(find('drag-with-a-server')).toMatchObject({ checks: [70, 71, 72, 73] });
    expect(find('Collage-Layout')).toMatchObject({ kind: 'scene', scene: scenes[0] });
    expect(find('1')).toEqual([]);
  });

  it('opens a command in a scene that shows it, and alone when none can run', () => {
    expect(find('lay-out')).toMatchObject({ kind: 'scene', scene: scenes[0] });
    expect(find('later')).toMatchObject({ kind: 'command', command: { id: 'later' } });
    expect(find('back')).toMatchObject({ kind: 'command', command: { id: 'back' } });
  });

  it('lists what words could mean, and opens the only thing they do', () => {
    expect(find('collage')).toEqual([
      { id: 'collage-layout', title: 'A collage' },
      { id: 'lay-out', title: 'Lay Out…' },
    ]);
    expect(find('go back')).toMatchObject({ kind: 'command', command: { id: 'back' } });
    expect(find('nothing like it')).toEqual([]);
  });

  it('has a name of its own for every prepared check, and checks the page has', async () => {
    const names = situations.map((item) => item.id);
    expect(new Set(names).size).toBe(names.length);
    const sceneNames = new Set(reviewAreas.flatMap((area) => area.scenes.map((item) => item.id)));
    expect(names.filter((name) => sceneNames.has(name))).toEqual([]);
    const documents = fileURLToPath(new URL('../../../../docs', import.meta.url));
    const known = new Set((await allChecks(documents)).map((check) => check.number));
    const asked = situations.flatMap((item) => item.checks);
    expect(asked.filter((number) => !known.has(number))).toEqual([]);
    expect(new Set(asked).size).toBe(asked.length);
  });
});

describe('the home a person tries things in', () => {
  it('has files in the folders the sidebar leads to, and does without a missing sample', async () => {
    const home = await temporaryRoot('viewer-try-home-');
    const [missing, ...present] = homeFiles;
    for (const folder of new Set(homeFiles.flatMap(([to, from]) => [to, from])))
      await mkdir(path.join(home, folder));
    for (const [, from, file] of present) await writeFile(path.join(home, from, file), file);
    await fillHome(home);
    for (const [folder, , file] of present)
      expect(await readFile(path.join(home, folder, file), 'utf8')).toBe(file);
    expect(await readdir(path.join(home, 'Desktop'))).not.toContain(missing![2]);
  });
});

describe('a watched drag', () => {
  const seen: DragObservation = {
    types: ['application/x-viewer-server-items', 'application/x-viewer-server-from-reviewbuild1'],
    dropped: true,
    token: '0f65e1c4-86de-472b-9308-f88a9e8d2ba1',
    arrived: true,
    kept: true,
  };

  it('waits for the drag, the drop and the file', () => {
    expect(
      dragVerdict('copied-to-this-mac', { ...seen, types: [], dropped: false }, false),
    ).toBeUndefined();
    expect(dragVerdict('copied-to-this-mac', { ...seen, dropped: false }, false)).toBeUndefined();
    expect(dragVerdict('copied-to-this-mac', { ...seen, arrived: false }, false)).toBeUndefined();
  });

  it('passes a copy to this Mac and a move on the server, and neither for the other', () => {
    expect(dragVerdict('copied-to-this-mac', seen, false)?.result).toBe('pass');
    expect(dragVerdict('moved-on-the-server', { ...seen, kept: false }, false)?.result).toBe(
      'pass',
    );
    expect(dragVerdict('copied-to-this-mac', { ...seen, kept: false }, true)?.detail).toContain(
      'left the server',
    );
    expect(dragVerdict('moved-on-the-server', seen, true)?.detail).toContain('was copied');
  });

  it('says what the windows lost', () => {
    expect(dragVerdict('copied-to-this-mac', { ...seen, types: ['text/plain'] }, false)).toEqual({
      result: 'fail',
      detail: 'The drag reached the second window without Viewer’s types. It had: text/plain.',
    });
    expect(dragVerdict('copied-to-this-mac', { ...seen, token: '' }, false)?.detail).toContain(
      'without its token',
    );
    expect(dragVerdict('copied-to-this-mac', { ...seen, arrived: false }, true)?.detail).toContain(
      'no file arrived',
    );
  });
});

describe('the throwaway server’s client', () => {
  const lines = (identity?: string) =>
    clientConfiguration({ root: '/tmp/try one', port: 4022, closed: 4023, identity }).split('\n');

  it('leads every sample server to this Mac, and reads nothing of the person’s ssh', () => {
    const text = lines('/tmp/try one/id_try');
    expect(text.filter((line) => line.includes('HostName'))).toEqual(
      Array(4).fill('  HostName 127.0.0.1'),
    );
    expect(text).toContain('  UserKnownHostsFile "/tmp/try one/known_hosts"');
    expect(text).toContain('  IdentityAgent none');
    expect(text).toContain('  IdentityFile "/tmp/try one/id_try"');
    expect(text.join('\n')).not.toContain('~');
  });

  it('offers no key when the check is about a password', () => {
    expect(lines()).toContain('  PubkeyAuthentication no');
  });
});

it('keeps the last result of each item, and passes over a line cut short', async () => {
  const root = await temporaryRoot('viewer-try-results-');
  const result = { item: 'check:74', build: 'b', at: '2026-12-21T09:00:00Z' };
  expect(await lastResults(root)).toEqual(new Map());
  await recordResult(root, { ...result, result: 'fail', note: 'lost' });
  await recordResult(root, { ...result, result: 'pass' });
  const { appendFile } = await import('node:fs/promises');
  await appendFile(root + '/out/try/results.jsonl', '{"item":"check:7');
  expect([...(await lastResults(root)).values()]).toEqual([{ ...result, result: 'pass' }]);
});

it('keeps what a person found over a later script, and a script’s until a person looks', async () => {
  const root = await temporaryRoot('viewer-try-results-');
  const at = { build: 'b', at: '2026-12-22T09:00:00Z' };
  const script = { ...at, result: 'pass', script: true } as const;
  await recordResult(root, { ...at, item: 'check:7', result: 'fail' });
  await recordResult(root, { ...script, item: 'check:7' });
  await recordResult(root, { ...script, item: 'check:8' });
  await recordResult(root, { ...at, item: 'check:8', result: 'fail' });
  await recordResult(root, { ...script, item: 'check:9' });
  const last = await lastResults(root);
  expect(last.get('check:7')).toMatchObject({ result: 'fail' });
  expect(last.get('check:8')).toMatchObject({ result: 'fail' });
  expect(last.get('check:9')).toMatchObject({ result: 'pass', script: true });
});
