import { sharedClientID } from '@/domain/agents/clients';
import type { AgentProposal } from '@/domain/agents/requests';
import { isFinalProposalStatus } from '@/domain/agents/requests';
import type { DiagnosticErrorFields } from '@/domain/diagnostics/failure';
import { diagnosticFailure } from '@/domain/diagnostics/failure';
import { errorMessage } from '@/domain/errors';
import type { AgentClients } from './agent-clients';

const rememberedLimit = 2000;

interface AuditPorts {
  audit(...record: Parameters<AgentClients['audit']>): Promise<void>;
  diagnose(detail: string, fields: DiagnosticErrorFields): void;
}

/** Each reviewed agent request leaves one durable record of its outcome. */
export class ProposalAudit {
  private readonly recorded = new Set<string>();

  constructor(private readonly ports: AuditPorts) {}

  record(proposal: AgentProposal): void {
    const status = proposal.status;
    if (!isFinalProposalStatus(status)) return;
    if (this.recorded.has(proposal.id)) return;
    this.recorded.add(proposal.id);
    if (this.recorded.size > rememberedLimit)
      this.recorded.delete(this.recorded.values().next().value!);
    const files = proposal.target?.selection.map((file) => file.path) ?? [];
    const detail = [
      proposal.title,
      files.length ? `${files.length} items: ${files.slice(0, 5).join(', ')}` : '',
      proposal.error ?? '',
    ]
      .filter(Boolean)
      .join(' · ');
    void this.ports
      .audit('review:' + proposal.kind, status, detail, proposal.clientID ?? sharedClientID)
      .catch((error) =>
        this.ports.diagnose(
          `An agent review record was not saved: ${errorMessage(error)}`,
          diagnosticFailure(error),
        ),
      );
  }
}
