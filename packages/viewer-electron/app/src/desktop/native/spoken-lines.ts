import { spawn } from 'node:child_process';

/** Says one line and settles once it was said, or could not be. `signal` cuts it short. */
export type Speaker = (line: string, signal: AbortSignal) => Promise<void>;

/**
 * macOS's own speech program with the voice chosen in System Settings. The line goes in on
 * standard input: nothing in it can be read as an option, and it is no shell's to expand.
 */
export const systemVoice: Speaker = (line, signal) =>
  new Promise((resolve) => {
    const child = spawn('/usr/bin/say', [], {
      cwd: '/',
      env: { PATH: '/usr/bin:/bin' },
      stdio: ['pipe', 'ignore', 'ignore'],
      signal,
      killSignal: 'SIGKILL',
      timeout: 20000,
    });
    child.on('error', () => resolve());
    child.on('close', () => resolve());
    child.stdin.on('error', () => {});
    child.stdin.end(line);
  });

/** Says lines one after another. While one is spoken, at most `waiting` more wait their turn;
 * the rest are dropped, since a line said minutes late tells nothing. */
export class SpokenLines {
  private queue: string[] = [];
  private speaking?: AbortController;
  private closed = false;
  constructor(
    private speak: Speaker = systemVoice,
    private waiting = 2,
  ) {}
  say(line: string): void {
    if (this.closed || (this.speaking && this.queue.length >= this.waiting)) return;
    this.queue.push(line);
    if (!this.speaking) void this.run();
  }
  private async run(): Promise<void> {
    for (let line = this.queue.shift(); line !== undefined; line = this.queue.shift()) {
      const controller = new AbortController();
      this.speaking = controller;
      await this.speak(line, controller.signal).catch(() => {});
      if (this.closed) break;
    }
    this.speaking = undefined;
  }
  /** Stops the line being said and forgets the ones waiting. */
  close(): void {
    this.closed = true;
    this.queue = [];
    this.speaking?.abort();
  }
}
