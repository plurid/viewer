import { it, expect } from 'vitest';
import { compileCurve, plotCurve } from '../src/domain/previews/math/curve';

it('handles powers, signs, a single variable, implicit products and common TeX notation', () => {
  expect(compileCurve('y=-x^2+2x+3')?.(3)).toBe(0);
  expect(compileCurve('f(x) = 2^{-x}')?.(3)).toBe(0.125);
  expect(compileCurve('\\frac{1}{2} \\sin(\\pi x)')?.(0.5)).toBeCloseTo(0.5);
  expect(compileCurve('y=\\sqrt{x^2+1}')?.(3)).toBeCloseTo(Math.sqrt(10));
});
it('does not connect a discontinuity or evaluate arbitrary input', () => {
  const curve = plotCurve(compileCurve('1/x')!, [-4, 4]);
  expect(curve?.paths.length).toBe(2);
  for (const source of [
    'x+y',
    'x=2',
    '3',
    'x;alert(1)',
    'x + Math.sin(x)',
    'x(x',
    'x+',
    'x'.repeat(10000),
    '('.repeat(50) + 'x' + ')'.repeat(50),
  ])
    expect(compileCurve(source)).toBeUndefined();
  expect(plotCurve(() => NaN, [-1, 1])).toBeUndefined();
});
