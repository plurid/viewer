import { describe, expect, it, vi } from 'vitest';
import type { OperationJob } from '@/domain/contracts';
import { PauseSwitch } from '@/domain/operations/pause';
import { restoredTask } from '@/desktop/operations/interrupted-jobs';
import { settleJob } from '@/desktop/operations/job-outcome';
import { JobRecords } from '@/desktop/operations/job-records';
import { newTask, type Task } from '@/desktop/operations/job-task';
import type { OperationReceipt } from '@/desktop/operations/operation-journal';
import { temporalIdentity } from '@/domain/files/item-identity';

const request = { kind: 'copy' as const, sources: ['/a/file'], destination: '/b' };
const intent = { source: '/a/file', destination: '/b/file' };
const step = {
  from: '/b/file',
  to: '',
  remove: true,
  identity: temporalIdentity('made'),
  modified: 1,
  size: 1,
};
const started = () => newTask(request, 1, new PauseSwitch());

describe('how a job ends', () => {
  async function settled(change: (task: Task) => void, failure?: { intent?: typeof intent }) {
    const changed = vi.fn();
    const task = started();
    change(task);
    await settleJob(new JobRecords(undefined, changed, () => {}), task, failure);
    expect(changed).toHaveBeenCalledOnce();
    expect(task.intent).toBeUndefined();
    return task.job;
  }

  it('fails when any item failed, naming the change to look at', async () => {
    expect(await settled(() => {}, { intent })).toMatchObject({
      status: 'failed',
      recovery: intent,
    });
    expect(await settled(() => {})).toMatchObject({ status: 'completed', undoable: false });
  });
  it('is cancelled by a cancel, unless its picture already has its name', async () => {
    expect(await settled((task) => task.abort.abort())).toMatchObject({ status: 'cancelled' });
    const published = (task: Task) => {
      task.imagePublished = true;
      task.abort.abort();
    };
    expect(await settled(published)).toMatchObject({ status: 'completed' });
  });
  it('fails, not cancels, when the record of another job stopped it', async () => {
    const halted = (task: Task) => {
      task.halted = true;
      task.abort.abort();
    };
    expect(await settled(halted)).toMatchObject({ status: 'failed' });
  });
  it('says which output Undo leaves', async () => {
    const job = await settled((task) => {
      task.unproven = ['/b/Large'];
      task.undo.push(step);
    });
    expect(job.undoable).toBe(true);
    expect(job.detail).toContain('Undo leaves out “Large”');
  });
});

describe('a job read from its record', () => {
  const read = (status: OperationJob['status'], left?: typeof intent) => {
    const { job } = started();
    const receipt = {
      job: { ...job, status, undoable: true, redoable: true },
      request,
      undo: [step],
      intent: left,
    } as OperationReceipt;
    return restoredTask(receipt, new PauseSwitch());
  };

  it('fails a job that was cut short, keeping its Undo and saying where to look', () => {
    const task = read('running', intent);
    expect(task.job).toMatchObject({ status: 'failed', recovery: intent, undoable: true });
    expect(task.job.errors).toHaveLength(1);
    expect(task.intent).toBeUndefined();
  });
  it('never offers again an Undo that was cut short, however its job had ended', () => {
    for (const status of ['completed', 'failed', 'cancelled'] as const)
      expect(read(status, intent).job).toMatchObject({ status: 'failed', undoable: false });
  });
  it('leaves a finished job as it was, without its Redo', () => {
    const { job } = read('completed');
    expect(job).toMatchObject({ status: 'completed', undoable: true, errors: [] });
    expect(job).not.toHaveProperty('redoable');
  });
});
