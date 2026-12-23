import { tr } from '@/domain/language/text';
import type { AgentAccessRequest } from '@/domain/agents/clients';
import type { ApplicationSettings } from '@/domain/services';
import type { BrowserWindow } from 'electron';
import { confirmNatively } from '@/desktop/native/native-confirmation';
import type { SettingsService } from '@/desktop/preferences/settings';
import type { AgentBroker } from './agent-broker';

interface AccessPorts {
  broker: Pick<AgentBroker, 'access' | 'checkFolders' | 'start' | 'close'>;
  settings: Pick<SettingsService, 'snapshot' | 'patch'>;
  window(owner: number): BrowserWindow | undefined;
  /** The system's folder panel, whose choice is the person's confirmation. */
  chooseFolder(owner: number): Promise<string | null>;
}

/** The person's changes to agent access, and the agent server that follows them. */
export class AgentAccessChanges {
  private enabled?: boolean;
  private configuration: Promise<void> = Promise.resolve();

  constructor(private readonly ports: AccessPorts) {}

  /**
   * Settings → Agents changes the approval itself (`AgentAccess`) and mirrors it into config.jsonc.
   * Turning agents on and allowing a folder config.jsonc asks for are confirmed here, natively; the
   * folder panel is the confirmation of a folder the person chooses. Turning off and removing apply
   * first, so a config.jsonc that cannot be saved never keeps agents on.
   */
  async change(request: AgentAccessRequest, senderID: number): Promise<void> {
    const access = this.ports.broker.access;
    const window = this.ports.window(senderID);
    const agents = () => this.ports.settings.snapshot().settings.agents;
    const mirror = (value: Partial<ApplicationSettings['agents']>) =>
      this.ports.settings.patch(
        [{ path: 'settings.agents', value: { ...agents(), ...value } }],
        this.ports.settings.snapshot().revision,
      );
    if (request.kind === 'state') return;
    if (request.kind === 'capabilities') {
      const current = await access.capabilities();
      const added = request.capabilities.filter((capability) => !current.includes(capability));
      const change = { capabilities: request.capabilities };
      const review = added.length ? await access.captureReview(change) : undefined;
      if (
        added.length &&
        !(await confirmNatively(
          window,
          tr('Allow the shared agent connection more?'),
          tr('Clients with Viewer’s agent token will also have: {join}.', {
            join: added.join(', '),
          }),
          tr('Allow'),
        ))
      )
        return;
      await access.approve(change, review);
      await this.configure();
      return;
    }
    if (request.kind === 'enable' && !request.enabled) {
      await access.approve({ enabled: false });
      if (agents().enabled) await mirror({ enabled: false });
    } else if (request.kind === 'remove-folder') {
      await access.approve({ remove: [request.root] });
      if (agents().roots.includes(request.root))
        await mirror({ roots: agents().roots.filter((root) => root !== request.root) });
    } else if (request.kind === 'enable') {
      const { roots, capabilities } = await access.state();
      const change = {
        enabled: true,
        capabilities: capabilities.length
          ? capabilities
          : (['metadata', 'navigation', 'propose'] as const),
      };
      const review = await access.captureReview(change);
      if (
        !(await confirmNatively(
          window,
          tr('Allow local agent clients to use Viewer?'),
          (roots.length
            ? tr(
                'Clients with Viewer’s agent token can read and search these folders and propose changes for your review:',
              ) +
              '\n\n' +
              roots.join('\n')
            : tr('No folder is authorized yet: add one in Settings → Agents.')) +
            '\n\n' +
            tr('Shared capabilities: {capabilities}.\n\nYou can turn this off at any time.', {
              capabilities: change.capabilities.join(', '),
            }),
          tr('Allow'),
        ))
      )
        return;
      await access.approve(change, review);
      if (!agents().enabled) await mirror({ enabled: true });
    } else if (request.kind === 'allow') {
      const { pending } = await access.state();
      const roots = request.roots.filter((root) => pending.roots.includes(root));
      if (!roots.length) return;
      const change = { add: roots };
      const review = await access.captureReview(change);
      if (
        !(await confirmNatively(
          window,
          roots.length === 1
            ? tr('Allow agents to use this folder?')
            : tr('Allow agents to use these {count} folders?', { count: roots.length }),
          tr(
            'config.jsonc asks for them. Clients with Viewer’s agent token can read and search them and propose changes for your review:',
          ) +
            '\n\n' +
            roots.join('\n'),
          tr('Allow'),
        ))
      )
        return;
      await access.approve(change, review);
    } else {
      const root = await this.ports.chooseFolder(senderID);
      if (!root) return;
      await this.ports.broker.checkFolders([root]);
      const change = { add: [root] };
      const review = await access.captureReview(change);
      await access.approve(change, review);
      if (!agents().roots.includes(root)) await mirror({ roots: [...agents().roots, root] });
    }
    await this.configure();
  }
  /** Starts or stops the agent server for the access in effect when its turn comes: computed by
   * each caller, a settings change and an approval could land in either order. */
  configure(): Promise<void> {
    const task = this.configuration
      .catch(() => {})
      .then(async () => {
        const { enabled } = await this.ports.broker.access.state();
        if (this.enabled === enabled) return;
        this.enabled = enabled;
        await (enabled ? this.ports.broker.start() : this.ports.broker.close('off'));
      });
    this.configuration = task.catch((error) => {
      this.enabled = undefined;
      throw error;
    });
    return this.configuration;
  }
  /** Closes the server once the last queued start or stop has ended. */
  close(): Promise<void> {
    return this.configuration.catch(() => {}).then(() => this.ports.broker.close());
  }
}
