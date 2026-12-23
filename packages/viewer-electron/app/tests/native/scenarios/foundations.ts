/** Folder keys and columns, embedded terminals, live configuration and agent consent. */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parse } from 'jsonc-parser';
import {
  click as clickElement,
  countOf,
  exists,
  patchSettings,
  textOf,
} from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import { planeCount } from '@tests/native/smoke/engine';
import { filePaths, fileSelector } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

const terminalWrite = (id: string, data: string) => window.viewer.terminalWrite(id, data);

/** Writes once the plane's session has started: the plane shows its terminal first. False while
 * the session is still starting. */
const writeWhenStarted = (id: string, data: string) =>
  window.viewer.terminalWrite(id, data).then(
    () => true,
    (error: unknown) => {
      if (String(error).includes('Terminal is no longer available')) return false;
      throw error;
    },
  );

/** The root plane of pane `folderID`, its terminal child and the angle between them. */
function terminalBranch(folderID: string, terminalID: string) {
  const parent = (window as unknown as SmokeWindow).__qaEngine.tree
    .get()
    .find((node) => node.routeDivisions.plane.parameters.id === folderID)!;
  const child = parent.children!.find(
    (node) => node.routeDivisions.plane.parameters.id === terminalID,
  )!;
  return {
    parent: parent.planeID,
    child: child.planeID,
    angle: Math.abs(child.location.rotateY - parent.location.rotateY),
  };
}

async function verifyFolderKeys(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, click, key } = smoke;
  await key('3', 'Digit3', 4);
  await until(
    () => evaluate(countOf('.file-column')),
    (count) => count > 0,
    'Finder columns shortcut',
  );
  const edge = '.is-active-column .browser-column-resizer';
  await click(edge);
  await key('ArrowRight', 'ArrowRight', 8);
  await until(
    () =>
      evaluate(
        pageCall(
          (folder: string) =>
            window.viewer
              .settingsGet()
              .then((value) => value.settings.folders[folder]?.columnWidth),
          fixture.files,
        ),
      ),
    (width) => width === 330,
    'keyboard browser column resize persisted',
  );
  await click(fileSelector(path.join(fixture.files, 'Documents')));
  await key('ArrowRight', 'ArrowRight');
  await until(
    () => evaluate(pageCall(filePaths, '.is-active-column [aria-selected=true]')),
    (paths) => path.dirname(paths[0] ?? '') === path.join(fixture.files, 'Documents'),
    'Finder Right enters the selected folder',
  );
  await key('ArrowLeft', 'ArrowLeft');
  assert.deepEqual(
    await evaluate(pageCall(filePaths, '.is-active-column [aria-selected=true]')),
    [path.join(fixture.files, 'Documents')],
    'Finder Left returns selection to the parent folder',
  );
  // As in Finder, List view opens the folder Columns has open: with a file selected, its own.
  await click(fileSelector(path.join(fixture.files, 'README.md')));
  await key('1', 'Digit1', 4);
  await until(
    () => evaluate(countOf('.file-head')),
    (count) => count > 0,
    'List view of the folder Columns had open',
  );
  await click(fileSelector(path.join(fixture.files, 'Transfers')));
  await key('ArrowDown', 'ArrowDown', 4);
  await until(
    () => evaluate(textOf('.plane-title')),
    (name) => name.includes('Transfers'),
    'Cmd Down enters a list folder',
  );
  await key('3', 'Digit3', 4);
  await key('ArrowUp', 'ArrowUp', 4);
  await until(
    () => evaluate(countOf('.file-head')),
    (count) => count > 0,
    'parent restores its own List view',
  );
  await evaluate(clickElement('.file-scroll'));
}

async function verifyTerminalPlanes(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, paletteCommand, settleCamera, panPlanesAway, snapshot } = smoke;
  const folderID = fixture.state.workspaces[0].panes[0].id;
  await paletteCommand('Open Terminal Plane');
  await until(
    () =>
      evaluate(
        pageCall(() =>
          Array.from(
            document.querySelectorAll<HTMLElement>('.terminal-plane'),
            (plane) => plane.dataset.terminalId!,
          ),
        ),
      ),
    (ids) => ids.length === 1,
    'embedded terminal lazy mount',
  );
  const terminalID = await evaluate(
    pageCall(() => document.querySelector<HTMLElement>('.terminal-plane')!.dataset.terminalId!),
  );
  await until(
    () => evaluate(countOf('.terminal-plane .xterm-screen')),
    (count) => count === 1,
    'packaged xterm ready',
  );
  await until(
    () => evaluate(pageCall(writeWhenStarted, terminalID, "printf 'PTY_%s\\n' READY; stty size\r")),
    Boolean,
    'terminal session started',
  );
  await until(
    () => evaluate(textOf('.terminal-plane .xterm-rows')),
    (text) => text.includes('PTY_READY'),
    'real PTY output',
  );
  await evaluate(pageCall(terminalWrite, terminalID, 'sleep 30\r'));
  await delay(100);
  await evaluate(pageCall(terminalWrite, terminalID, "\u0003printf 'INTERRUPT%s\\n' ED\r"));
  await until(
    () => evaluate(textOf('.terminal-plane .xterm-rows')),
    (text) => text.includes('INTERRUPTED'),
    'Ctrl C interrupts the foreground PTY command',
  );
  const child = await evaluate(pageCall(terminalBranch, folderID, terminalID));
  assert.ok(child.child, 'Terminal belongs to the originating root');
  assert.ok(Math.abs(child.angle - 90.1) < 0.001, 'Terminal opens at 90.1 degrees to its parent');
  await snapshot('desktop-native-terminal.png');
  await paletteCommand('New Files Plane');
  await until(
    () => evaluate(pageCall(planeCount)),
    (count) => count === 2,
    'new root from terminal context',
  );
  await paletteCommand('Open Terminal Plane');
  await until(
    () =>
      evaluate(
        pageCall(
          () =>
            (window as unknown as SmokeWindow).__qaEngine.tree
              .get()
              .flatMap((node) => node.children || []).length,
        ),
      ),
    (count) => count === 2,
    'each root owns its terminal',
  );
  const terminals = await evaluate(
    pageCall(() =>
      (window as unknown as SmokeWindow).__qaEngine.tree
        .get()
        .flatMap((root) =>
          (root.children || [])
            .filter((node) => node.route.includes('terminals'))
            .map((node) => node.routeDivisions.plane.parameters.id),
        ),
    ),
  );
  assert.equal(new Set(terminals).size, 2);
  await settleCamera();
  await panPlanesAway(`.terminal-plane:not([data-terminal-id="${terminalID}"])`);
  await until(
    () =>
      evaluate(
        pageCall(
          (id: string) => !document.querySelector(`.terminal-plane[data-terminal-id="${id}"]`),
          terminalID,
        ),
      ),
    Boolean,
    'inactive terminal React view detaches outside the camera',
  );
  // Exceed the flow-control high-water mark while no terminal React view is mounted.
  await evaluate(
    pageCall(
      terminalWrite,
      terminalID,
      "yes CULL_OUTPUT_abcdefghijklmnopqrstuvwxyz | head -c 1200000; printf '\\nSURVIVED_%s\\n' CULL\r",
    ),
  );
  await delay(300);
  await paletteCommand('Frame All Planes');
  await settleCamera();
  await until(
    () => evaluate(pageCall(() => document.body.textContent)),
    (text) => text.includes('SURVIVED_CULL'),
    'terminal screen and PTY survive culling',
  );
}

async function verifyLiveConfiguration(smoke: Smoke): Promise<void> {
  const { fixture, profile, evaluate, until, click, snapshot, settingsEvaluate, tab } = smoke;
  for (const category of ['Terminals', 'Configuration', 'Agents']) {
    await tab(category);
    await snapshot('desktop-native-' + category.toLowerCase() + '.png');
  }
  await tab('Actions');
  await settingsEvaluate(
    pageCall(() => {
      const summary = Array.from(document.querySelectorAll<HTMLElement>('details summary')).find(
        (element) => element.textContent.includes('Inspect path'),
      )!;
      summary.click();
      summary.scrollIntoView({ block: 'start' });
    }),
  );
  await snapshot('desktop-native-custom-action.png');
  await click('dialog [aria-label="Close"]');
  const configPath = path.join(profile, 'config.jsonc');
  const config = parse(await readFile(configPath, 'utf8'));
  config.settings.folders[fixture.files].mode = 'grid';
  await writeFile(
    configPath,
    '// Native external editor fixture.\n' + JSON.stringify(config, null, 2),
  );
  await until(
    () => evaluate(countOf('.grid-scroll')),
    (count) => count > 0,
    'external configuration edit reaches all matching roots',
  );
}

async function verifyAgentsStayPending(smoke: Smoke): Promise<void> {
  const { fixture, profile, settingsEvaluate, patchInSettings } = smoke;
  await patchInSettings(
    { path: 'settings.agents.enabled', value: true },
    { path: 'settings.agents.roots', value: [fixture.root] },
  );
  // Hidden smoke must exercise the pending-consent boundary. It cannot manufacture
  // a native approval; authorized protocol/review checks run in native/agent-consent.ts.
  const pendingAgentAccess = await settingsEvaluate(
    pageCall(() => window.viewer.agentAccess({ kind: 'state' })),
  );
  assert.equal(pendingAgentAccess.enabled, false);
  assert.deepEqual(pendingAgentAccess.roots, []);
  assert.equal(pendingAgentAccess.pending.enable, true);
  assert.ok(pendingAgentAccess.pending.roots.includes(fixture.root));
  await assert.rejects(readFile(path.join(profile, 'agent-connection-v1.json')), {
    code: 'ENOENT',
  });
  await patchInSettings(
    { path: 'settings.agents.enabled', value: false },
    { path: 'settings.agents.roots', value: [] },
  );
  console.log(
    'Agent smoke: requested access stays unapproved; genuine consent has a separate operator scenario.',
  );
}

async function verifyClearedFolderOverrides(smoke: Smoke): Promise<void> {
  const { evaluate, until, reloadPage } = smoke;
  await evaluate(patchSettings({ path: 'settings.folders', value: {} }));
  await reloadPage();
  await until(() => evaluate(exists('[data-viewer-plane]')), Boolean, 'reloaded workspace');
  assert.deepEqual(
    await evaluate(
      pageCall(() => window.viewer.settingsGet().then((value) => value.settings.folders)),
    ),
    {},
    'cleared folder overrides stay cleared after reopening',
  );
}

export async function verifyFoundations(smoke: Smoke): Promise<void> {
  await verifyFolderKeys(smoke);
  await verifyTerminalPlanes(smoke);
  await verifyLiveConfiguration(smoke);
  await verifyAgentsStayPending(smoke);
  await verifyClearedFolderOverrides(smoke);
}
