/** Document reading, a reviewed book rename, indexed search and an unapproved agent. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { exists, patchSettings, requiredValue } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { fileSelector, saveState } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** A document's text and evidence, read through a resource released afterwards. */
async function documentText(file: string) {
  const source = await window.viewer.resource(file);
  try {
    return await window.viewer.document(source.id);
  } finally {
    await window.viewer.release(source.id);
  }
}

const actionGet = (id: string) => window.viewer.actionGet(id);

const chapterQuery = (root: string) =>
  window.viewer.indexedQuery({ query: 'local chapter fixture', content: true, root });

async function verifyBookRename(smoke: Smoke, unchanged: string[]): Promise<void> {
  const {
    fixture,
    command,
    evaluate,
    until,
    text,
    click,
    key,
    paletteCommand,
    settleCamera,
    closePreview,
    snapshot,
    inventory,
  } = smoke;
  const documents = path.join(fixture.files, 'Documents');
  const book = path.join(documents, 'Book.epub');
  const bookBytes = await readFile(book);
  const brief = await evaluate(pageCall(documentText, path.join(documents, 'Project brief.pdf')));
  assert.ok(brief.text.includes('Searchable PDF text'));
  assert.equal(
    brief.evidence.some((item) => item.source.startsWith('OCR page')),
    false,
    'Ordinary document reading leaves OCR opt-in',
  );
  const inspected = await evaluate(
    pageCall(
      (file: string) => window.viewer.inspect(file, true, true),
      path.join(documents, 'Project brief.pdf'),
    ),
  );
  assert.ok(
    inspected.evidence.some(
      (item) => item.source.startsWith('OCR page') && item.text.includes('Viewer preview fixture'),
    ),
    'Explicit OCR uses the packaged local helper and returns recognized text',
  );
  await click(fileSelector(documents), 2);
  await until(text, (value) => value.includes('Book.epub'), 'book fixture listing');
  await click(fileSelector(book));
  await click('.plane-controls [aria-label="Frame plane"]');
  await settleCamera();
  await key(' ', 'Space');
  await until(
    () => evaluate(exists('.quick-preview .epub-viewer')),
    Boolean,
    'Space after the frame control',
  );
  await key('Escape', 'Escape');
  await click(fileSelector(book));
  await paletteCommand('Rename as book');
  await until(() => evaluate(exists('.action-config')), Boolean, 'book action configuration');
  await click('.action-config .primary');
  const plan = await until(
    () => evaluate(pageCall(() => window.viewer.actionList())),
    (plans) => plans.some((plan) => plan.recipeID === 'book-name' && plan.status === 'review'),
    'local book proposal',
  ).then((plans) =>
    plans.find((plan) => plan.recipeID === 'book-name' && plan.status === 'review')!,
  );
  assert.equal(
    path.basename(plan.rows[0].destination),
    '2000, J. E. Rehder, Fire in antiquity, Fixture Press.epub',
  );
  assert.deepEqual(await inventory(), unchanged, 'Creating a proposal must not modify files');
  await until(
    () => evaluate(exists('[aria-label="Evidence for Book.epub"]')),
    Boolean,
    'rendered proposal',
  );
  const destinationSelector = '[aria-label="Destination for Book.epub"]';
  assert.equal(
    await evaluate(requiredValue(destinationSelector)),
    path.basename(plan.rows[0].destination),
    'Review must show the complete proposed filename ahead of its directory',
  );
  await click(destinationSelector);
  await evaluate(pageCall(() => window.viewer.textEdit('selectAll')));
  await until(
    () =>
      evaluate(
        pageCall((selector: string) => {
          const input = document.querySelector<HTMLInputElement>(selector)!;
          return input.selectionStart === 0 && input.selectionEnd === input.value.length;
        }, destinationSelector),
      ),
    Boolean,
    'native Select All in review input',
  );
  // CDP bypasses Cocoa key bindings; pass the native editing command explicitly.
  await key('a', 'KeyA', 4, ['selectAll']);
  const editedName = '2000, J. E. Rehder, Reviewed title, Fixture Press.epub';
  await command('Input.insertText', { text: editedName });
  await click('[aria-label="Edit Path for Book.epub"]');
  assert.equal(
    await evaluate(requiredValue(destinationSelector)),
    path.join(documents, editedName),
    'Filename edits retain the intended destination directory',
  );
  await click(destinationSelector);
  await key('a', 'KeyA', 4, ['selectAll']);
  await command('Input.insertText', { text: plan.rows[0].destination });
  await click('[aria-label="Edit Name for Book.epub"]');
  await click('[aria-label="Evidence for Book.epub"]');
  await snapshot('action-review-native.png');
  await click('.task-dialog footer .primary');
  await until(
    () => evaluate(pageCall(actionGet, plan.id)),
    (plan) => plan.status === 'completed',
    'apply reviewed book rename',
  );
  assert.deepEqual(await readFile(plan.rows[0].destination), bookBytes);
  await click('.task-dialog footer button');
  await until(
    () => evaluate(pageCall(actionGet, plan.id)),
    (plan) => !plan.undoable,
    'undo reviewed rename',
  );
  assert.deepEqual(await inventory(), unchanged);
  await closePreview();
  await paletteCommand('Parent Folder');
}

async function verifyIndexedSearch(smoke: Smoke): Promise<void> {
  const {
    fixture,
    command,
    evaluate,
    until,
    click,
    key,
    contextMenu,
    paletteCommand,
    settleCamera,
    closePreview,
    snapshot,
    restoredEngine,
    patchInSettings,
  } = smoke;
  const documents = path.join(fixture.files, 'Documents');
  const book = path.join(documents, 'Book.epub');
  await evaluate(
    patchSettings({
      path: 'settings.savedSearches',
      value: [
        {
          id: 'qa-publications',
          name: 'Publication files',
          query: 'ext:pdf,epub',
          root: fixture.files,
          recursive: true,
        },
      ],
    }),
  );
  await paletteCommand('Publication files');
  await restoredEngine(2);
  await settleCamera();
  await until(
    () => evaluate(exists('.search-explorer [data-file-path]')),
    Boolean,
    'indexed search root',
  );
  await snapshot('search-native.png');
  await click(`.search-explorer ${fileSelector(book)}`);
  await key(' ', 'Space');
  await until(
    () => evaluate(exists('.quick-preview .epub-viewer')),
    Boolean,
    'Quick Preview from virtual search',
  );
  await key('Escape', 'Escape');
  await contextMenu(`.search-explorer ${fileSelector(book)}`);
  await command('Input.insertText', { text: 'Get info' });
  await key('Enter', 'Enter');
  await until(
    () =>
      evaluate(
        pageCall(() =>
          document
            .querySelector('.file-information')
            ?.closest('dialog[open]')
            ?.getAttribute('aria-label'),
        ),
      ),
    (title) => title === `“${path.basename(book)}” Info`,
    'shared search result file information',
  );
  await closePreview();
  await patchInSettings({ path: 'settings.search.contentRoots', value: [documents] });
  await until(
    () => evaluate(pageCall(chapterQuery, documents)),
    (result) => result.entries.some((file) => file.path === book),
    'explicitly granted local document-text indexing',
  );
  await patchInSettings(
    { path: 'settings.search.contentRoots', value: [] },
    { path: 'settings.search.paused', value: true },
  );
  await until(
    () => evaluate(pageCall(chapterQuery, documents)),
    (result) => !result.entries.length,
    'revoking text permission clears stored content while paused',
  );
  await patchInSettings({ path: 'settings.search.paused', value: false });
}

async function verifyUnapprovedAgent(smoke: Smoke): Promise<void> {
  const {
    fixture,
    binary,
    click,
    paletteCommand,
    snapshot,
    settingsEvaluate,
    patchInSettings,
    tab,
  } = smoke;
  const documents = path.join(fixture.files, 'Documents');
  const book = path.join(documents, 'Book.epub');
  await paletteCommand('Settings');
  for (const category of ['Browsing', 'Search', 'Actions', 'Models', 'Agents', 'Shortcuts']) {
    await tab(category);
    await snapshot('settings-' + category.toLowerCase() + '-native.png');
  }
  await patchInSettings({ path: 'settings.agents.enabled', value: true });
  const configuration = JSON.parse(
    await settingsEvaluate(
      pageCall(
        (root: string) =>
          window.viewer
            .agentClients({
              kind: 'create',
              client: {
                name: 'Smoke metadata',
                roots: [root],
                capabilities: ['metadata'],
                budgets: { maxReadBytes: 1048576, maxTasks: 1 },
              },
            })
            // a created client's reply carries its configuration
            .then((reply) => (reply as { configuration: string }).configuration),
        documents,
      ),
    ),
  ) as {
    mcpServers: { viewer: { env: Record<string, string> } };
  };
  const agent = spawn(binary, ['--mcp'], {
    env: { ...process.env, ...configuration.mcpServers.viewer.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let agentOutput = '';
  agent.stdout.on('data', (chunk) => {
    agentOutput += String(chunk);
  });
  let agentErrors = '';
  agent.stderr.on('data', (chunk) => {
    agentErrors += String(chunk);
  });
  const exited = new Promise<number | null>((resolve, reject) => {
    agent.once('error', reject);
    agent.once('exit', resolve);
  });
  try {
    agent.stdin.end(
      [
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'fixture', version: '1' },
          },
        },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'read_metadata', arguments: { path: book } },
        },
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'read_metadata',
            arguments: { path: path.join(fixture.files, 'README.md') },
          },
        },
      ]
        .map((request) => JSON.stringify(request))
        .join('\n') + '\n',
    );
    const code = await Promise.race([
      exited,
      delay(15000).then(() => {
        throw new Error('Packaged MCP client timed out');
      }),
    ]);
    const access = await settingsEvaluate(
      pageCall(() => window.viewer.agentAccess({ kind: 'state' })),
    );
    assert.equal(access.enabled, false);
    assert.equal(access.pending.enable, true);
    assert.notEqual(
      code,
      0,
      'Configuration and named credentials cannot grant native broker approval.',
    );
    assert.equal(
      agentOutput.trim(),
      '',
      'An unapproved connection exposes no tools or file metadata.',
    );
    assert.ok(agentErrors.includes('allow agent access in Settings → Agents'), agentErrors);
    console.log(
      'Agent smoke: native approval remains pending; named credentials cannot enable the broker. Authorized protocol checks run in the service suite.',
    );
  } finally {
    if (agent.exitCode === null && agent.signalCode === null) agent.kill('SIGKILL');
    await patchInSettings(
      { path: 'settings.agents.enabled', value: false },
      { path: 'settings.agents.roots', value: [] },
    );
  }
  await click('dialog [aria-label="Close"]');
}

export async function verifyServiceWorkflows(smoke: Smoke): Promise<void> {
  const { profile, evaluate, settleCamera, reloadPage, restoredEngine, savedState, inventory } =
    smoke;
  await delay(800);
  const original = await savedState();
  const unchanged = await inventory();
  await verifyBookRename(smoke, unchanged);
  await verifyIndexedSearch(smoke);
  await verifyUnapprovedAgent(smoke);
  await delay(800);
  await assert.rejects(readFile(path.join(profile, 'credentials-v1.json')), { code: 'ENOENT' });
  await evaluate(pageCall(saveState, original));
  await reloadPage();
  await restoredEngine(1);
  await settleCamera();
  assert.deepEqual(await inventory(), unchanged);
  console.log(
    'Services: packaged PDF extraction and OCR, Space after Frame, book proposal/review/apply/Undo, indexed virtual search, shared result commands and modeless Settings.',
  );
}
