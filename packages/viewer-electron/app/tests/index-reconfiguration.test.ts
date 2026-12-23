/**
 * Every background index reconfiguration reports a failure: the locations show offline and the
 * diagnostic log says why. Two paths once dropped the error, and the indexed folders looked
 * silently empty.
 */
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { IndexConfiguration } from '@/desktop/search/index-configuration';
import type { SettingsSnapshot } from '@/domain/services';
import { defaultSettings } from '@/domain/services';

function fixture() {
  const settings = defaultSettings('/Users/sample');
  settings.search.roots = ['/Users/sample/Projects'];
  const snapshot = { settings } as SettingsSnapshot;
  const configure = vi.fn(async () => {});
  const diagnose = vi.fn();
  const emit = vi.fn();
  const index = new IndexConfiguration({
    settings: { snapshot: () => snapshot },
    search: { quiesce: async () => {} },
    files: { configure },
    diagnose,
    emit,
  });
  return { index, settings, snapshot, configure, diagnose, emit };
}

it('leaves the index alone until its own settings change', async () => {
  const f = fixture();
  await f.index.reconfigure();
  await f.index.reconfigure();
  expect(f.configure).toHaveBeenCalledOnce();
  f.settings.search.exclusions = ['node_modules'];
  await f.index.reconfigure();
  expect(f.configure).toHaveBeenCalledTimes(2);
  // access to a location changed: the same settings are applied again
  await f.index.refresh();
  expect(f.configure).toHaveBeenLastCalledWith(f.settings.search, false);
  expect(f.configure).toHaveBeenCalledTimes(3);
});

it('shows the locations offline and logs why when a reconfiguration fails, then tries again', async () => {
  const f = fixture();
  f.configure.mockRejectedValueOnce(new Error('No worker'));
  await f.index.reconfigure();
  expect(f.diagnose.mock.calls[0]![0]).toBe('Index configuration failed: No worker');
  expect(f.emit).toHaveBeenCalledExactlyOnceWith({
    type: 'index',
    status: {
      roots: [{ path: '/Users/sample/Projects', status: 'offline', count: 0, errors: 1 }],
      count: 0,
      running: false,
    },
  });
  await f.index.reconfigure();
  expect(f.configure).toHaveBeenCalledTimes(2);
});

it('tells the person who asked for a rebuild that it failed', async () => {
  const f = fixture();
  f.configure.mockRejectedValueOnce(new Error('No worker'));
  await expect(f.index.rebuild()).rejects.toThrow('No worker');
  expect(f.configure).toHaveBeenCalledWith(f.settings.search, true);
  expect(f.diagnose).not.toHaveBeenCalled();
});

it('never indexes from the defaults that stand in for an unreadable config.jsonc', async () => {
  const f = fixture();
  Object.assign(f.snapshot, { config: { fallback: 'defaults' } });
  await f.index.refresh();
  await f.index.rebuild();
  expect(f.configure).not.toHaveBeenCalled();
});

it('is the only way the desktop configures the index', () => {
  const bridge = readFileSync(new URL('../src/desktop/bridge.ts', import.meta.url), 'utf8');
  expect(bridge).not.toMatch(/files\.configure\(/);
});
