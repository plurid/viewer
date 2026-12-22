import { tr } from '@/domain/language/text';
import { plural } from '@/domain/plural';
import { randomUUID } from 'node:crypto';
import {
  observationSchema,
  wholeArea,
  type ObservationFrame,
  type ObservationReply,
  type ObservationRequest,
  type Area,
  type WatchOptions,
  type WatchSummary,
} from '@/domain/agents/observation';
import { ObservationWatch } from './observation-watch';

export interface ObservationWindowKey {
  number: number;
  pid: number;
  launch: number;
  identity: string;
  application: string;
  title: string;
  width: number;
  height: number;
}
export interface Sharing {
  id?: string;
  signal?: AbortSignal;
  send(frame: ObservationFrame): Promise<{ id: string; done: boolean }>;
  stop(): void;
}
interface Fields {
  area: Area;
  ocr: boolean;
  accessibility: boolean;
}
interface Reading extends Pick<
  ObservationFrame,
  'picture' | 'width' | 'height' | 'text' | 'controls' | 'sourceSize'
> {
  signature: Uint8Array;
}
export interface Surface {
  read(area: Area, ocr: boolean, accessibility: boolean, signal: AbortSignal): Promise<Reading>;
}
export interface Sample {
  frame: ObservationFrame;
  signature: Uint8Array;
}
interface Draft {
  id: string;
  name: string;
  key?: ObservationWindowKey;
  surface: Surface;
  time: number;
  last?: { fields: Fields; sample: Sample };
}
interface Ports {
  person(owner: number): boolean;
  windows(): Promise<ObservationWindowKey[]>;
  capture(key: ObservationWindowKey): Promise<Surface>;
  plane(owner: number, rect: Area): Promise<Surface>;
  confirm(owner: number, title: string, detail: string, action: string): Promise<boolean>;
  prepare(
    owner: number,
    options: WatchOptions,
    description: string,
    signal: AbortSignal,
  ): Promise<Sharing | undefined>;
  changed(owner: number, watch?: WatchSummary): void;
}
function description(name: string, options: WatchOptions) {
  const { area, mode, seconds, limit, minutes, sharing, ocr, accessibility } = options;
  const coordinate = (value: number) => Math.round(value * 10000) / 100 + '%';
  return [
    tr('Window · {name}', { name }),
    tr('Region · Left {left} · Top {top} · Width {width} · Height {height}', {
      left: coordinate(area.x),
      top: coordinate(area.y),
      width: coordinate(area.width),
      height: coordinate(area.height),
    }),
    mode === 'text'
      ? tr('When text appears · {text}', { text: options.contains })
      : mode === 'interval'
        ? tr('At every interval')
        : tr('When the region changes'),
    tr('Every {seconds} · Up to {matches} · {minutes}', {
      seconds: plural(seconds, 'second'),
      matches: plural(limit, 'match', 'matches'),
      minutes: plural(minutes, 'minute'),
    }),
    ocr ? tr('Recognize text in this region on this Mac.') : '',
    accessibility ? tr('Read visible controls in this region.') : '',
    sharing === 'local'
      ? tr('Keep the latest match in Viewer.')
      : sharing === 'review'
        ? tr('Pause for review at each match.')
        : options.target?.picture
          ? tr('Send the selected region and its included text automatically.')
          : tr('Send only the included text automatically.'),
    tr('Stop from the Viewer title bar. Closing the window also stops capture.'),
  ]
    .filter(Boolean)
    .join('\n');
}

async function sample(
  draft: Pick<Draft, 'id' | 'name' | 'time' | 'key' | 'surface'>,
  fields: Fields,
  signal: AbortSignal,
): Promise<Sample> {
  const { area, ocr, accessibility } = fields;
  const { signature, ...result } = await draft.surface.read(area, ocr, accessibility, signal);
  signal.throwIfAborted();
  return {
    signature,
    frame: {
      ...result,
      id: draft.id,
      name: draft.name,
      time: draft.time,
      source: draft.key ? 'window' : 'plane',
      area,
    },
  };
}

/** All raw surfaces and crop grants belong to one person-operated desktop window and expire in memory. */
export class ObservationService {
  private readonly choices = new Map<number, Map<string, ObservationWindowKey>>();
  private readonly drafts = new Map<number, Draft>();
  private readonly watches = new Map<number, ObservationWatch>();
  private readonly pending = new Map<number, AbortController>();
  private readonly expiry = new Map<number, ReturnType<typeof setTimeout>>();
  private closed = false;
  constructor(private ports: Ports) {}
  private guard(owner: number) {
    if (this.closed || !this.ports.person(owner))
      throw new Error('Only the person can select or watch a window.');
  }
  private forget(owner: number) {
    clearTimeout(this.expiry.get(owner));
    this.expiry.delete(owner);
    this.choices.delete(owner);
    this.drafts.delete(owner);
  }
  private expire(owner: number) {
    clearTimeout(this.expiry.get(owner));
    const timer = setTimeout(() => {
      if (!this.watches.get(owner)?.active) this.ownerClosed(owner);
    }, 5 * 60000);
    timer.unref?.();
    this.expiry.set(owner, timer);
  }
  private async open(owner: number, id: string, signal: AbortSignal): Promise<ObservationReply> {
    const key = this.choices.get(owner)?.get(id);
    if (!key) throw new Error('Choose a window again.');
    const name = key.application + (key.title ? ' · ' + key.title : '');
    if (
      !(await this.ports.confirm(
        owner,
        tr('Take a snapshot of this window?'),
        tr(
          '{name}\nChoose the region in Viewer. This snapshot stays on this Mac until you choose to share it.',
          { name },
        ),
        tr('Take Snapshot'),
      ))
    )
      return { kind: 'cancelled' };
    signal.throwIfAborted();
    this.guard(owner);
    const surface = await this.ports.capture(key);
    signal.throwIfAborted();
    this.guard(owner);
    return this.show(owner, { key, surface, name, id, time: Date.now() }, signal);
  }
  private async show(owner: number, draft: Draft, signal: AbortSignal): Promise<ObservationReply> {
    const fields = { area: wholeArea, ocr: false, accessibility: false };
    const first = await sample(draft, fields, signal);
    this.guard(owner);
    this.forget(owner);
    this.drafts.set(owner, { ...draft, last: { fields, sample: first } });
    this.expire(owner);
    return { kind: 'frame', frame: first.frame };
  }
  async request(raw: ObservationRequest, owner: number): Promise<ObservationReply> {
    this.guard(owner);
    const req = observationSchema.parse(raw);
    const watch = this.watches.get(owner);
    if (req.kind === 'stop') {
      this.ownerClosed(owner);
      return { kind: 'status' };
    }
    if (req.kind === 'status') return watch?.status() ?? { kind: 'status' };
    if (req.kind === 'resume') {
      if (!watch || watch.summary.id !== req.id)
        throw new Error('This watch is no longer available.');
      watch.resume();
      return watch.status();
    }
    if (watch?.active) throw new Error('Stop this window’s watch before choosing another source.');
    if (this.pending.has(owner)) throw new Error('Finish choosing a region first.');
    const controller = new AbortController();
    this.pending.set(owner, controller);
    const { signal } = controller;
    try {
      if (watch) this.ownerClosedWatch(owner);
      if (req.kind === 'windows') {
        if (
          !(await this.ports.confirm(
            owner,
            tr('Choose a window to inspect?'),
            tr(
              'Viewer reads the names of visible windows on this Mac. macOS may ask for Screen Recording access. No pictures are taken until you choose a window.',
            ),
            tr('Show Windows'),
          ))
        )
          return { kind: 'cancelled' };
        signal.throwIfAborted();
        this.guard(owner);
        const available = await this.ports.windows();
        signal.throwIfAborted();
        this.guard(owner);
        const choices = new Map<string, ObservationWindowKey>();
        const windows = available.slice(0, 200).map((key) => {
          const id = randomUUID();
          choices.set(id, key);
          return { id, title: key.title, application: key.application };
        });
        this.forget(owner);
        this.choices.set(owner, choices);
        this.expire(owner);
        return { kind: 'windows', windows };
      }
      if (req.kind === 'window') return await this.open(owner, req.id, signal);
      if (req.kind === 'plane') {
        const surface = await this.ports.plane(owner, req.rect);
        signal.throwIfAborted();
        this.guard(owner);
        return await this.show(
          owner,
          { surface, id: randomUUID(), name: 'Preview', time: Date.now() },
          signal,
        );
      }
      const draft = this.drafts.get(owner);
      if (!draft || draft.id !== req.id)
        throw new Error('Select the source again. This snapshot has expired.');
      const fields: Fields = { area: req.area, ocr: req.ocr, accessibility: req.accessibility };
      if (req.kind === 'inspect') {
        if (req.accessibility) {
          if (!draft.key) throw new Error('Visible controls need an external window.');
          if (
            !(await this.ports.confirm(
              owner,
              tr('Include visible controls?'),
              tr('{name}\nRead accessibility labels of controls inside the region on this Mac.', {
                name: draft.name,
              }),
              tr('Include Controls'),
            ))
          )
            return { kind: 'cancelled' };
          signal.throwIfAborted();
          this.guard(owner);
        }
        const result = await sample(draft, fields, signal);
        this.guard(owner);
        draft.last = { fields, sample: result };
        this.expire(owner);
        return { kind: 'frame', frame: result.frame };
      }
      const { id, key, last, name } = draft;
      if (!key || !last || JSON.stringify(last.fields) !== JSON.stringify(fields))
        throw new Error('Review the selected window region before watching.');
      const detail = description(name, req);
      let sharing: Sharing | undefined;
      if (req.sharing === 'automatic') {
        sharing = await this.ports.prepare(owner, req, detail, signal);
        if (!sharing) return { kind: 'cancelled' };
      } else if (
        !(await this.ports.confirm(owner, tr('Watch this window region?'), detail, tr('Watch')))
      )
        return { kind: 'cancelled' };
      if (signal.aborted || !this.ports.person(owner)) {
        sharing?.stop();
        return { kind: 'cancelled' };
      }
      const next = new ObservationWatch(
        req,
        last.sample,
        async (token) => {
          const surface = await this.ports.capture(key);
          token.throwIfAborted();
          this.guard(owner);
          return sample({ surface, id, name, key, time: Date.now() }, fields, token);
        },
        () => !this.closed && this.ports.person(owner),
        (summary) => {
          if (!next.active) this.expire(owner);
          this.ports.changed(owner, summary);
        },
        sharing,
      );
      this.forget(owner);
      this.watches.set(owner, next);
      next.start();
      return next.status();
    } catch (error) {
      if (signal.aborted) return { kind: 'cancelled' };
      throw error;
    } finally {
      if (this.pending.get(owner) === controller) this.pending.delete(owner);
    }
  }
  private ownerClosedWatch(owner: number) {
    this.watches.get(owner)?.stop();
    this.watches.delete(owner);
    this.forget(owner);
    this.ports.changed(owner);
  }
  ownerClosed(owner: number) {
    this.pending.get(owner)?.abort();
    this.pending.delete(owner);
    this.ownerClosedWatch(owner);
  }
  close() {
    this.closed = true;
    for (const owner of new Set([
      ...this.expiry.keys(),
      ...this.watches.keys(),
      ...this.pending.keys(),
    ]))
      this.ownerClosed(owner);
  }
}
