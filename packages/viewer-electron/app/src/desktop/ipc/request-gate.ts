import type { IpcMainInvokeEvent } from 'electron';
import { ZodError } from 'zod';
import type { ApiMethod, ApiResult } from '@/domain/contracts';
import { errorMessage } from '@/domain/errors';
import { readerProblemFields } from '@/domain/previews/reader-problem';
import { performanceMeter } from '@/desktop/diagnostics/performance';
import type { JournalActivity } from '@/desktop/journal/activity';
import { InvalidConfigurationFile } from '@/desktop/preferences/settings';
import type { AgentDispatches } from '@/desktop/windows/agent-dispatch';
import type { WindowRecords } from '@/desktop/windows/window-records';
import { requestActions } from './request-actions';
import { methodWindows, schemas, type ApiHandlers } from './schemas';

interface GatePorts {
  records: Pick<WindowRecords, 'get' | 'require'>;
  dispatches: Pick<AgentDispatches, 'admit' | 'run'>;
  activity: Pick<JournalActivity, 'within'>;
  allowedURL(url: string): boolean;
  /** Made at the first request, once every service exists. */
  handlers(): ApiHandlers;
  /** A failure's text as a window may read it. */
  publicText(text: string): string;
}

/** The one way in for a window's requests: who sent it, whether its window may, and with what. */
export class RequestGate {
  private table?: ApiHandlers;

  constructor(private readonly ports: GatePorts) {}

  async request(
    event: IpcMainInvokeEvent,
    method: unknown,
    args: unknown,
    dispatchID?: unknown,
  ): Promise<ApiResult<unknown>> {
    try {
      if (
        !this.ports.records.get(event.sender.id) ||
        event.senderFrame !== event.sender.mainFrame ||
        !this.ports.allowedURL(event.senderFrame.url)
      )
        throw new Error('Untrusted IPC sender.');
      if (typeof method !== 'string' || !Object.hasOwn(schemas, method))
        throw new Error('Unknown Viewer API method.');
      const name = method as ApiMethod;
      const role = this.ports.records.require(event.sender.id).role;
      const allowed = methodWindows[name];
      if (role === 'settings' && allowed === 'viewer')
        throw new Error('The Settings window can’t do this. Use a workspace window.');
      if (role !== 'settings' && allowed === 'settings')
        throw new Error('Manage credentials in Settings.');
      return {
        ok: true,
        value: await performanceMeter.measure(name, args, async () =>
          this.call(name, args, event.sender.id, dispatchID),
        ),
      };
    } catch (error) {
      return {
        ok: false,
        error: this.failure(method, error, event.sender.id),
        ...readerProblemFields(error),
        code: (error as NodeJS.ErrnoException)?.code || 'VIEWER_ERROR',
      };
    }
  }

  /** Runs a method's handler with arguments its schema produced. */
  call<K extends ApiMethod>(
    method: K,
    args: unknown,
    sender: number,
    dispatchID?: unknown,
  ): unknown {
    const dispatch = this.ports.dispatches.admit(dispatchID, sender);
    const handler: ApiHandlers[K] = (this.table ??= this.ports.handlers())[method];
    const parsed = schemas[method].parse(args) as Parameters<ApiHandlers[K]>[0];
    const record = this.ports.records.get(sender);
    const target = record?.catalog?.target;
    const workspaceID = record?.workspaceID;
    const planeID =
      target && target.workspaceID === workspaceID && target.paneID !== 'none'
        ? target.paneID
        : undefined;
    return this.ports.dispatches.run(sender, dispatch, () =>
      this.ports.activity.within({ windowID: record?.originID, workspaceID, planeID }, () =>
        handler(parsed, sender),
      ),
    );
  }

  private failure(method: unknown, error: unknown, sender: number): string {
    if (!(error instanceof ZodError) && !(error instanceof InvalidConfigurationFile))
      return this.ports.publicText(errorMessage(error));
    const detail =
      error instanceof InvalidConfigurationFile
        ? (error.cause ?? error.message)
        : errorMessage(error);
    void this.table?.diagnosticReport([`Refused ${method} request: ${detail}`], sender);
    if (error instanceof InvalidConfigurationFile) return error.message;
    const reason = error.issues.find(
      (issue) => issue.code === 'custom' && issue.params?.userFacing === true,
    );
    if (reason) return reason.message;
    if (typeof method !== 'string' || !Object.hasOwn(requestActions, method))
      return "Viewer couldn't recognize the requested action.";
    return `Viewer couldn't ${requestActions[method as ApiMethod]}.`;
  }
}
