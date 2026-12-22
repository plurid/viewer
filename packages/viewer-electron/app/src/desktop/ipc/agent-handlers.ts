import type { AgentAccessRequest, AgentClient } from '@/domain/agents/clients';
import type { ApiHandlers } from './schemas';
import type { AgentBroker } from '@/desktop/agents/agent-broker';
import type { AgentRequests } from '@/desktop/agents/agent-requests';
import type { ObservationService } from '@/desktop/agents/observation';
import type { AgentCoordinator } from '@/desktop/agents/coordinator';
import type { AgentSessions } from '@/desktop/agents/sessions';
import type { AgentNotices } from '@/desktop/agents/notices';

type AgentHandlers = Pick<
  ApiHandlers,
  | 'observeRegion'
  | 'agentWork'
  | 'agentSessions'
  | 'agentReviewList'
  | 'agentReview'
  | 'agentGrants'
  | 'agentGrant'
  | 'agentClients'
  | 'agentAudit'
  | 'agentStop'
  | 'agentToken'
  | 'agentAccess'
  | 'agentNotices'
>;
interface AgentPorts {
  observation: Pick<ObservationService, 'request'>;
  work: Pick<AgentCoordinator, 'request' | 'stopAll'>;
  sessions: Pick<AgentSessions, 'request'>;
  notices: Pick<AgentNotices, 'request'>;
  requests: Pick<AgentRequests, 'list' | 'review' | 'listGrants' | 'grant'>;
  broker: Pick<
    AgentBroker,
    'clientRequest' | 'start' | 'stop' | 'credential' | 'clients' | 'access'
  >;
  isAgent(owner: number): boolean;
  changeAccess(request: AgentAccessRequest, owner: number): Promise<void>;
}

/** An MCP client's server entry: Viewer's executable in `--mcp` mode, authorized by `token`. */
function mcpConfiguration(token: string): string {
  const env = {
    VIEWER_AGENT_TOKEN: token,
    ...(process.env.VIEWER_DATA_DIRECTORY
      ? { VIEWER_DATA_DIRECTORY: process.env.VIEWER_DATA_DIRECTORY }
      : {}),
  };
  return JSON.stringify(
    { mcpServers: { viewer: { command: process.execPath, args: ['--mcp'], env } } },
    null,
    2,
  );
}

/** Access changes are confirmed natively; each reply is the approval then in effect. */
export function createAgentHandlers(ports: AgentPorts): AgentHandlers {
  const requirePerson = (owner: number) => {
    if (ports.isAgent(owner))
      throw new Error('Only the person can review requests or change agent access.');
  };
  return {
    observeRegion: ([request], owner) => {
      requirePerson(owner);
      return ports.observation.request(request, owner);
    },
    agentWork: ([request], owner) => {
      requirePerson(owner);
      return ports.work.request(request, owner);
    },
    agentSessions: ([request], owner) => {
      if (ports.isAgent(owner))
        throw new Error('Saved agent transcripts are available only to the person.');
      return ports.sessions.request(request, owner);
    },
    agentReviewList: () => ports.requests.list(),
    agentReview: async ([id, approve], owner) => {
      requirePerson(owner);
      return ports.requests.review(id, approve);
    },
    agentGrants: () => ports.requests.listGrants(),
    agentGrant: async ([actionID, root, capability, allow, clientID], owner) => {
      requirePerson(owner);
      return ports.requests.grant(actionID, root, capability, allow, clientID);
    },
    agentClients: async ([request], owner) => {
      // Settings alone sends this; a window carrying out an agent's command never removes a client
      if (request.kind === 'remove' && ports.isAgent(owner))
        throw new Error('Only you can remove an agent client, in Settings → Agents.');
      requirePerson(owner);
      const reply = await ports.broker.clientRequest(request);
      if (request.kind !== 'create') return reply;
      await ports.broker.start();
      const created = reply as {
        client: AgentClient;
        token: string;
      };
      return { ...created, configuration: mcpConfiguration(created.token) };
    },
    agentAudit: ([clientID]) => ports.broker.clients.history(clientID),
    agentStop: ([clientID]) => ports.broker.stop(clientID),
    agentToken: async (_args, owner) => {
      requirePerson(owner);
      await ports.broker.start();
      return mcpConfiguration(await ports.broker.credential());
    },
    agentAccess: async ([request], owner) => {
      requirePerson(owner);
      await ports.changeAccess(request, owner);
      return ports.broker.access.state();
    },
    agentNotices: ([request], owner) => {
      requirePerson(owner);
      return ports.notices.request(request, owner);
    },
  };
}
