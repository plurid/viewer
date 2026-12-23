import { randomUUID } from 'node:crypto';
import type { UIPreferences } from '@/domain/contracts';
import type { ApplicationSettings } from '@/domain/services';
import { withoutWorkspaceDismissals } from '@/domain/suggestions/insights';
import type { JSONValue } from '@/domain/workspaces/project';

/** What of Viewer's configuration a client can see. */
export interface AgentConfiguration {
  settings: ApplicationSettings;
  ui: UIPreferences;
}
/** `validate` puts a random path where a hidden custom one stood, so the copy stays valid. */
export type ConfigurationUse = 'read' | 'validate';
/** Whether a path is inside the client's folders. The broker answers it, from its grants. */
export type PathCheck = (file: string) => Promise<boolean>;

/** Agents see the shape of execution settings, never secrets they may carry:
 * terminal environment values, shell scripts and program arguments (`--token=…`, which were
 * shown as they were until 2026-10-20) often hold tokens. */
export function redactedSettings(settings: ApplicationSettings): ApplicationSettings {
  const hidden = '[redacted]';
  return {
    ...settings,
    terminals: {
      ...settings.terminals,
      profiles: settings.terminals.profiles.map((profile) => ({
        ...profile,
        args: profile.args.map(() => hidden),
        env: Object.fromEntries(Object.keys(profile.env).map((key) => [key, hidden])),
      })),
    },
    customActions: settings.customActions.map((action) =>
      action.executor.kind === 'shell'
        ? { ...action, executor: { ...action.executor, script: hidden } }
        : action.executor.kind === 'executable'
          ? {
              ...action,
              executor: { ...action.executor, args: action.executor.args.map(() => hidden) },
            }
          : action,
    ),
  };
}

const isPathLike = (value: string): boolean =>
  value.startsWith('/') || value === '~' || value.startsWith('~/') || /^[A-Za-z]:[\\/]/.test(value);

async function filterPaths(items: readonly string[], allow: PathCheck): Promise<string[]> {
  const kept: string[] = [];
  for (const item of items) if (await allow(item)) kept.push(item);
  return kept;
}

async function filterPathRecord<Value>(
  record: Readonly<Record<string, Value>>,
  allow: PathCheck,
): Promise<Record<string, Value>> {
  const kept: Record<string, Value> = {};
  for (const [key, value] of Object.entries(record)) if (await allow(key)) kept[key] = value;
  return kept;
}

const profilePathPrefixes = new Set(['ui', 'ui.sidebar', 'settings', 'settings.browsing']);

async function filterProfileEntry(
  fieldPath: string,
  value: JSONValue,
  allow: PathCheck,
): Promise<JSONValue> {
  if (
    (fieldPath === 'ui.sidebar.locations' || fieldPath === 'ui.sidebar.hidden') &&
    Array.isArray(value) &&
    value.every((item): item is string => typeof item === 'string')
  )
    return filterPaths(value, allow);
  if (
    fieldPath === 'ui.sidebar.labels' &&
    value &&
    typeof value === 'object' &&
    !Array.isArray(value)
  )
    return filterPathRecord(value as Record<string, JSONValue>, allow);
  if (
    (fieldPath === 'settings.browsing.newPlanePath' ||
      fieldPath === 'settings.browsing.emptyWorkspacePath') &&
    typeof value === 'string'
  )
    return value && (await allow(value)) ? value : '';
  if (
    profilePathPrefixes.has(fieldPath) &&
    value &&
    typeof value === 'object' &&
    !Array.isArray(value)
  ) {
    const filtered: Record<string, JSONValue> = {};
    for (const [child, next] of Object.entries(value as Record<string, JSONValue>))
      filtered[child] = await filterProfileEntry(`${fieldPath}.${child}`, next, allow);
    return filtered;
  }
  return value;
}

async function filterProfileValues(
  values: Readonly<Record<string, JSONValue>>,
  allow: PathCheck,
): Promise<Record<string, JSONValue>> {
  const kept: Record<string, JSONValue> = {};
  for (const [key, value] of Object.entries(values))
    kept[key] = await filterProfileEntry(key, value, allow);
  return kept;
}

/** The configuration without secrets and without the paths `allow` refuses. */
export async function scopeConfiguration(
  snapshot: AgentConfiguration,
  mode: ConfigurationUse,
  allow: PathCheck,
): Promise<AgentConfiguration> {
  const redacted = redactedSettings(snapshot.settings);
  const hiddenCustomPath = () => `/viewer-redacted-${randomUUID()}`;
  const newPlanePath =
    redacted.browsing.newPlanePath && (await allow(redacted.browsing.newPlanePath))
      ? redacted.browsing.newPlanePath
      : mode === 'validate' &&
          redacted.browsing.newPlaneLocation === 'custom' &&
          redacted.browsing.newPlanePath
        ? hiddenCustomPath()
        : '';
  const emptyWorkspacePath =
    redacted.browsing.emptyWorkspacePath && (await allow(redacted.browsing.emptyWorkspacePath))
      ? redacted.browsing.emptyWorkspacePath
      : mode === 'validate' &&
          redacted.browsing.emptyWorkspaceLocation === 'custom' &&
          redacted.browsing.emptyWorkspacePath
        ? hiddenCustomPath()
        : '';
  const exclusions: string[] = [];
  for (const item of redacted.search.exclusions)
    if (!isPathLike(item) || (await allow(item))) exclusions.push(item);
  const savedSearches: ApplicationSettings['savedSearches'] = [];
  for (const item of redacted.savedSearches)
    if (!item.root || (await allow(item.root))) savedSearches.push(item);
  const scopedExecutable = async (value: string): Promise<string> =>
    isPathLike(value) && !(await allow(value)) ? '[redacted]' : value;
  const customActions: ApplicationSettings['customActions'] = [];
  for (const item of redacted.customActions) {
    const executor =
      item.executor.kind === 'executable' || item.executor.kind === 'shell'
        ? { ...item.executor, executable: await scopedExecutable(item.executor.executable) }
        : item.executor;
    customActions.push(
      item.when.directories
        ? {
            ...item,
            executor,
            when: {
              ...item.when,
              directories: await filterPaths(item.when.directories, allow),
            },
          }
        : { ...item, executor },
    );
  }
  const layouts: ApplicationSettings['layouts'] = [];
  for (const layout of redacted.layouts) {
    const planes: typeof layout.planes = [];
    for (const plane of layout.planes) {
      if (plane.kind === 'scratch') planes.push(plane);
      else if (plane.kind === 'search') {
        if (!plane.root || (await allow(plane.root))) planes.push(plane);
      } else if (!plane.path || (await allow(plane.path))) planes.push(plane);
    }
    if (planes.length) layouts.push({ ...layout, planes });
  }
  const profiles: ApplicationSettings['profiles'] = [];
  for (const profile of redacted.profiles)
    profiles.push({ ...profile, values: await filterProfileValues(profile.values, allow) });
  const terminalProfiles: ApplicationSettings['terminals']['profiles'] = [];
  for (const profile of redacted.terminals.profiles)
    terminalProfiles.push({
      ...profile,
      executable: await scopedExecutable(profile.executable),
    });
  const application =
    isPathLike(redacted.terminals.application) && !(await allow(redacted.terminals.application))
      ? ''
      : redacted.terminals.application;
  const tmuxExecutable = await scopedExecutable(redacted.terminals.tmux.executable);
  const socket =
    redacted.terminals.tmux.socket && !(await allow(redacted.terminals.tmux.socket))
      ? ''
      : redacted.terminals.tmux.socket;
  const settings: ApplicationSettings = {
    ...redacted,
    browsing: { ...redacted.browsing, newPlanePath, emptyWorkspacePath },
    folders: await filterPathRecord(redacted.folders, allow),
    customActions,
    terminals: {
      ...redacted.terminals,
      application,
      profiles: terminalProfiles,
      tmux: { ...redacted.terminals.tmux, executable: tmuxExecutable, socket },
    },
    search: {
      ...redacted.search,
      roots: await filterPaths(redacted.search.roots, allow),
      contentRoots: await filterPaths(redacted.search.contentRoots, allow),
      scanRoots: await filterPaths(redacted.search.scanRoots ?? [], allow),
      exclusions,
    },
    agents: {
      ...redacted.agents,
      roots: await filterPaths(redacted.agents.roots, allow),
    },
    savedSearches,
    layouts,
    profiles,
  };
  const dismissed = withoutWorkspaceDismissals(snapshot.ui.insightsDismissed);
  const ui: UIPreferences = {
    ...snapshot.ui,
    sidebar: {
      ...snapshot.ui.sidebar,
      locations: await filterPaths(snapshot.ui.sidebar.locations, allow),
      hidden: await filterPaths(snapshot.ui.sidebar.hidden, allow),
      labels: await filterPathRecord(snapshot.ui.sidebar.labels, allow),
    },
    insightsDismissed: dismissed ? await filterPathRecord(dismissed, allow) : undefined,
  };
  return { settings, ui };
}
