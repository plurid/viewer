import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { pageScopeProblems } from '@tools/architecture/page-functions';
import type { NativeScenarioHarness } from './native/runtime/harness';
import type { PageExpression } from './native/runtime/page-function';
import { pageCall } from './native/runtime/page-function';

// tsx keeps the names of nested functions through this helper; Vitest's transform does not, so the
// fixture calls it itself, as tsx output would.
declare const __name: <T>(target: T, name: string) => T;

function total(values: number[], offset: number) {
  const add = __name((sum: number, value: number) => sum + value, 'add');
  return values.reduce(add, offset);
}

const later = async (label: string) => {
  await Promise.resolve();
  return label + ' ready';
};

/** A harness whose page is a fresh context, as CDP evaluates an expression in the renderer. */
const page: NativeScenarioHarness = {
  evaluate: async (expression: string) => runInNewContext(expression),
  command: () => Promise.reject(new Error('No CDP in this test')),
  until: async (read) => read(),
};

describe('pageCall', () => {
  it('defines the __name helper that tsx output calls', () => {
    expect(() => runInNewContext(`(${total.toString()})([1], 0)`)).toThrow(/__name/);
    expect(runInNewContext(pageCall(total, [1, 2, 3], 4))).toBe(10);
  });

  it('passes arguments as JSON, so undefined arrives as null', () => {
    const echo = (...values: unknown[]) => values;
    const text = 'a "quoted" \\ line\n';
    const values = runInNewContext(pageCall(echo, text, { list: [1, 2] }, undefined));
    expect(JSON.parse(JSON.stringify(values))).toEqual([text, { list: [1, 2] }, null]);
  });

  it('evaluates to what an async function resolves to, typed', async () => {
    const value = page.evaluate(pageCall(later, 'Preview'));
    expectTypeOf(pageCall(later, 'Preview')).toEqualTypeOf<PageExpression<Promise<string>>>();
    expectTypeOf(value).toEqualTypeOf<Promise<string>>();
    expect(await value).toBe('Preview ready');
  });
});

describe('page function scope', () => {
  const app = fileURLToPath(new URL('..', import.meta.url));
  const fixture = path.join(app, 'tests/native/page-scope-fixture.ts');

  it('names what a page function takes from outside itself', () => {
    const text = `
      import { pageCall } from './runtime/page-function';
      import { textOf } from './runtime/page';
      type Limit = number;
      const limit: Limit = 3;
      function helper() {
        return 1;
      }
      function outside() {
        return helper() + limit + String(textOf);
      }
      function inside(count: Limit) {
        const twice = () => count * 2;
        return { twice: twice(), title: document.title };
      }
      export const read = [pageCall(outside), pageCall(inside, 2), pageCall(helper.bind(null))];
    `;
    const problems = pageScopeProblems([fixture], new Map([[fixture, text]]));
    expect(problems.map(({ line, name, reason }) => ({ line, name, reason }))).toEqual([
      { line: 10, name: 'helper', reason: 'outside' },
      { line: 10, name: 'limit', reason: 'outside' },
      { line: 10, name: 'textOf', reason: 'outside' },
      { line: 16, name: 'helper.bind(null)', reason: 'unresolved' },
    ]);
  });

  it('checks an imported page function where it is declared', () => {
    const folder = path.join(app, 'tests/native');
    const shared = path.join(folder, 'page-scope-shared.ts');
    const again = path.join(folder, 'page-scope-again.ts');
    const scenario = `
      import { pageCall } from './runtime/page-function';
      import { clean, usesConstant as renamed } from '@tests/native/page-scope-shared';
      import { forwarded } from './page-scope-again';
      import { missing } from './page-scope-nowhere';
      import { absent, bodiless } from './page-scope-shared';
      export const read = [
        pageCall(clean, 2),
        pageCall(renamed),
        pageCall(renamed),
        pageCall(forwarded),
        pageCall(missing),
        pageCall(absent),
        pageCall(bodiless),
      ];
    `;
    const declarations = `
      import { textOf } from './runtime/page';
      type Limit = number;
      const limit: Limit = 3;
      export function clean(count: Limit) {
        const twice = () => count * 2;
        return { twice: twice(), title: document.title };
      }
      export function usesConstant() {
        return limit;
      }
      export const usesImport = () => String(textOf);
      export declare function bodiless(): void;
    `;
    const problems = pageScopeProblems(
      [fixture],
      new Map([
        [fixture, scenario],
        [shared, declarations],
        [again, "export { usesImport as forwarded } from './page-scope-shared';"],
      ]),
    );
    expect(problems).toEqual([
      { file: shared, line: 10, name: 'limit', reason: 'outside' },
      { file: shared, line: 12, name: 'textOf', reason: 'outside' },
      { file: fixture, line: 12, name: 'missing', reason: 'unresolved' },
      { file: fixture, line: 13, name: 'absent', reason: 'unresolved' },
      { file: fixture, line: 14, name: 'bodiless', reason: 'unresolved' },
    ]);
  });

  it('follows the @/ and @tools/ aliases too', () => {
    const source = path.join(app, 'src/page-scope-source.ts');
    const tool = path.join(app, 'tools/page-scope-tool.ts');
    const problems = pageScopeProblems(
      [fixture],
      new Map([
        [
          fixture,
          `import { pageCall } from './runtime/page-function';
           import { fromSource } from '@/page-scope-source';
           import { fromTool } from '@tools/page-scope-tool';
           export const read = [pageCall(fromSource), pageCall(fromTool)];`,
        ],
        [source, 'const one = 1;\nexport const fromSource = () => one;'],
        [tool, 'const two = 2;\nexport function fromTool() { return two; }'],
      ]),
    );
    expect(problems).toEqual([
      { file: source, line: 2, name: 'one', reason: 'outside' },
      { file: tool, line: 2, name: 'two', reason: 'outside' },
    ]);
  });

  // Unit tests run page code in their own contexts; every harness and tool runs it in Viewer.
  it('finds nothing outside in the harnesses and tools', () => {
    const files = ['tests', 'tools']
      .flatMap((folder) =>
        readdirSync(path.join(app, folder), { recursive: true, encoding: 'utf8' }).map((file) =>
          path.join(app, folder, file),
        ),
      )
      .filter(
        (file) =>
          file.endsWith('.ts') &&
          !file.endsWith('.test.ts') &&
          readFileSync(file, 'utf8').includes('pageCall('),
      );
    expect(files.length).toBeGreaterThan(50);
    expect(pageScopeProblems(files)).toEqual([]);
  });
});
