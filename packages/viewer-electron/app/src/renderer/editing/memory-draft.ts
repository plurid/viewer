import type { UnsavedWork } from '@/domain/editing/unsaved-work';
import { report } from '@/renderer/state/store';

const historyLimit = 500;

/**
 * Work kept in this window's memory, with its undo, until the person saves it as a file (ADR 0037,
 * ADR 0038). A state is replaced, never changed, so what is unsaved is told by identity.
 */
export abstract class MemoryDraft<State> {
  state: State;
  protected saved: State;
  private past: State[] = [];
  private future: State[] = [];
  /** What is being typed: one field's keystrokes undo together. */
  private typing: string | undefined;
  private listeners = new Set<() => void>();
  private revision = 0;

  constructor(
    readonly path: string,
    protected readonly empty: State,
  ) {
    this.state = empty;
    this.saved = empty;
  }
  abstract get blank(): boolean;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.revision;
  protected publish(): void {
    this.revision++;
    tellUnsaved();
    for (const listener of this.listeners) listener();
  }
  get dirty(): boolean {
    return this.state !== this.saved && !this.blank;
  }
  get undoable(): boolean {
    return this.past.length > 0;
  }
  get redoable(): boolean {
    return this.future.length > 0;
  }
  /** The next keystroke begins a change of its own. */
  protected endTyping(): void {
    this.typing = undefined;
  }
  /** `typing` names what is typed into, so its next change joins this one. */
  change(state: State, typing?: string): void {
    if (!typing || typing !== this.typing)
      this.past = [...this.past, this.state].slice(-historyLimit);
    this.typing = typing;
    this.future = [];
    this.state = state;
    this.publish();
  }
  /** Replaces the state with one that Undo does not go back before. */
  protected restart(state: State): void {
    this.past = [];
    this.future = [];
    this.typing = undefined;
    this.state = state;
    this.publish();
  }
  protected markSaved(state: State): void {
    this.saved = state;
    this.typing = undefined;
    this.publish();
  }
  clear(): void {
    if (!this.blank) this.change(this.empty);
  }
  undo(): boolean {
    const before = this.past.at(-1);
    if (before === undefined) return false;
    this.past = this.past.slice(0, -1);
    this.future = [...this.future, this.state];
    this.typing = undefined;
    this.state = before;
    this.publish();
    return true;
  }
  redo(): boolean {
    const after = this.future.at(-1);
    if (after === undefined) return false;
    this.future = this.future.slice(0, -1);
    this.past = [...this.past, this.state];
    this.typing = undefined;
    this.state = after;
    this.publish();
    return true;
  }
}

/** Each kind of work says what it holds that is not saved. */
const holders = new Map<UnsavedWork['kind'], () => string[]>();
export function holdsUnsaved(kind: UnsavedWork['kind'], names: () => string[]): void {
  holders.set(kind, names);
}
let told = '[]';
/** Tells the desktop what would be lost with this window. */
export function tellUnsaved(): void {
  const work = [...holders].flatMap(([kind, names]) => names().map((name) => ({ kind, name })));
  const next = JSON.stringify(work);
  if (next === told) return;
  told = next;
  void window.viewer.unsavedWork(work).catch(report);
}
