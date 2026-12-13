export type Curve = (x: number) => number;
const functions = new Map<string, Curve>([
  ['sin', Math.sin],
  ['cos', Math.cos],
  ['tan', Math.tan],
  ['exp', Math.exp],
  ['sqrt', Math.sqrt],
  ['abs', Math.abs],
  ['ln', Math.log],
]);
const invalid = () => new Error('Unsupported expression.');

/** An arithmetic grammar for y=f(x). Only explicit functions of a single real variable are graphed. */
export function compileCurve(source: string): Curve | undefined {
  if (source.length > 600) return;
  const expression = source
    .trim()
    .replace(/^(?:y|f\(\s*x\s*\))\s*=\s*/, '')
    .replace(/\\(?:left|right)\b|\\[,!;]/g, '')
    .replace(/\\(?:cdot|times)\b/g, '*')
    .replace(/\\([a-z]+)/g, ' $1 ')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')');
  const pieces = expression.match(/\d+(?:\.\d+)?|\.\d+|[a-zA-Z]+|[^\s]/g);
  if (!pieces || !pieces.includes('x') || pieces.length > 128) return;
  const tokens = pieces;
  let index = 0;
  function group(depth: number): Curve {
    if (tokens[index++] !== '(') throw invalid();
    const inside = read(depth + 1, 0);
    if (tokens[index++] !== ')') throw invalid();
    return inside;
  }
  function atom(depth: number): Curve {
    const token = tokens[index++];
    if (!token) throw invalid();
    if (token === '(') {
      index--;
      return group(depth);
    }
    if (token === 'x') return (value) => value;
    if (token === 'e') return () => Math.E;
    if (token === 'pi') return () => Math.PI;
    if (token === '-' || token === '+') {
      const right = read(depth + 1, 3);
      return (value) => (token === '-' ? -right(value) : right(value));
    }
    if (token === 'frac') {
      const a = group(depth),
        b = group(depth);
      return (value) => a(value) / b(value);
    }
    const fn = functions.get(token);
    if (fn) {
      const arg = group(depth);
      return (value) => fn(arg(value));
    }
    if (!/^(\d|\.)/.test(token) || !Number.isFinite(Number(token))) throw invalid();
    const number = Number(token);
    return () => number;
  }
  function read(depth: number, min: number): Curve {
    if (depth > 32) throw invalid();
    let left = atom(depth);
    while (index < tokens.length) {
      const next = tokens[index]!;
      if (next === ')') break;
      const implicit =
        next === '(' ||
        next === 'x' ||
        next === 'pi' ||
        next === 'e' ||
        next === 'frac' ||
        functions.has(next);
      const op = implicit ? '*' : next;
      const priority =
        op === '^' ? 3 : op === '*' || op === '/' ? 2 : op === '+' || op === '-' ? 1 : 0;
      if (!priority) throw invalid();
      if (priority < min) break;
      if (!implicit) index++;
      const first = left,
        second = read(depth + 1, op === '^' ? priority : priority + 1);
      left = (x) => {
        const a = first(x),
          b = second(x);
        return op === '+'
          ? a + b
          : op === '-'
            ? a - b
            : op === '*'
              ? a * b
              : op === '/'
                ? a / b
                : a ** b;
      };
    }
    return left;
  }
  try {
    const curve = read(0, 0);
    if (index === tokens.length) return curve;
  } catch {
    return;
  }
}

export function plotCurve(curve: Curve, [start, end]: [number, number]) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return;
  const count = 480;
  const x = (i: number) => start + ((end - start) * i) / count;
  const values = Array.from({ length: count + 1 }, (_, i) => curve(x(i)));
  const valid = values
    .filter((y) => Number.isFinite(y) && Math.abs(y) < 1e15)
    .sort((a, b) => a - b);
  if (valid.length < 3) return;
  const trim = Math.floor(valid.length * 0.02);
  let low = valid[trim]!,
    high = valid[valid.length - 1 - trim]!;
  const margin = high === low ? 1 : (high - low) * 0.12;
  low -= margin;
  high += margin;
  const ordinate = (y: number) => 12 + ((high - y) / (high - low)) * 206;
  const paths: string[] = [];
  let path = '';
  const finish = () => {
    if (path.includes('L')) paths.push(path);
    path = '';
  };
  for (let i = 0; i < values.length; i++) {
    const y = values[i]!;
    if (!Number.isFinite(y) || y < low || y > high) {
      finish();
      continue;
    }
    if (path && Math.abs(values[i - 1]! - y) > (high - low) * 0.55) finish();
    path += (path ? 'L' : 'M') + (i + 50) + ' ' + ordinate(y).toFixed(2);
  }
  finish();
  if (!paths.length) return;
  return {
    low,
    high,
    paths,
    ordinate,
    abscissa: (v: number) => 50 + (count * (v - start)) / (end - start),
  };
}
