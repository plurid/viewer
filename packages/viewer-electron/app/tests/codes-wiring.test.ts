import { beforeEach, expect, it, vi } from 'vitest';
import { createCodeHandlers } from '@/desktop/ipc/code-handlers';
import { schemas } from '@/desktop/ipc/schemas';
import { stateSchema } from '@/desktop/persistence/storage';
import { agentCommandID } from '@/domain/agents/safety';
import { codeBatchLimits } from '@/domain/barcodes/batch';
import type { Bootstrap } from '@/domain/contracts';
import { paneTitle } from '@/domain/workspaces/planes';
import { startCodeReading } from '@/renderer/codes/session';
import { addContentPane } from '@/renderer/state/panes';
import { activeWorkspace, getState, initialize } from '@/renderer/state/store';
import { contentPlaneActions } from '@/renderer/workspace/content-planes';
import { paneRoute } from '@/renderer/workspace/tree';
import { codeEntry } from './support/code-rows';

vi.mock('@/renderer/codes/session', () => ({ startCodeReading: vi.fn(async () => {}) }));

const page = new Uint8Array([1]);
const table = { destination: '/Scans', name: 'Codes.csv', csv: '"File"\r\n' };

beforeEach(() => {
  vi.stubGlobal('window', { dispatchEvent: vi.fn(), viewer: { save: vi.fn(async () => {}) } });
  initialize({
    home: '/Scans',
    platform: 'darwin',
    locations: [],
    state: null,
    openPaths: [],
  } as unknown as Bootstrap);
});

it('reads pages and saves tables for a person, never for an agent', async () => {
  const inPage = vi.fn(async () => ({ width: 1, height: 1, codes: [], truncated: false }));
  const createFile = vi.fn(() => 'job');
  const handlers = (agent: boolean) =>
    createCodeHandlers({
      codes: { inFile: vi.fn(), inPage, make: vi.fn() },
      resources: { documentRead: vi.fn() },
      operations: { createFile },
      isAgent: () => agent,
    });
  await expect(handlers(true).pictureCodes([page], 7)).rejects.toThrow('Only a person');
  await expect(handlers(true).saveCodeTable([table], 7)).rejects.toThrow('Only a person');
  expect([inPage.mock.calls.length, createFile.mock.calls.length]).toEqual([0, 0]);
  await handlers(false).pictureCodes([page], 7);
  expect(inPage).toHaveBeenCalledWith(page, expect.any(AbortSignal));
  expect(await handlers(false).saveCodeTable([table], 7)).toBe('job');
  expect(createFile).toHaveBeenCalledWith(
    '/Scans',
    'Codes.csv',
    Buffer.from(table.csv, 'utf8'),
    'person',
  );
  expect(() => agentCommandID('read-codes', [])).toThrow();
});

it('takes only a CSV with a local folder, and a page that is not empty', () => {
  const saves = (change: object) =>
    schemas.saveCodeTable.safeParse([{ ...table, ...change }]).success;
  expect(saves({})).toBe(true);
  expect(saves({ name: 'Codes.app' })).toBe(false);
  expect(saves({ destination: 'viewer-sftp://a/b' })).toBe(false);
  expect(schemas.pictureCodes.safeParse([page]).success).toBe(true);
  expect(schemas.pictureCodes.safeParse([new Uint8Array()]).success).toBe(false);
});

it('opens a plane that reads at once and is saved with its files alone', () => {
  const focusPane = vi.fn();
  const { openCodes } = contentPlaneActions({
    controller: () => ({ focusPane }) as never,
    registerContent: (pane, parentID) => addContentPane(pane, !parentID),
  });
  const files = Array.from({ length: codeBatchLimits.files + 1 }, (_, at) =>
    codeEntry(`${at}.png`),
  );
  openCodes('/Scans', [codeEntry('notes.txt'), ...files]);
  openCodes('/Scans');
  const [chosen, folder] = activeWorkspace().panes.flatMap((pane) =>
    pane.type === 'codes' ? [pane] : [],
  );
  expect(chosen!.sources).toHaveLength(codeBatchLimits.files);
  expect(folder).toEqual({ id: expect.any(String), type: 'codes', path: '/Scans' });
  expect(startCodeReading).toHaveBeenCalledTimes(2);
  expect(focusPane).toHaveBeenLastCalledWith(folder!.id, { activate: true });
  expect(stateSchema.safeParse(getState().saved).success).toBe(true);
  expect(paneTitle(folder!)).toBe('Codes · Scans');
  expect(paneRoute('codes', folder!.id)).toBe(`/codes/${folder!.id}`);
  const extra = structuredClone(getState().saved);
  Object.assign(extra.workspaces[0]!.panes.at(-1)!, { rows: ['secret'] });
  expect(stateSchema.safeParse(extra).success).toBe(false);
});
