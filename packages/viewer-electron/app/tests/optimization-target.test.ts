import { expect, it, vi } from 'vitest';
import {
  optimizationAttemptLimit,
  optimizationTargetSchema,
} from '../src/domain/operations/optimization-target';
import { encodeToTarget } from '../src/desktop/transforms/target-size';
import { optimizationPlan, formatOptimizationSize } from '../src/domain/operations/optimization';
import { validateTransform } from '../src/domain/operations/transforms';
import { formatBytes } from '../src/domain/files/entries';

it('accepts a long-edge ceiling without treating it as a square output', () => {
  const plan = optimizationPlan(
    { kind: 'file', extension: 'jpg' },
    { preset: 'balanced', maximum: 32768 },
  );
  expect(() => validateTransform(plan, 1)).not.toThrow();
  for (const fit of ['fill', 'cover'])
    expect(() => validateTransform({ ...plan, fit }, 1)).toThrow('100 megapixels');
});

it('keeps the highest tested quality within a requested size and bounds work', async () => {
  const encode = vi.fn(async (quality: number) => Buffer.alloc(quality * 100));
  const value = await encodeToTarget(
    { bytes: 5000, minimumQuality: 30 },
    95,
    encode,
    new AbortController().signal,
  );
  expect(value.data.length).toBeLessThanOrEqual(5000);
  expect(value.outcome.quality).toBeGreaterThanOrEqual(49);
  expect(value.outcome.met).toBe(true);
  expect(encode.mock.calls.length).toBeLessThanOrEqual(optimizationAttemptLimit);
  expect(encode.mock.calls.every(([quality]) => quality >= 30 && quality <= 95)).toBe(true);
});

it('finishes after one encode when the starting quality fits', async () => {
  const encode = vi.fn(async () => Buffer.alloc(2048));
  const value = await encodeToTarget(
    { bytes: 4000, minimumQuality: 60 },
    95,
    encode,
    new AbortController().signal,
  );
  expect(value.outcome).toEqual({ bytes: 4000, met: true, quality: 95, attempts: 1 });
  expect(encode).toHaveBeenCalledTimes(1);
});

it('reports an unmet target and keeps the smallest measured candidate even for nonmonotonic sizes', async () => {
  const value = await encodeToTarget(
    { bytes: 1024, minimumQuality: 60 },
    95,
    async (quality) => Buffer.alloc(quality === 95 ? 1500 : 2000),
    new AbortController().signal,
  );
  expect(value.data.length).toBe(1500);
  expect(value.outcome).toEqual({ bytes: 1024, met: false, quality: 95, attempts: 2 });
});

it('does not accept a candidate or continue encoding after cancellation', async () => {
  const abort = new AbortController();
  const encode = vi.fn(async () => {
    abort.abort(new Error('Cancelled by reader'));
    return Buffer.alloc(2048);
  });
  await expect(
    encodeToTarget({ bytes: 1024, minimumQuality: 60 }, 95, encode, abort.signal),
  ).rejects.toThrow('Cancelled by reader');
  expect(encode).toHaveBeenCalledTimes(1);
});

it.each([
  { preset: 'balanced', minimumQuality: 60, quality: 85 },
  { preset: 'small', minimumQuality: 60, quality: 65 },
  { preset: 'small', minimumQuality: 80, quality: 80 },
] as const)(
  'starts a size limit at the quality of $preset, never under a lowest quality of $minimumQuality',
  ({ preset, minimumQuality, quality }) => {
    for (const extension of ['pdf', 'jpg']) {
      const file = { kind: 'file', extension } as const;
      const limited = optimizationPlan(file, {
        preset,
        targetSize: { bytes: 500_000, minimumQuality },
      });
      expect(validateTransform(limited, 1)).toMatchObject({ quality });
    }
  },
);

it('validates target budgets centrally for images and PDFs', () => {
  for (const extension of ['pdf', 'jpg', 'png', 'webp', 'avif']) {
    const plan = optimizationPlan(
      { kind: 'file', extension },
      {
        preset: 'balanced',
        targetSize: {
          bytes: 500_000,
          minimumQuality: 60,
        },
      },
    );
    expect(validateTransform(plan, 1)).toMatchObject({
      quality: 85,
      targetSize: { bytes: 500_000, minimumQuality: 60 },
    });
  }
  expect(optimizationTargetSchema.safeParse({ bytes: 1 }).success).toBe(false);
  expect(optimizationTargetSchema.safeParse({ bytes: 5000, minimumQuality: 10 }).success).toBe(
    false,
  );
  expect(() =>
    validateTransform(
      { kind: 'image', format: 'jpeg', quality: 50, targetSize: { bytes: 5000 } },
      1,
    ),
  ).toThrow('Minimum quality');
});

it('is exact beside a size limit only where rounding would hide which side of it a copy is on', () => {
  expect(formatOptimizationSize(300_001)).toBe('300 KB');
  expect(formatOptimizationSize(300_000, 300_000)).toBe('300 KB');
  expect(formatOptimizationSize(412_345, 300_000)).toBe(
    (412.3).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' KB',
  );
  expect(formatOptimizationSize(300_001, 300_000)).toBe(
    (300.001).toLocaleString(undefined, { maximumFractionDigits: 3 }) + ' KB',
  );
  expect(formatOptimizationSize(299_999, 300_000)).toBe(
    (299.999).toLocaleString(undefined, { maximumFractionDigits: 3 }) + ' KB',
  );
  expect(formatOptimizationSize(2_000_001, 2_000_000)).toBe(
    (2.000001).toLocaleString(undefined, { maximumFractionDigits: 6 }) + ' MB',
  );
});

it('shows every size in decimal units, as Finder does', () => {
  const decimal = (value: number, unit: string) =>
    value.toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' ' + unit;
  expect(formatBytes(0)).toBe('0 B');
  expect(formatBytes(999)).toBe('999 B');
  expect(formatBytes(1000)).toBe('1 KB');
  expect(formatBytes(1024)).toBe(decimal(1, 'KB'));
  expect(formatBytes(1500)).toBe(decimal(1.5, 'KB'));
  expect(formatBytes(1_000_000)).toBe('1 MB');
  expect(formatBytes(4_400_000_000)).toBe(decimal(4.4, 'GB'));
  // rounding up to the next unit names that unit
  expect(formatBytes(999_960)).toBe('1 MB');
  expect(formatBytes(999_940)).toBe(decimal(999.9, 'KB'));
  expect(formatBytes(2 * 1000 ** 4)).toBe('2 TB');
  expect(formatBytes(3_000_000, 'exact')).toBe('3 MB');
});
