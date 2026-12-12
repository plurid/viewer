// Two-way sync of settings and interface preferences with the desktop configuration.
import type { FileEntry, UIPreferences, Look } from '../../domain/contracts';
import type { SettingsSnapshot } from '../../domain/services';
import { recentCommandLimit } from '../../domain/preferences/ui';
import { panePresentation } from '../../domain/preferences/folder-presentation';
import { getState, report, savePatch, update } from './core';
import { scopedPresentation } from './folder-presentation';
import { sameJSON } from '../../domain/json';
import { rememberSuggestion, selectionKind } from '../../domain/suggestions/rules';
import { rememberDismissal } from '../../domain/suggestions/insights';
import type { FirstRunStep } from '../../domain/preferences/first-run';
import { firstRunHintAfter } from '../../domain/preferences/first-run';

let preferenceTimer: ReturnType<typeof setTimeout> | undefined;
export const pendingPreferences = new Map<string, unknown>();
const pendingRevisions = new Map<string, number>();
let preferenceWrite: Promise<void> | undefined;
let activePreferences: ReadonlyMap<string, unknown> = new Map();
let serverSnapshot: SettingsSnapshot | undefined;
function preferenceKeys(path: string): string[] {
  return path.startsWith('@') ? (JSON.parse(path.slice(1)) as string[]) : path.split('.');
}
function containsPreference(parent: string, child: string): boolean {
  const parentKeys = preferenceKeys(parent);
  const childKeys = preferenceKeys(child);
  return (
    parentKeys.length <= childKeys.length &&
    parentKeys.every((key, index) => key === childKeys[index])
  );
}
function toPatch(path: string, value: unknown) {
  return path.startsWith('@')
    ? { path: 'settings.folders', keys: JSON.parse(path.slice(1)) as string[], value }
    : { path, value };
}
function requeueEntries(
  entries: Iterable<[string, unknown]>,
  entryRevisions: ReadonlyMap<string, number>,
): void {
  const newer = new Map(pendingPreferences);
  const newerRevisions = new Map(pendingRevisions);
  pendingPreferences.clear();
  pendingRevisions.clear();
  for (const [path, value] of entries) {
    if (newer.has(path)) continue;
    if ([...newer.keys()].some((pending) => containsPreference(pending, path))) continue;
    pendingPreferences.set(path, value);
    pendingRevisions.set(path, entryRevisions.get(path)!);
  }
  for (const [path, value] of newer) {
    pendingPreferences.set(path, value);
    pendingRevisions.set(path, newerRevisions.get(path)!);
  }
}
function advanceDescendants(
  writtenPaths: Iterable<string>,
  revision: number,
  targetRevisions: Map<string, number> = pendingRevisions,
): void {
  const written = [...writtenPaths];
  // A successful write replaces its entire field, so queued descendants may
  // build on its acknowledgement. Ancestors keep their original baseline:
  // advancing them could hide a peer's change to a sibling we did not write.
  for (const [path, base] of targetRevisions) {
    if (base <= revision && written.some((entry) => containsPreference(entry, path)))
      targetRevisions.set(path, revision);
  }
}
function isSettingsConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if ((error as { code?: unknown }).code === 'SETTINGS_CONFLICT') return true;
  const message = (error as { message?: unknown }).message;
  return (
    typeof message === 'string' &&
    message.includes('This setting changed in another window or config.jsonc')
  );
}
/** Sends queued preference patches after a short pause, merging rapid edits. */
export function schedulePreferences(): void {
  clearTimeout(preferenceTimer);
  preferenceTimer = setTimeout(() => {
    void flushPreferences().catch(report);
  }, 80);
}
export function resetPreferences(initial?: SettingsSnapshot): void {
  clearTimeout(preferenceTimer);
  pendingPreferences.clear();
  pendingRevisions.clear();
  activePreferences = new Map();
  serverSnapshot = initial ? structuredClone(initial) : undefined;
}
/** Remaps already-pending folder and sidebar paths in place when desktop renames or moves folders. */
export function remapPendingPreferences(map: (path: string) => string): void {
  const entries = [...pendingPreferences];
  const revisions = new Map(pendingRevisions);
  pendingPreferences.clear();
  pendingRevisions.clear();
  for (const [key, value] of entries) {
    const revision = revisions.get(key);
    let nextKey = key;
    let nextValue = value;
    if (key.startsWith('@')) {
      const keys = JSON.parse(key.slice(1)) as string[];
      if (keys[0] === 'settings' && keys[1] === 'folders' && keys[2]) {
        keys[2] = map(keys[2]);
        nextKey = '@' + JSON.stringify(keys);
      }
    } else if (
      (key === 'ui.sidebar.locations' || key === 'ui.sidebar.hidden') &&
      Array.isArray(value)
    ) {
      nextValue = value.map((item) => (typeof item === 'string' ? map(item) : item));
    } else if (
      key === 'ui.sidebar.labels' &&
      value &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      nextValue = Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([folder, label]) => [
          map(folder),
          label,
        ]),
      );
    }
    pendingPreferences.set(nextKey, nextValue);
    if (revision !== undefined) pendingRevisions.set(nextKey, revision);
  }
}
/** An explicit edit replaces any earlier failed intent for this field and supersedes older children. */
export function queuePreference(path: string, value: unknown): void {
  for (const existing of [...pendingPreferences.keys()]) {
    if (existing !== path && containsPreference(path, existing)) {
      pendingPreferences.delete(existing);
      pendingRevisions.delete(existing);
    }
  }
  // Delete before setting so Map iteration preserves chronological edit order across parent resets.
  pendingPreferences.delete(path);
  pendingPreferences.set(path, value);
  pendingRevisions.set(path, getState().settings.revision);
}
export async function flushPreferences(): Promise<void> {
  clearTimeout(preferenceTimer);
  if (preferenceWrite) {
    await preferenceWrite;
    if (pendingPreferences.size) await flushPreferences();
    return;
  }
  if (!pendingPreferences.size || !window.viewer.settingsPatch) return;
  const revisions = new Map(
    [...pendingPreferences.keys()].map((path) => [
      path,
      pendingRevisions.get(path) ?? getState().settings.revision,
    ]),
  );
  const revision = Math.min(...revisions.values());
  // A patch has one base revision. Keep intents from different snapshots in
  // separate writes so an older unrelated field cannot invalidate our own edit.
  const batch = new Map(
    [...pendingPreferences].filter(([path]) => revisions.get(path) === revision),
  );
  const patches = [...batch].map(([path, value]) => toPatch(path, value));
  activePreferences = batch;
  for (const path of batch.keys()) {
    pendingPreferences.delete(path);
    pendingRevisions.delete(path);
  }
  preferenceWrite = window.viewer
    .settingsPatch(patches, revision)
    .then((snapshot) => {
      advanceDescendants(batch.keys(), snapshot.revision);
      activePreferences = new Map();
      receiveSettings(snapshot);
    })
    .catch(async (error) => {
      if (!isSettingsConflict(error)) {
        requeueEntries(batch, revisions);
        throw error;
      }
      activePreferences = new Map();
      let conflictError: unknown = error;
      if (batch.size > 1) {
        const retryLater = new Map<string, unknown>();
        for (const [path, value] of batch) {
          if (
            pendingPreferences.has(path) ||
            [...pendingPreferences.keys()].some((pending) => containsPreference(pending, path))
          )
            continue;
          activePreferences = new Map([[path, value]]);
          try {
            const snapshot = await window.viewer.settingsPatch(
              [toPatch(path, value)],
              revisions.get(path)!,
            );
            advanceDescendants([path], snapshot.revision, pendingRevisions);
            advanceDescendants([path], snapshot.revision, revisions);
            activePreferences = new Map();
            receiveSettings(snapshot);
          } catch (entryError) {
            activePreferences = new Map();
            if (isSettingsConflict(entryError)) {
              conflictError = entryError;
            } else {
              retryLater.set(path, value);
            }
          }
        }
        if (retryLater.size) requeueEntries(retryLater, revisions);
      }
      if (window.viewer.settingsGet) {
        try {
          receiveSettings(await window.viewer.settingsGet());
        } catch {
          if (serverSnapshot) receiveSettings(serverSnapshot);
        }
      } else if (serverSnapshot) {
        receiveSettings(serverSnapshot);
      }
      throw conflictError;
    })
    .finally(() => {
      activePreferences = new Map();
      preferenceWrite = undefined;
    });
  await preferenceWrite;
  if (pendingPreferences.size) await flushPreferences();
}
export function changePreferences(transform: (ui: UIPreferences) => UIPreferences): void {
  const old = getState().saved.ui;
  const ui = transform(old);
  if (ui === old) return;
  savePatch({ ui });
  for (const group of ['sidebar', 'titlebar', 'space', 'list'] as const)
    for (const key of Object.keys(ui[group]) as (keyof (typeof ui)[typeof group])[]) {
      if (old[group][key] !== ui[group][key]) queuePreference(`ui.${group}.${key}`, ui[group][key]);
    }
  // whole, so a config.jsonc written before it gains it
  if (old.layout !== ui.layout) queuePreference('ui.layout', ui.layout);
  if (old.recentCommands !== ui.recentCommands)
    queuePreference('ui.recentCommands', ui.recentCommands);
  if (old.suggestionHistory !== ui.suggestionHistory)
    queuePreference('ui.suggestionHistory', ui.suggestionHistory ?? {});
  if (old.insightsDismissed !== ui.insightsDismissed)
    queuePreference('ui.insightsDismissed', ui.insightsDismissed ?? {});
  // only ever changed from a hint the profile holds, so never written where there was none
  if (old.firstRunHint !== ui.firstRunHint && ui.firstRunHint)
    queuePreference('ui.firstRunHint', ui.firstRunHint);
  schedulePreferences();
}
/** A command the person ran: first in Recent, and, for a file selection, in its kind's history. */
export function rememberCommand(id: string, selection: readonly FileEntry[] = []): void {
  const kind = selectionKind(selection);
  changePreferences((ui) => ({
    ...ui,
    recentCommands: [id, ...ui.recentCommands.filter((item) => item !== id)].slice(
      0,
      recentCommandLimit,
    ),
    ...(kind ? { suggestionHistory: rememberSuggestion(ui.suggestionHistory, kind, id) } : {}),
  }));
}
/** An insight card dismissed in a folder stays hidden there. */
export function dismissInsight(folder: string, id: string): void {
  changePreferences((ui) => ({
    ...ui,
    insightsDismissed: rememberDismissal(ui.insightsDismissed, folder, id),
  }));
}
/** The first-run tips learn that `step` was used: with every step used, they retire. */
export function noteFirstRunStep(step: FirstRunStep): void {
  changePreferences((ui) => {
    const firstRunHint = firstRunHintAfter(ui.firstRunHint, step);
    return firstRunHint === ui.firstRunHint ? ui : { ...ui, firstRunHint };
  });
}
/** Dismissed, the first-run tips retire for good. */
export function dismissFirstRunHint(): void {
  changePreferences((ui) =>
    ui.firstRunHint && ui.firstRunHint !== 'retired' ? { ...ui, firstRunHint: 'retired' } : ui,
  );
}
/** A line run from the command line, first in its history. */
export function rememberLine(line: string): void {
  const text = line.trim();
  if (!text || text.length > 500) return;
  const previous = getState().saved.lineHistory ?? [];
  savePatch({ lineHistory: [text, ...previous.filter((item) => item !== text)].slice(0, 200) });
}
export function setLook(look: Look): void {
  savePatch({ look });
  queuePreference('settings.appearance', look);
  schedulePreferences();
}
export function receiveSettings(snapshot: SettingsSnapshot): void {
  if (snapshot.revision < getState().settings.revision) return;
  serverSnapshot = structuredClone(snapshot);
  const next = structuredClone({ ui: snapshot.ui, settings: snapshot.settings });
  for (const [path, value] of new Map([...activePreferences, ...pendingPreferences])) {
    const keys: string[] = path.startsWith('@') ? JSON.parse(path.slice(1)) : path.split('.');
    let object = next as unknown as Record<string, unknown>;
    for (const key of keys.slice(0, -1)) {
      object[key] ||= {};
      object = object[key] as Record<string, unknown>;
    }
    if (value === null && keys[1] === 'folders') delete object[keys.at(-1)!];
    else object[keys.at(-1)!] = value;
  }
  const { ui, settings } = next;
  for (const [path, override] of Object.entries(settings.folders)) {
    const current = getState().settings.settings.folders[path];
    if (current && sameJSON(override, current)) settings.folders[path] = current;
  }
  for (const key of Object.keys(ui) as (keyof typeof ui)[])
    if (sameJSON(ui[key], getState().saved.ui[key]))
      Object.assign(ui, { [key]: getState().saved.ui[key] });
  for (const key of Object.keys(settings) as (keyof typeof settings)[])
    if (sameJSON(settings[key], getState().settings.settings[key]))
      Object.assign(settings, { [key]: getState().settings.settings[key] });
  const workspaces = getState().saved.workspaces.map((space) => {
    let changed = false;
    const panes = space.panes.map((pane) => {
      if (pane.type !== 'folder') return pane;
      const value = panePresentation(
        scopedPresentation(pane.path, settings, ui, space, {
          profileID:
            space.id === getState().saved.activeWorkspace
              ? getState().saved.profile?.id
              : undefined,
          systemLook: snapshot.systemLook ?? snapshot.look,
        }),
      );
      if (Object.entries(value).every(([key, value]) => pane[key as keyof typeof pane] === value))
        return pane;
      changed = true;
      return { ...pane, ...value };
    });
    return changed ? { ...space, panes } : space;
  });
  update({
    ...getState(),
    settings: { ...snapshot, settings, ui },
    saved: {
      ...getState().saved,
      workspaces,
      ui,
      look: snapshot.look,
      preferencesRevision: snapshot.revision,
    },
  });
}
