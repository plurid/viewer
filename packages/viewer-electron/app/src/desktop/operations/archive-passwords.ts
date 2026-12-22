import { randomUUID } from 'node:crypto';

const kept = 20;
/** Long enough for a job that waits its turn behind others. */
const lifetime = 60 * 60 * 1000;

/**
 * Passwords for archives, between the dialog and the job. They stay in memory and each is given
 * once: the operation's record on disk names a ticket, which opens nothing afterwards.
 */
export class ArchivePasswords {
  private held = new Map<string, { password: string; until: number }>();
  constructor(private now: () => number = Date.now) {}
  hold(password: string): string {
    this.forgetOld();
    const ticket = randomUUID();
    this.held.set(ticket, { password, until: this.now() + lifetime });
    if (this.held.size > kept) this.held.delete(this.held.keys().next().value!);
    return ticket;
  }
  take(ticket: string): string {
    this.forgetOld();
    const held = this.held.get(ticket);
    this.held.delete(ticket);
    if (!held) throw new Error('Viewer does not keep archive passwords. Start again and enter it.');
    return held.password;
  }
  private forgetOld(): void {
    for (const [ticket, { until }] of this.held) if (until < this.now()) this.held.delete(ticket);
  }
}
