import { tr } from '@/domain/language/text';
import type { ViewerAPI } from '@/domain/contracts';
import type { MediaDraft, MediaReply } from '@/domain/media/documents';
import type { MediaTransform } from '@/domain/operations/transforms';
import { editedSequence } from '@/domain/media/sequence';
import { errorText } from '@/renderer/ui/error-text';
interface Snapshot {
  draft?: MediaDraft;
  loading: boolean;
  dirty: boolean;
  saving: boolean;
  error?: string;
  unavailable?: boolean;
}
export function mediaDraft(value: MediaReply): MediaDraft {
  if (!value || !('plan' in value)) throw new Error(tr('The media draft could not be opened.'));
  return value;
}
/** Editor state outlives engine culling. Autosaves serialize against the private
 * draft revision and join Viewer's existing durable-save barrier. */
class DraftSession {
  private value: Snapshot = { loading: true, dirty: false, saving: false };
  private listeners = new Set<() => void>();
  private revision = 0;
  private edits = 0;
  private reloads = 0;
  private pending?: Promise<void>;
  private choosing?: Promise<void>;
  get idle() {
    return !this.listeners.size && !this.value.dirty && !this.pending && !this.choosing;
  }
  private timer?: ReturnType<typeof setTimeout>;
  private off: () => void;
  constructor(
    readonly id: string,
    private api: ViewerAPI,
  ) {
    this.off = api.onEvent((event) => {
      if (
        event.type !== 'file-access' ||
        !this.value.draft?.sources.some(
          (source) =>
            source.path === event.path ||
            source.path.startsWith(event.path.replace(/\/$/, '') + '/'),
        )
      )
        return;
      this.publish({
        unavailable: true,
        error: tr('File access changed. Try again to check its sources.'),
      });
    });
    void this.reload();
  }
  snapshot = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private publish(patch: Partial<Snapshot>) {
    this.value = { ...this.value, ...patch };
    for (const listener of this.listeners) listener();
  }
  async reload() {
    const request = ++this.reloads;
    try {
      // A source/access retry must never replace editing decisions that failed to autosave.
      await this.flush();
      const edits = this.edits;
      const draft = mediaDraft(await this.api.media({ kind: 'get', id: this.id }));
      if (request !== this.reloads) return;
      if (edits !== this.edits || this.value.dirty || this.pending) {
        this.publish({ loading: false, unavailable: false });
        return;
      }
      this.revision = draft.revision;
      this.publish({ draft, loading: false, dirty: false, error: undefined, unavailable: false });
    } catch (error) {
      if (request !== this.reloads) return;
      this.publish({
        loading: false,
        error: String(errorText(error) || error),
        unavailable: true,
      });
    }
  }
  plan(update: (value: MediaTransform) => MediaTransform) {
    if (!this.value.draft) return;
    this.edits++;
    this.publish({
      draft: {
        ...this.value.draft,
        plan: editedSequence(update(this.value.draft.plan), this.value.draft.sources),
      },
      dirty: true,
      error: undefined,
    });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush().catch(() => {}), 200);
  }
  async choose(media: 'audio' | 'video') {
    await this.flush();
    if (this.choosing) throw new Error(tr('Finish choosing a source in the other plane first.'));
    const revision = this.revision;
    const run = async () => {
      const reply = mediaDraft(
        await this.api.media({ kind: 'choose', id: this.id, revision, media }),
      );
      if (reply.revision === revision) return;
      this.reloads++;
      this.revision = reply.revision;
      const local = this.value.draft?.plan;
      // Another view of this draft can edit the sequence while the picker is open.
      if (local && this.value.dirty) {
        const plan = media === 'audio' ? { ...local, audio: reply.plan.audio } : local;
        this.publish({ draft: { ...reply, plan: editedSequence(plan, reply.sources) } });
      } else this.publish({ draft: reply, error: undefined });
    };
    this.choosing = run();
    try {
      await this.choosing;
    } finally {
      this.choosing = undefined;
      if (this.value.dirty) void this.flush().catch(() => {});
    }
  }
  flush(): Promise<void> {
    clearTimeout(this.timer);
    if (this.choosing) return this.choosing.then(() => this.flush());
    if (this.pending) return this.pending;
    const run = async () => {
      while (this.value.dirty && this.value.draft) {
        const plan = this.value.draft.plan;
        this.publish({ saving: true });
        try {
          const draft = mediaDraft(
            await this.api.media({ kind: 'update', id: this.id, revision: this.revision, plan }),
          );
          this.revision = draft.revision;
          this.publish({
            draft: { ...this.value.draft, revision: draft.revision },
            dirty: this.value.draft.plan !== plan,
            saving: false,
            error: undefined,
          });
        } catch (error) {
          this.publish({ saving: false, error: String(errorText(error) || error) });
          throw error;
        }
      }
    };
    const work = run();
    this.pending = work;
    void work.then(
      () => {
        if (this.pending === work) this.pending = undefined;
      },
      () => {
        if (this.pending === work) this.pending = undefined;
      },
    );
    return work;
  }
  dispose() {
    clearTimeout(this.timer);
    this.off();
  }
}
const owners = new WeakMap<ViewerAPI, Map<string, DraftSession>>();
export function mediaSession(id: string, api = window.viewer): DraftSession {
  let sessions = owners.get(api);
  if (!sessions) owners.set(api, (sessions = new Map()));
  let session = sessions.get(id);
  if (!session) {
    session = new DraftSession(id, api);
    sessions.set(id, session);
  }
  for (const [key, value] of sessions)
    if (sessions.size > 64 && value.idle && key !== id) {
      value.dispose();
      sessions.delete(key);
    }
  return session;
}
export async function flushMediaDrafts(api = window.viewer) {
  await Promise.all([...(owners.get(api)?.values() ?? [])].map((session) => session.flush()));
}
