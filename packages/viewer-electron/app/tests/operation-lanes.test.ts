import { describe, expect, it } from 'vitest';
import type { OperationRequest } from '@/domain/contracts';
import { PauseSwitch } from '@/domain/operations/pause';
import { newTask, type Task } from '@/desktop/operations/job-task';
import { besidePrompts, startable } from '@/desktop/operations/lanes';

const server = (file: string, connection = 'server01') => `viewer-sftp://${connection}${file}`;

/** A job as the queue knows it, with what it touches on this Mac when that has been learned. */
function job(request: OperationRequest, onMac?: { sources: string[]; destination?: string }): Task {
  const task = newTask(request, 1, new PauseSwitch());
  if (onMac) {
    const { sources, destination } = onMac;
    task.onMac = { ...onMac, all: [...sources, ...(destination ? [destination] : [])] };
  }
  return task;
}
const copy = (source: string, destination: string) =>
  job({ kind: 'copy', sources: [source], destination }, { sources: [source], destination });
const upload = (source: string) =>
  job({ kind: 'copy', sources: [source], destination: server('/srv') }, { sources: [source] });
/** Holds a job still, as a pause does once its copy has stopped between two blocks. */
function standStill(task: Task): void {
  task.pause.set(true);
  task.pause.rest();
}

describe('the first job that may start', () => {
  it('keeps the jobs of this Mac in the order they were asked in', () => {
    const [first, second] = [copy('/a/1', '/b'), copy('/c/1', '/d')];
    expect(startable([], [first, second])).toBe(first);
    expect(startable([first], [second])).toBeUndefined();
  });

  it('starts a job of a server beside one of this Mac, and never two of one server', () => {
    const here = copy('/a/1', '/b');
    const there = job({ kind: 'trash', sources: [server('/srv/a')] });
    const again = job({ kind: 'trash', sources: [server('/srv/b')] });
    const elsewhere = job({ kind: 'trash', sources: [server('/srv/a', 'server02')] });
    expect(startable([here], [there])).toBe(there);
    expect(startable([there], [again])).toBeUndefined();
    expect(startable([there], [again, elsewhere])).toBe(elsewhere);
  });

  it('runs an upload beside a copy only when nothing of one is inside the other', () => {
    const active = copy('/a/folder', '/b');
    expect(startable([active], [upload('/c/file')])).toBeDefined();
    expect(startable([active], [upload('/a/folder/file')])).toBeUndefined();
    expect(startable([active], [upload('/')])).toBeUndefined();
  });

  it('takes what is not yet known for shared', () => {
    const unknown = job({ kind: 'copy', sources: ['/c/file'], destination: server('/srv') });
    expect(startable([copy('/a/1', '/b')], [unknown])).toBeUndefined();
  });

  it('never lets a later job pass an earlier one that shares its paths', () => {
    const active = copy('/a/1', '/b');
    const waiting = upload('/b/file');
    const later = job({ kind: 'trash', sources: [server('/srv/x')] });
    expect(startable([active], [waiting, later])).toBeUndefined();
  });

  it('protects only the items and the folder of a copy that stands still', () => {
    const active = copy('/a/folder', '/b');
    standStill(active);
    expect(startable([active], [copy('/a/other', '/c')])).toBeDefined();
    expect(startable([active], [copy('/a/folder/file', '/c')])).toBeUndefined();
    expect(startable([active], [copy('/c/file', '/a/folder')])).toBeUndefined();
    expect(
      startable([active], [job({ kind: 'trash', sources: ['/b'] }, { sources: ['/b'] })]),
    ).toBe(undefined);
  });
});

describe('exclusive work beside prompts', () => {
  const prompting = () => {
    const task = copy('/a/1', '/b');
    task.job.status = 'collision';
    task.decision = () => {};
    return task;
  };

  it('needs every job in progress to wait for an answer', () => {
    expect(besidePrompts([], [], ['/x'])).toBe(false);
    expect(besidePrompts([prompting()], [], ['/x'])).toBe(true);
    expect(besidePrompts([prompting(), copy('/c/1', '/d')], [], ['/x'])).toBe(false);
  });

  it('waits when a job in progress or queued involves the paths, in any spelling', () => {
    expect(besidePrompts([prompting()], [], ['/B/new'])).toBe(false);
    expect(besidePrompts([prompting()], [copy('/c/Caf\u00e9', '/d')], ['/C/CAFE\u0301'])).toBe(
      false,
    );
    expect(besidePrompts([prompting()], [copy('/c/1', '/d')], ['/x'])).toBe(true);
  });

  it('counts a rename as a change of the folder around its item', () => {
    const rename = job({ kind: 'rename', sources: ['/c/1'], name: '2' });
    expect(besidePrompts([prompting()], [rename], ['/c/2'])).toBe(false);
  });
});
