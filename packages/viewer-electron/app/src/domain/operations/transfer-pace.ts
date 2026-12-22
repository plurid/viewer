import { countedText, tr } from '@/domain/language/text';
/** How much of the last few seconds a transfer's speed is read from. */
const speedWindow = 5_000;
/** A speed read from less than this says more about the first packet than about the way. */
const speedSettles = 700;
/** Too little to tell how fast a way is: what a small file takes is its item's cost, not speed. */
const measurableBytes = 1_000_000;
/** How much of what is kept for a way comes from the newest job. */
const newestShare = 0.6;

/** What a copy or a move carries, as far as it is known. */
export interface TransferLoad {
  items: number;
  bytes: number;
}

/** A transfer's speed over its last seconds, from the bytes it reports as it goes. */
export class TransferMeter {
  private samples: { at: number; bytes: number }[] = [];

  constructor(readonly started: number) {}

  sample(at: number, bytes: number): void {
    const last = this.samples.at(-1);
    if (last && bytes < last.bytes) this.samples = [];
    this.samples.push({ at, bytes });
    while (this.samples.length > 2 && at - this.samples[1]!.at >= speedWindow) this.samples.shift();
  }

  /** Bytes a second, once enough time has passed to tell; it falls while nothing arrives. */
  speed(now: number): number | undefined {
    const first = this.samples[0];
    const last = this.samples.at(-1);
    if (!first || !last) return undefined;
    const elapsed = Math.max(now, last.at) - first.at;
    if (elapsed < speedSettles || last.bytes <= first.bytes) return undefined;
    return ((last.bytes - first.bytes) * 1000) / elapsed;
  }
}

interface RoutePace {
  bytesPerSecond?: number;
  secondsPerItem?: number;
}

/**
 * How long a way between two places takes, learned from the jobs that went it: this Mac to a
 * server, a server to this Mac, or one folder of this Mac to another. It says nothing of a way
 * nothing has gone yet.
 */
export class RoutePaces {
  private routes = new Map<string, RoutePace>();

  record(route: string, load: TransferLoad, seconds: number): void {
    if (load.items < 1 || !(seconds > 0)) return;
    const pace = this.routes.get(route) ?? {};
    const blend = (kept: number | undefined, seen: number) =>
      kept === undefined ? seen : kept * (1 - newestShare) + seen * newestShare;
    if (load.bytes >= measurableBytes && load.bytes / load.items >= measurableBytes / 10)
      pace.bytesPerSecond = blend(pace.bytesPerSecond, load.bytes / seconds);
    else pace.secondsPerItem = blend(pace.secondsPerItem, seconds / load.items);
    this.routes.set(route, pace);
  }

  /** The seconds a load would take, or nothing when the way has not been measured for it. */
  seconds(route: string, load: TransferLoad): number | undefined {
    const pace = this.routes.get(route);
    if (!pace) return undefined;
    const large = load.bytes >= measurableBytes;
    if (large && pace.bytesPerSecond === undefined) return undefined;
    if (!large && pace.secondsPerItem === undefined) return undefined;
    return (
      (pace.bytesPerSecond ? load.bytes / pace.bytesPerSecond : 0) +
      load.items * (pace.secondsPerItem ?? 0)
    );
  }
}

/** A length of time as a person would say it, never to a second nobody can promise. */
export function durationText(seconds: number): string {
  if (seconds < 5) return tr('a few seconds');
  if (seconds < 57.5)
    return countedText(Math.round(seconds / 5) * 5, '{count} second', '{count} seconds');
  if (seconds < 3570) {
    const minutes = Math.max(1, Math.round(seconds / 60));
    return countedText(minutes, '{count} minute', '{count} minutes');
  }
  const minutes = Math.round(seconds / 300) * 5;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return countedText(hours, '{count} hour', '{count} hours') + (rest ? ` ${rest} min` : '');
}

/** The same with “about” in front, but for what already says it is rough. */
export const aboutDuration = (seconds: number): string =>
  seconds < 5 ? durationText(seconds) : tr('about {duration}', { duration: durationText(seconds) });
