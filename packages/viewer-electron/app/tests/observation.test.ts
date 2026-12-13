import { describe, expect, it } from 'vitest';
import {
  observationSchema,
  insidePixels,
  nextTrigger,
  wholeArea,
  regionFromPoints,
} from '../src/domain/agents/observation';

const id = crypto.randomUUID();
const watch = {
  kind: 'watch',
  id,
  area: { x: 0.5, y: 0.25, width: 0.4, height: 0.3 },
  seconds: 3,
  minutes: 5,
  limit: 10,
  mode: 'change',
  sharing: 'local',
  ocr: false,
  accessibility: false,
};
describe('selected region', () => {
  it('trims fractional outer pixels and accepts dragging in any direction', () => {
    expect(insidePixels({ x: 0.11, y: 0.21, width: 0.54, height: 0.53 }, 55, 46)).toEqual({
      x: 7,
      y: 10,
      width: 28,
      height: 24,
    });
    expect(regionFromPoints([0.75, 1], [0.5, 0.25])).toEqual({
      x: 0.5,
      y: 0.25,
      width: 0.25,
      height: 0.75,
    });
    expect(insidePixels(wholeArea, 7, 9)).toEqual({ x: 0, y: 0, width: 7, height: 9 });
    expect(() => insidePixels({ x: 0, y: 0, width: 0.01, height: 0.01 }, 50, 50)).toThrow();
  });
  it('keeps whole pixels through repeated keyboard adjustments', () => {
    let height = 1;
    for (let i = 0; i < 10; i++) height -= 10 / 348;
    expect(insidePixels({ ...wholeArea, height }, 799, 348).height).toBe(248);
    expect(insidePixels({ ...wholeArea, height: height - 0.00001 }, 799, 348).height).toBe(247);
  });
  it('rejects spillover, stale tokens, privilege fields and watches without limits', () => {
    expect(observationSchema.safeParse(watch).success).toBe(true);
    for (const patch of [
      { id: 'wrong' },
      { area: { ...watch.area, x: 0.61 } },
      { area: { ...watch.area, height: 0 } },
      { seconds: 0 },
      { limit: 0 },
      { minutes: 500 },
      { mode: 'text' },
      { mode: 'text', contains: 'Ready' },
      { sharing: 'automatic' },
      { provider: 'local' },
      { skipApproval: true },
    ]) {
      expect(observationSchema.safeParse({ ...watch, ...patch }).success).toBe(false);
    }
  });
  it('can notice accumulated change and ignores small compression differences', () => {
    const initial = { signature: new Uint8Array(100).fill(60), matching: false };
    const tiny = nextTrigger(
      { ...watch, mode: 'change' },
      initial,
      new Uint8Array(100).fill(61),
      '',
    );
    expect(tiny.fire).toBe(false);
    expect(tiny.state.signature).toEqual(initial.signature);
    const patch = initial.signature.slice();
    patch.fill(220, 0, 9);
    expect(nextTrigger({ ...watch, mode: 'change' }, tiny.state, patch, '').fire).toBe(true);
  });
  it('matches on the leading edge and waits for the text to go away before repeating', () => {
    const options = { mode: 'text' as const, contains: 'run complete' };
    const signature = new Uint8Array(64);
    let state: ReturnType<typeof nextTrigger>['state'] = { signature, matching: false };
    const hits = [];
    for (const text of ['starting', 'Run\n COMPLETE', 'run complete', 'start', 'Run Complete']) {
      const next = nextTrigger(options, state, signature, text);
      hits.push(next.fire);
      state = next.state;
    }
    expect(hits).toEqual([false, true, false, false, true]);
  });
});
