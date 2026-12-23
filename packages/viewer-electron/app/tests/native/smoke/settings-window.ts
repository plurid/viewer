/** The native Settings window: its own debugger target, opened, driven and closed by a scenario. */
import type { SettingsPatch } from '@/domain/services';
import type { OwnedLaunch } from '@tests/native/runtime/owned-application';
import { exists, patchSettings } from '@tests/native/runtime/page';
import { PageConnection } from '@tests/native/runtime/page-connection';
import { pageCall, type PageExpression } from '@tests/native/runtime/page-function';
import { debugTargets, type Until } from './native-app';
import { openSettings, settingsRevision } from './page-functions';

/** Clicks the input of the Settings row labelled `label`. */
function toggleSetting(label: string) {
  const row = Array.from(document.querySelectorAll('.settings-row')).find(
    (row) => row.querySelector('span')?.firstChild?.textContent?.trim() === label,
  );
  const input = row?.querySelector('input');
  if (!input) throw new Error('Missing setting');
  input.click();
}

/** Whether Settings lists the category `label`; with `press`, opens it and throws when missing. */
export function categoryButton(label: string, press: boolean) {
  const button = Array.from(
    document.querySelectorAll<HTMLButtonElement>('.settings-navigation button'),
  ).find((button) => button.textContent.trim() === label);
  if (press) button!.click();
  return !!button;
}

const isSettings = (target: { url: string }) => target.url.includes('window=settings');

/** Earlier names of two categories, which the scenarios still use. */
const renamedCategories: Record<string, string> = { Appearance: 'Browsing', Sidebar: 'Navigation' };

export function settingsWindow(
  app: OwnedLaunch,
  workspace: { evaluate: PageConnection['evaluate']; until: Until },
) {
  const { evaluate, until } = workspace;
  let connection: PageConnection | undefined;
  let shown = false;

  async function connected(): Promise<PageConnection> {
    if (connection?.isOpen) return connection;
    const target = await until(
      async () => (await debugTargets(app)).find(isSettings),
      Boolean,
      'native Settings target',
    );
    connection = await PageConnection.open(target!.webSocketDebuggerUrl, { window: 'Settings' });
    return connection;
  }

  async function settingsCommand<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    return (await connected()).command<T>(method, params);
  }

  async function settingsEvaluate<R>(expression: PageExpression<R>): Promise<Awaited<R>> {
    return (await connected()).evaluate(expression);
  }

  /** From here on `text`, `snapshot` and Close mean Settings, until it is closed or left. */
  async function openSettingsProbe(): Promise<void> {
    shown = true;
    await until(
      () => settingsEvaluate(exists('.settings-window')),
      Boolean,
      'loaded native Settings',
    );
  }

  /** Changes a setting the workspace window may not (search content, agents) where a person changes
   * it. The settings service refuses those from the workspace (`workspaceMayPatch`). */
  async function patchInSettings(...patches: SettingsPatch[]): Promise<void> {
    await evaluate(pageCall(openSettings));
    await until(
      () => settingsEvaluate(exists('.settings-window')),
      Boolean,
      'native Settings for a setting changed there',
    );
    await settingsEvaluate(patchSettings(...patches));
  }

  async function setting(label: string, wait = true): Promise<void> {
    const revision = await settingsEvaluate(pageCall(settingsRevision));
    await settingsEvaluate(pageCall(toggleSetting, label));
    if (wait)
      await until(
        () => evaluate(pageCall(settingsRevision)),
        (value) => value > revision,
        `live setting ${label}`,
      );
  }

  /** Opens the Settings category `label`, and Settings itself first when needed. */
  async function tab(label: string): Promise<void> {
    if (!shown) await evaluate(pageCall(openSettings));
    await openSettingsProbe();
    const category = renamedCategories[label] ?? label;
    await until(
      () => settingsEvaluate(pageCall(categoryButton, category, false)),
      Boolean,
      `Settings category ${category}`,
    );
    await settingsEvaluate(pageCall(categoryButton, category, true));
  }

  /** Closes the window and waits until it is gone. Closing destroys this debugger target before it
   * necessarily answers, so the close is observed instead of awaiting that answer. */
  async function closeSettings(): Promise<void> {
    void settingsEvaluate(pageCall(() => window.close())).catch(() => undefined);
    await until(
      async () => (await debugTargets(app)).some(isSettings),
      (present) => !present,
      'flushed and closed native Settings',
    );
    connection?.close();
    connection = undefined;
    shown = false;
  }

  return {
    settingsCommand,
    settingsEvaluate,
    openSettingsProbe,
    patchInSettings,
    setting,
    tab,
    closeSettings,
    settingsShown: () => shown,
    /** Leaves Settings open; `text` and `snapshot` mean the workspace again. */
    leaveSettings: () => {
      shown = false;
    },
    disconnectSettings: () => connection?.close(),
  };
}
