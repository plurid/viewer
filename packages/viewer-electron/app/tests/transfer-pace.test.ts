import { describe, expect, it } from 'vitest';
import { dropHint } from '../src/domain/operations/drop-hint';
import type { DropPlan } from '../src/domain/operations/drop-hint';
import {
  aboutDuration,
  durationText,
  RoutePaces,
  TransferMeter,
} from '../src/domain/operations/transfer-pace';

describe('a transfer’s speed', () => {
  it('waits until it can tell, then reads the last seconds', () => {
    const meter = new TransferMeter(0);
    meter.sample(0, 0);
    meter.sample(300, 3_000_000);
    // the first packets say more about the start than about the way
    expect(meter.speed(300)).toBeUndefined();
    meter.sample(1000, 10_000_000);
    expect(meter.speed(1000)).toBe(10_000_000);
    // ten seconds later it goes at half the speed, and the start no longer counts
    for (let second = 2; second <= 12; second++)
      meter.sample(second * 1000, 10_000_000 + (second - 1) * 5_000_000);
    expect(meter.speed(12_000)).toBeCloseTo(5_000_000, -4);
  });

  it('falls while nothing arrives, and starts over when the bytes do', () => {
    const meter = new TransferMeter(0);
    meter.sample(0, 0);
    meter.sample(1000, 8_000_000);
    expect(meter.speed(4000)).toBe(2_000_000);
    meter.sample(5000, 0);
    expect(meter.speed(5000)).toBeUndefined();
  });
});

describe('the time a way takes', () => {
  it('is not guessed for a way nothing has gone', () => {
    const paces = new RoutePaces();
    expect(paces.seconds('mac>a', { items: 3, bytes: 9_000_000 })).toBeUndefined();
    paces.record('mac>a', { items: 1, bytes: 50_000_000 }, 5);
    expect(paces.seconds('mac>a', { items: 1, bytes: 200_000_000 })).toBe(20);
    expect(paces.seconds('a>mac', { items: 1, bytes: 200_000_000 })).toBeUndefined();
    // one large file says nothing of what many small ones cost
    expect(paces.seconds('mac>a', { items: 40, bytes: 40_000 })).toBeUndefined();
  });

  it('counts small files by the file and large ones by their bytes', () => {
    const paces = new RoutePaces();
    paces.record('mac>a', { items: 10, bytes: 20_000 }, 2);
    expect(paces.seconds('mac>a', { items: 100, bytes: 200_000 })).toBeCloseTo(20);
    paces.record('mac>a', { items: 1, bytes: 100_000_000 }, 10);
    expect(paces.seconds('mac>a', { items: 10, bytes: 100_000_000 })).toBeCloseTo(12);
  });

  it('follows the newest job more than those before it', () => {
    const paces = new RoutePaces();
    paces.record('mac>a', { items: 1, bytes: 100_000_000 }, 10);
    paces.record('mac>a', { items: 1, bytes: 100_000_000 }, 5);
    const seconds = paces.seconds('mac>a', { items: 1, bytes: 100_000_000 })!;
    expect(seconds).toBeGreaterThan(5);
    expect(seconds).toBeLessThan(7.5);
  });

  it('is said roughly', () => {
    expect([0, 4, 7, 24, 57, 58, 89, 95, 1500, 3540, 3600, 5400, 9000].map(durationText)).toEqual([
      'a few seconds',
      'a few seconds',
      '5 seconds',
      '25 seconds',
      '55 seconds',
      '1 minute',
      '1 minute',
      '2 minutes',
      '25 minutes',
      '59 minutes',
      '1 hour',
      '1 hour 30 min',
      '2 hours 30 min',
    ]);
    expect(aboutDuration(2)).toBe('a few seconds');
    expect(aboutDuration(40)).toBe('about 40 seconds');
  });
});

describe('what a drop would do', () => {
  const plan = (changes: Partial<DropPlan> = {}): DropPlan => ({
    effect: 'copy',
    folder: 'releases',
    items: 1,
    bytes: 4212,
    unmeasured: 0,
    ...changes,
  });

  it('needs one line for one small file, whose name is under the pointer', () => {
    expect(dropHint(plan())).toEqual({ title: 'Copy to releases' });
    expect(dropHint(plan({ effect: 'move', seconds: 1 }))).toEqual({ title: 'Move to releases' });
    expect(dropHint(plan({ server: 'Staging' }))).toEqual({ title: 'Copy to releases on Staging' });
    expect(dropHint(plan({ same: true }))).toEqual({ title: 'Duplicate in releases' });
    // a folder nobody measured is not said to be empty
    expect(dropHint(plan({ bytes: 0, unmeasured: 1 }))).toEqual({ title: 'Copy to releases' });
  });

  it('says how much and how long for several items, or a large one', () => {
    expect(dropHint(plan({ items: 12, bytes: 1_400_000_000, seconds: 24 }))).toEqual({
      title: 'Copy 12 items to releases',
      detail: '1.4 GB · about 25 seconds',
    });
    expect(dropHint(plan({ items: 12, bytes: 1_400_000_000 })).detail).toBe('1.4 GB');
    expect(dropHint(plan({ items: 3, bytes: 90_000, seconds: 1 })).detail).toBe(
      '90 KB · a few seconds',
    );
    expect(dropHint(plan({ bytes: 700_000_000, seconds: 130 })).detail).toBe(
      '700 MB · about 2 minutes',
    );
  });

  it('gives a size as the least it can be while a folder is not measured', () => {
    expect(dropHint(plan({ items: 3, bytes: 90_000, unmeasured: 1 })).detail).toBe(
      'At least 90 KB',
    );
    expect(dropHint(plan({ items: 3, bytes: 0, unmeasured: 3 })).detail).toBeUndefined();
  });
});
