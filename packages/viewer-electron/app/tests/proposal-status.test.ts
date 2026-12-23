/**
 * A reviewed agent proposal leaves one durable record when it reaches a final status. Saving
 * that record could fail without trace; the failure now reaches the diagnostic log.
 */
import { expect, it, vi } from 'vitest';
import { ProposalAudit } from '@/desktop/agents/proposal-audit';
import {
  finalProposalStatuses,
  isFinalProposalStatus,
  type AgentProposal,
  type ProposalStatus,
} from '@/domain/agents/requests';

it('names the final statuses once', () => {
  const statuses: ProposalStatus[] = ['review', 'running', ...finalProposalStatuses];
  expect(statuses.filter(isFinalProposalStatus)).toEqual([
    'completed',
    'failed',
    'rejected',
    'cancelled',
  ]);
});

const proposal = (status: ProposalStatus, id = 'review') =>
  ({ id, kind: 'command', title: 'Duplicate', status, clientID: 'client' }) as AgentProposal;

it('records a proposal once, when it reaches a final status', () => {
  const audit = vi.fn(async () => {});
  const records = new ProposalAudit({ audit, diagnose: vi.fn() });
  for (const status of ['review', 'running', 'completed', 'completed'] as const)
    records.record(proposal(status));
  expect(audit).toHaveBeenCalledExactlyOnceWith(
    'review:command',
    'completed',
    'Duplicate',
    'client',
  );
  records.record(proposal('rejected', 'another'));
  expect(audit).toHaveBeenCalledTimes(2);
});

it('reports a review record that was not saved', async () => {
  const diagnose = vi.fn();
  const records = new ProposalAudit({
    audit: vi.fn().mockRejectedValue(new Error('Disk full')),
    diagnose,
  });
  records.record(proposal('failed'));
  await vi.waitFor(() => expect(diagnose).toHaveBeenCalledOnce());
  expect(diagnose.mock.calls[0]![0]).toBe('An agent review record was not saved: Disk full');
});
