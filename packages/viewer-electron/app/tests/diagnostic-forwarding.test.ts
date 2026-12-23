import { describe, expect, it, vi } from 'vitest';
import { Desktop } from '@/desktop/bridge';
import { ProposalAudit } from '@/desktop/agents/proposal-audit';
import { IndexConfiguration } from '@/desktop/search/index-configuration';
import { WindowLifetime } from '@/desktop/windows/window-lifetime';
import { WorkspaceSaves } from '@/desktop/windows/workspace-saves';
import { WorkspaceStartup } from '@/desktop/windows/workspace-startup';
import type { AgentProposal } from '@/domain/agents/requests';
import type { SettingsSnapshot } from '@/domain/services';
import { defaultSettings } from '@/domain/services';
import { lifetimePorts, stubWindow, windowRecords } from './support/window-records';
import { OptimizationReviews } from '@/desktop/transforms/optimization-reviews';
import { reportFailure } from '@/domain/diagnostics/report-failure';
import type { OperationJob } from '@/domain/contracts';
import type { DiagnosticErrorFields } from '@/domain/diagnostics/failure';

vi.mock('electron', () => ({ app: {} }));
vi.mock('@/desktop/preferences/profile-migration', () => ({
  planLegacyProfileRestoration: (state: unknown) => ({
    state,
    patches: [{ path: 'ui.space.grid', value: true }],
    warnings: [],
  }),
}));

function failure(): Error {
  const error = Object.assign(new TypeError('Private client document'), { code: 'ENOENT' });
  error.stack =
    'TypeError: Private client document\n' +
    '    at Private.Client (/Applications/Viewer.app/Contents/main.js:12:76)';
  return error;
}

type Diagnose = (detail: string, fields?: DiagnosticErrorFields) => void;

/** The desktop's own reporter, which its services are given. */
function fixture() {
  const desktop = Object.create(Desktop.prototype) as Desktop;
  const diagnose = vi.fn<Diagnose>();
  Object.assign(desktop, { options: { diagnose } });
  const diagnoseFailure = (error: unknown): void =>
    Reflect.get(desktop, 'diagnoseFailure').call(desktop, error);
  return { diagnose, diagnoseFailure };
}

function expectMetadata(fields: DiagnosticErrorFields | undefined): void {
  expect(fields).toMatchObject({ errorClass: 'TypeError', code: 'ENOENT' });
  expect(reportFailure({ ...fields }, '/Applications/Viewer.app', new Set(['ENOENT']))).toEqual({
    name: 'TypeError',
    code: 'ENOENT',
    frames: [{ path: 'Contents/main.js', line: 12, column: 76 }],
    outside: 0,
  });
}

describe('desktop failures keep their structured metadata', () => {
  it('records a rejected legacy profile restoration with its error fields', async () => {
    const { diagnose, diagnoseFailure } = fixture();
    const startup = new WorkspaceStartup({
      storage: { load: async () => ({ state: {} }) },
      settings: {
        load: async () => {},
        snapshot: () => ({ revision: 1 }),
        patch: vi.fn().mockRejectedValue(failure()),
      },
      definitions: { load: async () => {} },
      sessions: { seed: vi.fn() },
      diagnoseFailure,
    } as unknown as ConstructorParameters<typeof WorkspaceStartup>[0]);
    await startup.prepareSettings();
    expect(diagnose).toHaveBeenCalledOnce();
    expectMetadata(diagnose.mock.calls[0]![1]);
  });

  it('records each rejected window-close cleanup and state save with its error fields', async () => {
    const { diagnose, diagnoseFailure } = fixture();
    const windows = windowRecords();
    const saves = new WorkspaceSaves({
      sessions: {
        closeAndPersist: (_owner: number, write: (state: unknown) => Promise<void>) => write({}),
      },
      settings: { snapshot: () => ({}) },
      storage: { save: vi.fn().mockRejectedValue(failure()), layoutProtected: false },
    } as unknown as ConstructorParameters<typeof WorkspaceSaves>[0]);
    const ports = {
      ...lifetimePorts(windows),
      diagnoseFailure,
      workspaceClosed: (owner: number) =>
        void saves.windowClosed(owner).catch((error) => diagnoseFailure(error)),
    };
    ports.services.optimizationReviews.stopOwner.mockRejectedValue(failure());
    ports.services.webPreviews.stopOwner.mockRejectedValue(failure());
    const { window } = stubWindow(7);
    new WindowLifetime(ports).attach(window, 'viewer');
    window.emit('closed');
    await vi.waitFor(() => expect(diagnose).toHaveBeenCalledTimes(3));
    for (const [, fields] of diagnose.mock.calls) expectMetadata(fields);
  });

  it('keeps metadata when adding index reconfiguration context', async () => {
    const diagnose = vi.fn<Diagnose>();
    const index = new IndexConfiguration({
      settings: {
        snapshot: () => ({ settings: defaultSettings('/fixtures') }) as SettingsSnapshot,
      },
      search: { quiesce: async () => {} },
      files: { configure: vi.fn().mockRejectedValue(failure()) },
      diagnose,
      emit: vi.fn(),
    });
    await index.reconfigure();
    expect(diagnose.mock.calls[0]![0]).toBe('Index configuration failed: Private client document');
    expectMetadata(diagnose.mock.calls[0]![1]);
  });

  it('keeps metadata when adding agent audit context', async () => {
    const diagnose = vi.fn<Diagnose>();
    const audit = new ProposalAudit({ audit: vi.fn().mockRejectedValue(failure()), diagnose });
    audit.record({ id: 'review', title: 'Review', status: 'completed' } as AgentProposal);
    await vi.waitFor(() => expect(diagnose).toHaveBeenCalledOnce());
    expectMetadata(diagnose.mock.calls[0]![1]);
  });

  it('records a rejected optimization candidate disposal with its error fields', async () => {
    const unused = async (): Promise<never> => {
      throw new Error('This test must not reach a file or process.');
    };
    const diagnose = vi.fn<Diagnose>();
    const reviews = new OptimizationReviews(
      '/fixtures/candidates',
      { execute: unused, pdfInspect: unused },
      { grant: unused, release: vi.fn() },
      unused,
      () => 'job',
      unused,
      diagnose,
    );
    Reflect.set(reviews, 'jobs', new Map([['job', ['candidate']]]));
    Reflect.set(
      reviews,
      'candidates',
      new Map([
        [
          'candidate',
          {
            released: true,
            jobs: new Set(['job']),
            summary: { id: 'candidate', outputBytes: 0 },
            stage: { dispose: vi.fn().mockRejectedValue(failure()) },
          },
        ],
      ]),
    );
    reviews.jobChanged({ id: 'job', status: 'completed' } as OperationJob);
    await vi.waitFor(() => expect(diagnose).toHaveBeenCalledOnce());
    expectMetadata(diagnose.mock.calls[0]![1]);
  });
});
