import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ObservationService,
  type Surface,
  type ObservationWindowKey,
} from '../src/desktop/agents/observation';
import type {
  ObservationFrame,
  ObservationRequest,
  WatchOptions,
} from '../src/domain/agents/observation';

const area = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
const windowKey: ObservationWindowKey = {
  number: 102,
  pid: 52,
  application: 'Solver',
  title: 'Iteration 3',
  launch: 8,
  identity: 'example.solver',
  width: 1440,
  height: 1010,
};
function fixture() {
  let value = 0;
  let allowed = true;
  const read = vi.fn(async (rect: typeof area, ocr: boolean, controls: boolean) => ({
    picture: { type: 'image/png' as const, data: new Uint8Array([value]) },
    width: 200,
    height: 100,
    text: ocr ? (value >= 40 ? 'Done' : 'Waiting') : '',
    controls: controls ? 'Visible item' : '',
    signature: new Uint8Array(64).fill(value),
  }));
  const surface: Surface = { read };
  const capture = vi.fn(async (_key: ObservationWindowKey) => surface);
  const send = vi.fn(async (_frame: ObservationFrame) => ({
    id: crypto.randomUUID(),
    done: false,
  }));
  const stop = vi.fn(),
    confirm = vi.fn(async () => true),
    changed = vi.fn();
  const prepare = vi.fn(async () => ({ send, stop }));
  const desk = new ObservationService({
    person: (owner) => owner === 1 && allowed,
    windows: async () => [windowKey],
    capture,
    plane: async () => surface,
    confirm,
    prepare,
    changed,
  });
  const request = (req: ObservationRequest) => desk.request(req, 1);
  async function open() {
    const list = await request({ kind: 'windows' });
    if (list.kind !== 'windows') throw new Error();
    expect(list.windows[0]).not.toHaveProperty('pid');
    const reply = await request({ kind: 'window', id: list.windows[0]!.id });
    if (reply.kind !== 'frame') throw new Error();
    const id = reply.frame.id;
    const opts: WatchOptions = {
      kind: 'watch',
      id,
      area,
      ocr: true,
      accessibility: false,
      mode: 'change',
      sharing: 'local',
      seconds: 2,
      minutes: 1,
      limit: 2,
    };
    await request({ kind: 'inspect', id, area, ocr: true, accessibility: false });
    return opts;
  }
  return {
    desk,
    request,
    open,
    read,
    capture,
    send,
    prepare,
    stop,
    confirm,
    changed,
    set: (n: number) => {
      value = n;
    },
    revoke: () => {
      allowed = false;
    },
  };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
describe('window observation', () => {
  it('starts with one local snapshot, reuses it for cropping, and rejects other owners', async () => {
    const { desk, request, open, capture, send, read } = fixture();
    const options = await open();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(2);
    await expect(desk.request(options, 2)).rejects.toThrow(/person/);
    expect(await request({ kind: 'status' })).toEqual({ kind: 'status' });
    await expect(request({ ...options, id: crypto.randomUUID() })).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    desk.close();
  });
  it('approves one crop and stops on a source change, without broadening the crop or sharing another frame', async () => {
    const { desk, request, open, capture, prepare, send, stop, set } = fixture();
    const opts = await open();
    const target = { directory: '/test', goal: 'Check the run', provider: 'one', picture: true };
    const options = { ...opts, target, sharing: 'automatic' as const };
    await expect(request({ ...options, area: { ...area, x: 0 } })).rejects.toThrow(/review/i);
    expect(prepare).not.toHaveBeenCalled();
    await request(options);
    expect(send).not.toHaveBeenCalled();
    set(45);
    await vi.advanceTimersByTimeAsync(2000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({ area, text: 'Done', controls: '' });
    capture.mockRejectedValueOnce(new Error('private title and contents'));
    await vi.advanceTimersByTimeAsync(5000);
    const report = await request({ kind: 'status' });
    expect(report).toMatchObject({ watch: { state: 'blocked' } });
    expect(JSON.stringify(report)).not.toContain('private title');
    expect(send).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalled();
    desk.close();
  });
  it('pauses on a match until review, honors limits and never dispatches unapproved work', async () => {
    const { request, open, desk, set, send, capture } = fixture();
    const opts = await open();
    await request({ ...opts, mode: 'text', contains: 'done', sharing: 'review' });
    set(65);
    await vi.advanceTimersByTimeAsync(9000);
    expect(capture).toHaveBeenCalledTimes(2);
    expect(await request({ kind: 'status' })).toMatchObject({
      watch: { state: 'review', matches: 1 },
      frame: { text: 'Done' },
    });
    await request({ kind: 'resume', id: opts.id });
    set(0);
    await vi.advanceTimersByTimeAsync(2000);
    set(100);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await request({ kind: 'status' })).toMatchObject({
      watch: { state: 'finished', matches: 2 },
    });
    expect(send).not.toHaveBeenCalled();
    desk.close();
  });
  it('discards late captures after stop, revocation or owner loss and never restarts', async () => {
    for (const action of ['stop', 'revoke', 'destroy']) {
      const { desk, request, open, send, capture, revoke } = fixture();
      const opts = await open();
      await request({
        ...opts,
        mode: 'interval',
        sharing: 'automatic',
        target: { directory: '/test', goal: 'Look', provider: 'two', picture: true },
      });
      let complete!: () => void;
      capture.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            complete = () => resolve({ read: vi.fn() });
          }),
      );
      await vi.advanceTimersByTimeAsync(2000);
      if (action === 'stop') await request({ kind: 'stop' });
      if (action === 'revoke') revoke();
      if (action === 'destroy') desk.ownerClosed(1);
      complete();
      await vi.advanceTimersByTimeAsync(120000);
      expect(capture).toHaveBeenCalledTimes(2);
      expect(send).not.toHaveBeenCalled();
      desk.close();
    }
  });
  it('stops a pending approval and restricts plane captures to snapshots', async () => {
    const { desk, request, open, confirm, capture } = fixture();
    const opts = await open();
    confirm.mockImplementationOnce(async () => {
      await request({ kind: 'stop' });
      return true;
    });
    expect(await request(opts)).toEqual({ kind: 'cancelled' });
    await vi.advanceTimersByTimeAsync(60000);
    expect(capture).toHaveBeenCalledTimes(1);
    const reply = await request({ kind: 'plane', rect: { x: 1, y: 2, width: 50, height: 30 } });
    if (reply.kind !== 'frame') throw new Error();
    await expect(request({ ...opts, id: reply.frame.id })).rejects.toThrow();
    desk.close();
  });
});
