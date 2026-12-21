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
    ...changes,
  });

  it('says what and where in one line: the card under the pointer says the rest', () => {
    expect(dropHint(plan())).toEqual({ title: 'Copy to releases' });
    expect(dropHint(plan({ effect: 'move', seconds: 1 }))).toEqual({ title: 'Move to releases' });
    expect(dropHint(plan({ server: 'Staging' }))).toEqual({ title: 'Copy to releases on Staging' });
    expect(dropHint(plan({ same: true }))).toEqual({ title: 'Duplicate in releases' });
  });

  it('adds how long only when it is a wait', () => {
    expect(dropHint(plan({ seconds: 24 }))).toEqual({
      title: 'Copy to releases',
      detail: 'About 25 seconds',
    });
    expect(dropHint(plan({ seconds: 130 })).detail).toBe('About 2 minutes');
    expect(dropHint(plan({ seconds: 4 })).detail).toBeUndefined();
  });
});
