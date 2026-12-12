import { temporalIdentity } from '../src/domain/files/item-identity';
import {
  chmod,
  mkdir,
  readFile,
  readdir,
  realpath,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Chats } from '../src/desktop/chat/service';
import { ChatDocumentStore } from '../src/desktop/chat/documents';
import { Canvases } from '../src/desktop/canvases/service';
import { defaultSettings, type ModelProvider } from '../src/domain/services';
import type { ChatDocument, ChatReply, ChatStep } from '../src/domain/models/chat';
import { chatDocumentSchema, chatStepSchema } from '../src/domain/models/chat';
import { canvasLimits } from '../src/domain/canvases/document';
import { canvasModelMessages } from '../src/desktop/chat/model-context';
import type { AgentProposal } from '../src/domain/agents/requests';
import type { CapturedTarget } from '../src/domain/automation/actions';
import { entry } from '../src/desktop/files/filesystem';
import { temporaryRoot, trashTemporary } from '../tools/temporary';

const provider: ModelProvider = {
  id: 'test',
  name: 'Test model',
  kind: 'openai',
  endpoint: 'https://example.invalid/v1',
  model: 'test',
  allowContent: true,
};
const step = (kind: ChatStep['kind'], extra: Partial<ChatStep> = {}): ChatStep => ({
  kind,
  text: '',
  path: null,
  query: null,
  commandID: null,
  patches: [],
  renames: [],
  files: [],
  ...extra,
});
const document = (reply: ChatReply): ChatDocument => {
  if (Array.isArray(reply)) throw new Error('Expected a document.');
  return reply;
};
let root: string;
let chat: Chats;
let origin: {
  target: CapturedTarget;
  commands: { id: string; label: string; group: string; aliases: string[] }[];
};
let ports: ConstructorParameters<typeof Chats>[1];
const generate = vi.fn();
const inspect = vi.fn();
const command = vi.fn();
const rename = vi.fn();
const configuration = vi.fn();

beforeEach(async () => {
  vi.resetAllMocks();
  root = await temporaryRoot('viewer-chat-');
  await mkdir(path.join(root, 'context'));
  await mkdir(path.join(root, 'private'));
  await writeFile(path.join(root, 'context', 'notes.txt'), 'Original content');
  const settings = { ...defaultSettings(root), providers: [provider] };
  origin = {
    target: {
      workspaceID: 'w',
      paneID: 'p',
      rootID: 'p',
      directory: path.join(root, 'context'),
      selection: [],
    },
    commands: [{ id: 'hidden', label: 'Show hidden', group: 'View', aliases: [] }],
  };
  ports = {
    settings: () => settings,
    access: async () => {},
    generate,
    inspect,
    permit: async (_provider, signal, work) => work(signal),
    command,
    rename,
    configuration,
    valid: () => true,
    changed: () => {},
    aliases: () => new Map(),
  };
  chat = new Chats(path.join(root, 'private'), ports);
});
afterEach(async () => {
  await chat.close();
  await trashTemporary(root);
});

async function create(): Promise<ChatDocument> {
  return document(
    await chat.request({ kind: 'create', paths: [path.join(root, 'context')] }, 1, origin),
  );
}
async function settled(id: string): Promise<ChatDocument> {
  let current: ChatDocument | undefined;
  await vi.waitFor(
    async () => {
      current = document(await chat.request({ kind: 'open', id }, 1, origin));
      expect(current.status).not.toBe('running');
    },
    { timeout: 10_000 },
  );
  return current!;
}
async function send(id: string): Promise<void> {
  await chat.request({ kind: 'send', id, text: 'Inspect these files', providerID: provider.id }, 1);
}

describe('quoted conversations and canvases', () => {
  it('duplicates a tool with its context and inputs without a model request', async () => {
    const canvases = new Canvases(path.join(root, 'private'), { changed() {} });
    ports.canvases = canvases;
    const parent = await create();
    const attached = document(await chat.request({ kind: 'canvas', id: parent.id }, 1));
    const source = await canvases.write(1, attached.canvasID!, 0, 'Cost estimate', '<input>', {
      quantity: 3,
    });
    const disabled = await canvases.configure(1, source.id, source.revision, source.title, false);
    const copy = document(
      await chat.request({ kind: 'duplicate-canvas', id: source.id }, 1, origin),
    );
    expect(generate).not.toHaveBeenCalled();
    expect(copy.id).not.toBe(parent.id);
    expect(copy.canvasID).not.toBe(source.id);
    expect(copy.scopes).toEqual(parent.scopes);
    expect(copy.messages).toEqual([]);
    const tool = await canvases.read(1, copy.canvasID!);
    expect(tool.fork).toBeUndefined();
    await expect(canvases.apply(1, tool.id, tool.revision)).rejects.toThrow();
    expect(tool).toMatchObject({
      title: 'Cost estimate copy',
      enabled: false,
      state: { quantity: 3 },
    });
    await canvases.state(1, tool.id, tool.stateRevision, tool.revision, { quantity: 5 });
    expect(await canvases.read(1, source.id)).toEqual(disabled);
    await expect(
      chat.request({ kind: 'duplicate-canvas', id: source.id }, 2, origin),
    ).rejects.toThrow('another window');
  });

  it.each(['canvas_read', 'metadata'] as const)(
    'keeps the original deadline only for ordinary chat when the first step is %s',
    async (kind) => {
      const canvases = new Canvases(path.join(root, 'private'), { changed() {} });
      ports.canvases = canvases;
      const conversation = await create();
      const ordinary = new AbortController();
      const canvas = new AbortController();
      const timeout = AbortSignal.timeout;
      const deadlines = vi
        .spyOn(AbortSignal, 'timeout')
        .mockImplementation((ms) =>
          ms === 120000 ? ordinary.signal : ms === 480000 ? canvas.signal : timeout(ms),
        );
      try {
        generate
          .mockResolvedValueOnce(step(kind, { path: path.join(root, 'context', 'notes.txt') }))
          .mockImplementationOnce(async () => {
            ordinary.abort();
            return step('reply', { text: 'Finished.' });
          });
        await send(conversation.id);
        const first = await settled(conversation.id);
        expect(first.status, first.error).toBe(kind === 'canvas_read' ? 'idle' : 'stopped');
        if (kind === 'canvas_read') {
          generate.mockImplementationOnce(async () => {
            canvas.abort();
            return step('reply', { text: 'Too late.' });
          });
          await send(conversation.id);
          expect((await settled(conversation.id)).status).toBe('stopped');
        }
      } finally {
        deadlines.mockRestore();
      }
    },
  );

  it('saves and reopens a large canvas tool snapshot within the request budget', async () => {
    const canvases = new Canvases(path.join(root, 'private'), { changed() {} });
    ports.canvases = canvases;
    const conversation = await create();
    const saved = document(await chat.request({ kind: 'canvas', id: conversation.id }, 1));
    const html = '<main>' + 'x'.repeat(165000) + '</main>';
    await canvases.write(1, saved.canvasID!, 0, 'Table', html, {});
    generate
      .mockResolvedValueOnce(step('canvas_read'))
      .mockResolvedValueOnce(step('reply', { text: 'Done.' }));
    await send(saved.id);
    const result = await settled(saved.id);
    expect(result.status, result.error).toBe('idle');
    expect(generate.mock.calls.at(-1)![2].canvas.html).toBe(html);
    await chat.close();
    chat = new Chats(path.join(root, 'private'), ports);
    const reopened = document(await chat.request({ kind: 'open', id: saved.id }, 1, origin));
    expect(
      JSON.parse(reopened.messages.find((message) => message.role === 'tool')!.text).html,
    ).toBe(html);
  });

  it.each(['meta', 'openai'] as const)(
    'continues a large quoted canvas without duplicating snapshots (%s)',
    async (kind) => {
      const settings = ports.settings();
      settings.providers = [{ ...provider, kind }];
      ports.settings = () => settings;
      const canvases = new Canvases(path.join(root, 'private'), { changed() {} });
      ports.canvases = canvases;
      const parent = await create();
      const saved = document(await chat.request({ kind: 'canvas', id: parent.id }, 1));
      let canvas = await canvases.write(
        1,
        saved.canvasID!,
        0,
        'Comparison',
        '<main>' + '<p>Measured target</p>'.repeat(1700) + '</main>',
        {},
      );
      canvas = await canvases.state(1, canvas.id, canvas.stateRevision, canvas.revision, {
        selected: 'front',
        observations: 'Saved measurements. '.repeat(1400),
      });
      generate
        .mockResolvedValueOnce(step('canvas_read'))
        .mockResolvedValueOnce(step('reply', { text: 'Compare Front and Rear.' }));
      await send(parent.id);
      const first = await settled(parent.id);
      expect(first.status, first.error).toBe('idle');
      const history = first.messages.find((message) => message.role === 'tool')!;
      const selected = first.messages.at(-1)!;
      // Imported/reopened conversations can contain several large earlier snapshots.
      const stored: ChatDocument = {
        ...first,
        messages: [
          ...first.messages.slice(0, 1),
          ...Array.from({ length: 4 }, (_, index) => ({
            ...history,
            id: `00000000-0000-4000-8000-00000000000${index}`,
          })),
          selected,
        ],
      };
      expect(Buffer.byteLength(JSON.stringify(stored.messages))).toBeGreaterThan(256 * 1024);
      await chat.close();
      await new ChatDocumentStore(
        path.join(root, 'private', 'chat-documents', first.id + '.json'),
      ).save(stored);
      chat = new Chats(path.join(root, 'private'), ports);
      await chat.request({ kind: 'open', id: first.id }, 1, origin);
      const branch = document(
        await chat.request(
          {
            kind: 'branch',
            id: first.id,
            revision: stored.revision,
            messageID: selected.id,
            start: 8,
            end: 22,
          },
          1,
        ),
      );
      generate.mockClear();
      const requests: unknown[][] = [];
      generate.mockImplementation((...args) => {
        requests.push(structuredClone(args.filter((_, index) => index === 2 || index === 7)));
        return Promise.resolve(
          requests.length === 1 ? step('canvas_read') : step('reply', { text: 'Compared.' }),
        );
      });
      await send(branch.id);
      const result = await settled(branch.id);
      expect(result.status, result.error).toBe('idle');
      expect(generate).toHaveBeenCalledTimes(2);
      const input = generate.mock.calls.at(-1)![2];
      expect(input.quote).toBe('Front and Rear');
      expect(input.canvas.html).toBe(canvas.html);
      expect(input.canvas.state).toEqual(canvas.state);
      expect(Buffer.byteLength(JSON.stringify(input))).toBeLessThan(256 * 1024);
      expect(result.branch?.context).toEqual(stored.messages);
      expect(
        document(await chat.request({ kind: 'open', id: first.id }, 1, origin)).messages,
      ).toEqual(stored.messages);
      const currentTool = result.messages.find((message) => message.role === 'tool')!;
      expect(JSON.parse(currentTool.text).html).toBe(canvas.html);
      expect(input.messages.some((message: { id: string }) => message.id === currentTool.id)).toBe(
        kind !== 'meta',
      );
      const paired = generate.mock.calls.at(-1)![7].steps;
      expect(paired).toHaveLength(1);
      expect(paired[0].arguments.kind).toBe('canvas_read');
      expect(JSON.parse(paired[0].result)).toMatchObject({
        id: branch.canvasID,
        revision: 0,
        html: { $viewerContext: '#/canvas/html' },
        state: { $viewerContext: '#/canvas/state' },
      });
      expect(
        Buffer.byteLength(JSON.stringify(input)) + Buffer.byteLength(JSON.stringify(paired)),
      ).toBeLessThan(256 * 1024);
    },
  );

  it('bounds Meta paired steps within 256 KiB and deduplicates canvas snapshots in steps', async () => {
    const settings = ports.settings();
    settings.providers = [{ ...provider, kind: 'meta' }];
    ports.settings = () => settings;
    const canvases = new Canvases(path.join(root, 'private'), { changed() {} });
    ports.canvases = canvases;

    // 110 KiB canvas_write followed by canvas_read fits under 256 KiB once step results deduplicate HTML.
    const conversation = await create();
    await chat.request({ kind: 'canvas', id: conversation.id }, 1);
    const mediumHTML = '<!doctype html><html><body>' + 'x'.repeat(110_000) + '</body></html>';
    const captured: { input: unknown; steps: { arguments: ChatStep; result: string }[] }[] = [];
    generate.mockImplementation((_p, _i, input, _s, _sig, _l, _a, options) => {
      captured.push({
        input: structuredClone(input),
        steps: structuredClone(options?.steps ?? []),
      });
      if (captured.length === 1)
        return Promise.resolve(
          step('canvas_write', { text: mediumHTML, query: 'Big Canvas', commandID: '0' }),
        );
      if (captured.length === 2) return Promise.resolve(step('canvas_read'));
      return Promise.resolve(step('reply', { text: 'Done.' }));
    });
    await send(conversation.id);
    const okResult = await settled(conversation.id);
    expect(okResult.status, okResult.error).toBe('idle');
    expect(captured).toHaveLength(3);
    const round3 = captured[2]!;
    expect(
      Buffer.byteLength(JSON.stringify(round3.input)) +
        Buffer.byteLength(JSON.stringify(round3.steps)),
    ).toBeLessThanOrEqual(256 * 1024);
    expect(round3.steps[1]!.result).not.toContain(mediumHTML);
    expect(JSON.parse(round3.steps[1]!.result).html).toEqual({
      $viewerContext: '#/canvas/html',
    });

    // When input plus Meta paired steps exceeds 256 KiB, the turn stops before calling generate.
    const oversized = await create();
    await chat.request({ kind: 'canvas', id: oversized.id }, 1);
    const largeHTML = '<!doctype html><html><body>' + 'y'.repeat(140_000) + '</body></html>';
    generate.mockReset();
    generate
      .mockResolvedValueOnce(
        step('canvas_write', { text: largeHTML, query: 'Huge Canvas', commandID: '0' }),
      )
      .mockResolvedValueOnce(step('reply', { text: 'Should not be called.' }));
    await send(oversized.id);
    const overResult = await settled(oversized.id);
    expect(overResult.status).toBe('failed');
    expect(overResult.error).toContain('model context reached its limit');
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('preserves changed historical values, check failures and ordinary file evidence', () => {
    const repeated = 'Measured data. '.repeat(200);
    const old = {
      canvasID: 'canvas',
      revision: 2,
      savedState: { 'positions/a~b': repeated, selected: 'front' },
      status: 'failed',
      error: 'A3 violates its joint limit.',
      result: { reached: 3, total: 6, residual: 0.08 },
    };
    const messages = [
      { id: 'historical', role: 'tool' as const, at: 1, text: JSON.stringify(old) },
      { id: 'file', role: 'tool' as const, at: 2, text: JSON.stringify({ evidence: repeated }) },
    ];
    const before = structuredClone(messages);
    const current = { state: { 'positions/a~b': repeated, selected: 'rear' } };
    const projected = canvasModelMessages(messages, current, new Set());
    const encoded = JSON.parse(projected[0]!.text);
    expect(encoded.savedState['positions/a~b']).toEqual({
      $viewerContext: '#/canvas/state/positions~1a~0b',
    });
    expect(encoded.savedState.selected).toBe('front');
    expect(encoded.status).toBe('failed');
    expect(encoded.error).toBe(old.error);
    expect(encoded.result).toEqual(old.result);
    expect(projected[1]).toEqual(messages[1]);
    expect(messages).toEqual(before);
    expect(canvasModelMessages(messages, null, new Set())).toEqual(before);
  });

  it.each([false, true])(
    'feeds the real canvas action result back to the model (failure: %s)',
    async (fails) => {
      const frame = 'qualified-frame';
      const canvases = new Canvases(path.join(root, 'private'), {
        changed() {},
        action(owner, event) {
          if (event.kind !== 'invoke') return;
          queueMicrotask(() =>
            canvases.actions.complete(
              owner,
              event.run.canvasID,
              frame,
              event.run.id,
              fails
                ? undefined
                : { result: { sum: Number(event.run.input.value) + 4 }, patch: { total: 11 } },
              fails ? 'The input table is missing.' : undefined,
            ),
          );
        },
      });
      ports.canvases = canvases;
      const conversation = await create();
      const saved = document(await chat.request({ kind: 'canvas', id: conversation.id }, 1));
      const canvas = await canvases.write(1, saved.canvasID!, 0, 'Sum', '<p>Fixture</p>', {
        total: 0,
      });
      await canvases.registerActions(1, canvas.id, canvas.revision, frame, [
        {
          id: 'sum',
          label: 'Sum values',
          inputSchema: {
            type: 'object',
            properties: { value: { type: 'number' } },
            required: ['value'],
            additionalProperties: false,
          },
        },
      ]);
      generate
        .mockResolvedValueOnce(
          step('canvas_invoke', {
            text: JSON.stringify({
              action: 'sum',
              input: { value: 7 },
              revision: canvas.revision,
              stateRevision: canvas.stateRevision,
            }),
          }),
        )
        .mockResolvedValueOnce(step('reply', { text: 'Result received.' }));
      await send(conversation.id);
      const result = await settled(conversation.id);
      expect(result.status).toBe('idle');
      const context = generate.mock.calls.at(-1)![2];
      expect(context.canvas.lastAction.status).toBe(fails ? 'failed' : 'completed');
      expect(context.canvas.lastAction.result).toEqual(fails ? undefined : { sum: 11 });
      expect(
        result.messages.some(
          (message) =>
            message.role === 'tool' &&
            message.text.includes(fails ? 'The input table is missing.' : '"sum":11'),
        ),
      ).toBe(true);
      expect((await canvases.read(1, canvas.id)).state.total).toBe(fails ? 0 : 11);
    },
  );
  it('accepts complete canvas HTML beyond the reply limit without expanding other text limits', async () => {
    const canvases = new Canvases(path.join(root, 'private'), { changed: () => {} });
    ports.canvases = canvases;
    const html = '<main>' + '<p>Target controls</p>'.repeat(2200) + '</main>';
    expect(html.length).toBeGreaterThan(32000);
    expect(chatStepSchema.safeParse(step('reply', { text: html })).success).toBe(false);
    expect(chatStepSchema.safeParse(step('command', { text: html })).success).toBe(false);
    expect(
      chatStepSchema.safeParse(step('canvas_write', { text: 'x'.repeat(canvasLimits.html + 1) }))
        .success,
    ).toBe(false);
    const conversation = await create();
    generate
      .mockResolvedValueOnce(step('canvas_write', { text: html, commandID: '0', query: 'null' }))
      .mockResolvedValueOnce(step('reply', { text: 'Inspect the complete canvas.' }));
    await send(conversation.id);
    const saved = await settled(conversation.id);
    expect(saved.status, saved.error).toBe('idle');
    expect((await canvases.read(1, saved.canvasID!)).html).toBe(html);
    expect((await canvases.read(1, saved.canvasID!)).title).not.toBe('null');
    expect(saved.messages.at(-1)?.text).toBe('Inspect the complete canvas.');
  });

  it('attaches a robot mesh through the existing scoped conversation and images permission', async () => {
    const canvases = new Canvases(path.join(root, 'private'), { changed: () => {} });
    ports.canvases = canvases;
    const permit = vi.spyOn(ports, 'permit');
    const file = path.join(root, 'context', 'arm.urdf');
    const model =
      '<robot name="arm"><link name="base"><visual><geometry><mesh filename="part.stl"/></geometry></visual></link></robot>';
    await writeFile(file, model);
    const mesh = Buffer.alloc(134);
    mesh.writeUInt32LE(1, 80);
    await writeFile(path.join(root, 'context', 'part.stl'), mesh);
    inspect.mockResolvedValue({
      path: file,
      version: { identity: temporalIdentity('fixture'), modified: 1, size: model.length },
      availability: 'available',
      facts: {},
      evidence: [{ source: 'text', text: model }],
      coverage: { content: 'complete' },
    });
    const conversation = await create();
    generate
      .mockResolvedValueOnce(step('canvas_source', { path: file }))
      .mockResolvedValueOnce(
        step('canvas_asset', { files: [path.join(root, 'context', 'part.stl')] }),
      )
      .mockResolvedValueOnce(
        step('canvas_write', { text: '<main>Robot fixture</main>', commandID: '2' }),
      )
      .mockResolvedValueOnce(step('reply', { text: 'Inspect the joints.' }));
    await send(conversation.id);
    const saved = await settled(conversation.id);
    expect(saved.status).toBe('idle');
    expect((await canvases.read(1, saved.canvasID!)).assets).toHaveLength(1);
    expect(permit.mock.calls.some((call) => call[3] === 'images')).toBe(true);
  });

  it('does not infer permission for mesh siblings when only the URDF was attached', async () => {
    const canvases = new Canvases(path.join(root, 'private'), { changed: () => {} });
    ports.canvases = canvases;
    const file = path.join(root, 'context', 'arm.urdf');
    const model =
      '<robot name="arm"><link name="base"><visual><geometry><mesh filename="part.stl"/></geometry></visual></link></robot>';
    await writeFile(file, model);
    await writeFile(path.join(root, 'context', 'part.stl'), Buffer.alloc(134));
    inspect.mockResolvedValue({
      path: file,
      version: { identity: temporalIdentity('fixture'), modified: 1, size: model.length },
      availability: 'available',
      facts: {},
      evidence: [{ source: 'text', text: model }],
      coverage: { content: 'complete' },
    });
    const conversation = document(await chat.request({ kind: 'create', paths: [file] }, 1, origin));
    generate
      .mockResolvedValueOnce(step('canvas_source', { path: file }))
      .mockResolvedValueOnce(
        step('canvas_asset', { files: [path.join(root, 'context', 'part.stl')] }),
      );
    await send(conversation.id);
    const saved = await settled(conversation.id);
    expect(saved.status).toBe('failed');
    expect(saved.error).toContain('outside the attached');
    expect((await canvases.read(1, saved.canvasID!)).assets).toHaveLength(0);
  });

  it('binds inspected sources once and exposes snapshots and preview observations to the next round', async () => {
    const canvases = new Canvases(path.join(root, 'private'), { changed: () => {} });
    ports.canvases = canvases;
    const file = path.join(root, 'context', 'notes.txt');
    inspect.mockResolvedValue({
      path: file,
      version: { identity: temporalIdentity('a'), modified: 1, size: 16 },
      availability: 'available',
      facts: {},
      evidence: [{ source: 'text', text: 'Original content' }],
      coverage: { content: 'complete' },
    });
    const conversation = await create();
    generate
      .mockResolvedValueOnce(step('canvas_source', { path: file }))
      .mockResolvedValueOnce(step('canvas_source', { path: file }))
      .mockResolvedValueOnce(step('canvas_write', { text: '<main>Tool</main>', commandID: '1' }))
      .mockResolvedValueOnce(step('reply', { text: 'Use the tool.' }));
    await send(conversation.id);
    const saved = await settled(conversation.id);
    expect(saved.status).toBe('idle');
    expect(inspect).toHaveBeenCalledTimes(1);
    expect((await canvases.read(1, saved.canvasID!)).sources[0]!.path).toBe(file);
    const context = generate.mock.calls.at(-1)![2];
    expect(context.canvas.sources[0].path).toBeUndefined();
    expect(context.canvas.sources[0].data.evidence[0].text).toBe('Original content');
    expect(context.canvas.preview.status).toBe('not-observed');
  });

  it('gives one runtime repair and refuses a second repair in the same request', async () => {
    const canvases = new Canvases(path.join(root, 'private'), { changed: () => {} });
    ports.canvases = canvases;
    vi.spyOn(canvases, 'waitForPreview').mockResolvedValue({
      status: 'error',
      message: 'Missing button',
    });
    const conversation = await create();
    for (let revision = 0; revision < 3; revision++)
      generate.mockResolvedValueOnce(
        step('canvas_write', {
          text: '<main>Broken tool</main>',
          commandID: String(revision),
        }),
      );
    await send(conversation.id);
    const saved = await settled(conversation.id);
    expect(saved.status).toBe('failed');
    expect(saved.error).toContain('after one repair');
    expect((await canvases.read(1, saved.canvasID!)).revision).toBe(2);
    expect(
      saved.messages.some(
        (message) => message.role === 'tool' && message.text.includes('Missing button'),
      ),
    ).toBe(true);
  });

  it('refuses canvas source paths outside the conversation before inspecting them', async () => {
    ports.canvases = new Canvases(path.join(root, 'private'), { changed: () => {} });
    const conversation = await create();
    generate.mockResolvedValueOnce(step('canvas_source', { path: path.join(root, 'private') }));
    await send(conversation.id);
    expect((await settled(conversation.id)).status).toBe('failed');
    expect(inspect).not.toHaveBeenCalled();
  });

  it('freezes context at the selected message and forks its canvas without sending a request', async () => {
    const canvases = new Canvases(path.join(root, 'private'), { changed: () => {} });
    ports.canvases = canvases;
    const conversation = await create();
    const withCanvas = document(await chat.request({ kind: 'canvas', id: conversation.id }, 1));
    await canvases.write(1, withCanvas.canvasID!, 0, 'Budget', '<input>', { amount: 25 });
    generate.mockResolvedValueOnce(step('reply', { text: 'Compare the two budgets.' }));
    await send(conversation.id);
    const first = await settled(conversation.id);
    const selected = first.messages.at(-1)!;
    generate.mockResolvedValueOnce(step('reply', { text: 'A later answer.' }));
    await send(conversation.id);
    const latest = await settled(conversation.id);
    const branch = document(
      await chat.request(
        {
          kind: 'branch',
          id: latest.id,
          revision: latest.revision,
          messageID: selected.id,
          start: 12,
          end: 23,
        },
        1,
      ),
    );
    expect(branch.branch?.quote).toBe('two budgets');
    expect(branch.branch?.context).toEqual(first.messages);
    expect(branch.messages).toEqual([]);
    expect(branch.draft).toBe('');
    expect(branch.canvasID).not.toBe(latest.canvasID);
    expect((await canvases.read(1, branch.canvasID!)).state.amount).toBe(25);
    expect(generate).toHaveBeenCalledTimes(2);
    generate.mockResolvedValueOnce(step('reply', { text: 'An independent answer.' }));
    await send(branch.id);
    await settled(branch.id);
    const input = generate.mock.calls.at(-1)![2];
    expect(JSON.stringify(input)).not.toContain('A later answer.');
    expect(JSON.stringify(input)).toContain('Compare the two budgets.');
    expect(
      document(await chat.request({ kind: 'open', id: latest.id }, 1, origin)).messages,
    ).toEqual(latest.messages);
  });

  it('publishes complete canvas revisions through the model tool and preserves user state', async () => {
    const canvases = new Canvases(path.join(root, 'private'), { changed: () => {} });
    ports.canvases = canvases;
    const conversation = await create();
    generate
      .mockResolvedValueOnce(
        step('canvas_write', {
          query: 'Budget',
          text: '<input aria-label="Amount">',
          commandID: '0',
          patches: [{ path: 'amount', value: 25 }],
        }),
      )
      .mockResolvedValueOnce(step('reply', { text: 'The canvas is ready.' }));
    await send(conversation.id);
    const first = await settled(conversation.id);
    expect(first.status).toBe('idle');
    const canvas = await canvases.read(1, first.canvasID!);
    await canvases.state(1, canvas.id, canvas.stateRevision, canvas.revision, { amount: 89 });
    generate
      .mockResolvedValueOnce(
        step('canvas_write', {
          query: 'Chart',
          text: '<main>Chart</main>',
          commandID: '1',
          patches: [{ path: 'amount', value: 0 }],
        }),
      )
      .mockResolvedValueOnce(step('reply', { text: 'Updated.' }));
    await send(conversation.id);
    await settled(conversation.id);
    expect((await canvases.read(1, canvas.id)).state.amount).toBe(89);
  });

  it('rejects stale and out-of-range quote requests without creating a branch', async () => {
    const conversation = await create();
    generate.mockResolvedValueOnce(step('reply', { text: 'A short reply.' }));
    await send(conversation.id);
    const latest = await settled(conversation.id);
    const request = {
      kind: 'branch' as const,
      id: latest.id,
      revision: latest.revision,
      messageID: latest.messages.at(-1)!.id,
      start: 0,
      end: 5,
    };
    await expect(chat.request({ ...request, revision: 0 }, 1)).rejects.toThrow('changed');
    await expect(chat.request({ ...request, end: 1000 }, 1)).rejects.toThrow('passage');
    expect(await chat.request({ kind: 'list' }, 1)).toHaveLength(1);
  });
});

describe('read-only Chat', () => {
  it.each(['patches', 'renames', 'text'] as const)(
    'rejects generated %s beyond local limits before inspecting or proposing anything',
    async (field) => {
      const file = path.join(root, 'context', 'notes.txt');
      const oversized =
        field === 'patches'
          ? step('settings', {
              patches: Array.from({ length: 21 }, () => ({ path: 'ui.space.grid', value: false })),
            })
          : field === 'renames'
            ? step('rename', {
                renames: Array.from({ length: 101 }, () => ({ path: file, name: 'Changed.txt' })),
              })
            : step('reply', { text: 'x'.repeat(32001) });
      generate.mockResolvedValue(oversized);
      const conversation = await create();
      await send(conversation.id);
      const result = await settled(conversation.id);

      expect(result.status).toBe('failed');
      expect(generate).toHaveBeenCalledOnce();
      expect(result.messages.filter((message) => message.role !== 'user')).toEqual([]);
      expect(inspect).not.toHaveBeenCalled();
      expect(command).not.toHaveBeenCalled();
      expect(configuration).not.toHaveBeenCalled();
      expect(rename).not.toHaveBeenCalled();
      expect(await readFile(file, 'utf8')).toBe('Original content');
    },
  );

  it('records the generating model on replies and proposal messages', async () => {
    const file = path.join(root, 'context', 'notes.txt');
    rename.mockResolvedValue({ id: '10a21b40-72b2-46d4-85ad-d76cfba84d7a' });
    generate
      .mockResolvedValueOnce(step('rename', { renames: [{ path: file, name: 'Proposed.txt' }] }))
      .mockResolvedValue(step('reply', { text: 'Review the proposed name.' }));
    const conversation = await create();
    await send(conversation.id);
    const result = await settled(conversation.id);
    const answers = result.messages.filter((message) => message.role === 'assistant');
    expect(answers).toHaveLength(2);
    for (const message of answers)
      expect(message.provider).toEqual({
        id: provider.id,
        name: provider.name,
        model: provider.model,
      });
    expect(result.version).toBe(4);
  });

  it('links the files a reply names inside its context, and no others', async () => {
    const inside = path.join(root, 'context', 'notes.txt');
    const outside = path.join(root, 'private', 'secret.txt');
    await writeFile(outside, 'Private');
    generate.mockResolvedValue(
      step('reply', {
        text: 'notes.txt holds the draft.',
        files: [inside, outside, inside, path.join(root, 'context', 'missing.txt')],
      }),
    );
    const conversation = await create();
    await send(conversation.id);
    const result = await settled(conversation.id);
    const reply = result.messages.find((message) => message.role === 'assistant')!;
    expect(reply.links).toEqual([{ kind: 'file', path: await realpath(inside) }]);
  });

  it.each([1, 2, 3])(
    'preserves exact v%s bytes before migrating and leaves old attribution unknown',
    async (version) => {
      const conversation = await create();
      await chat.close();
      const folder = path.join(root, 'private', 'chat-documents');
      const file = path.join(folder, conversation.id + '.json');
      const legacy = {
        ...conversation,
        version,
        messages: [
          { id: crypto.randomUUID(), role: 'assistant', text: 'Historical answer', at: 1 },
        ],
      };
      const original = Buffer.from(
        JSON.stringify(legacy, null, 2).replaceAll('\n', '\r\n') + '\r\n',
      );
      await writeFile(file, original);
      chat = new Chats(path.join(root, 'private'), ports);
      const migrated = document(
        await chat.request({ kind: 'open', id: conversation.id }, 1, origin),
      );
      expect(migrated.version).toBe(4);
      expect(migrated.messages[0]?.provider).toBeUndefined();
      const backups = (await readdir(folder)).filter((name) => name.includes('.before-chat-v4-'));
      expect(backups).toHaveLength(1);
      const backup = path.join(folder, backups[0]!);
      expect(await readFile(backup)).toEqual(original);
      expect((await stat(backup)).mode & 0o777).toBe(0o600);
      expect(JSON.parse(await readFile(file, 'utf8')).version).toBe(4);
      await chat.request({ kind: 'open', id: conversation.id }, 1, origin);
      expect((await readdir(folder)).filter((name) => name.includes('.before-chat-v4-'))).toEqual(
        backups,
      );
    },
  );

  it('keeps draft authority after stopping a window and flushes before closing', async () => {
    const conversation = await create();
    generate.mockImplementation(
      async (_provider, _instructions, _input, _schema, signal: AbortSignal) => {
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      },
    );
    await send(conversation.id);
    await vi.waitFor(() => expect(generate).toHaveBeenCalled());
    await chat.stopOwner(1);
    const stopped = document(await chat.request({ kind: 'open', id: conversation.id }, 1, origin));
    expect(stopped.status).toBe('stopped');
    await chat.request(
      { kind: 'draft', id: conversation.id, text: 'Still authorized', revision: 1 },
      1,
    );
    await chat.flush();
    const saved = JSON.parse(
      await readFile(
        path.join(root, 'private', 'chat-documents', conversation.id + '.json'),
        'utf8',
      ),
    );
    expect(saved.draft).toBe('Still authorized');
  });

  it('propagates failed persistence through flush and permits a later successful retry', async () => {
    const conversation = await create();
    const save = vi
      .spyOn(ChatDocumentStore.prototype, 'save')
      .mockRejectedValueOnce(new Error('Disk full'));
    try {
      await expect(
        chat.request({ kind: 'draft', id: conversation.id, text: 'Recover me', revision: 1 }, 1),
      ).rejects.toThrow('Disk full');
      await expect(chat.flush()).rejects.toThrow('Disk full');
    } finally {
      save.mockRestore();
    }
    await chat.request({ kind: 'draft', id: conversation.id, text: 'Recovered', revision: 1 }, 1);
    await chat.flush();
    expect(
      document(await chat.request({ kind: 'open', id: conversation.id }, 1, origin)).draft,
    ).toBe('Recovered');
  });

  it('does not poison flush after a chat schema validation failure', async () => {
    const files: string[] = [];
    for (let index = 0; index < 101; index++) {
      const file = path.join(root, 'context', `item-${index}.txt`);
      await writeFile(file, String(index));
      files.push(file);
    }
    const conversation = document(
      await chat.request({ kind: 'create', paths: files.slice(0, 100) }, 1, origin),
    );
    await expect(
      chat.request({ kind: 'attach', id: conversation.id, paths: [files[100]!] }, 1),
    ).rejects.toThrow();
    chat.retain(1, new Set());
    await expect(chat.flush()).resolves.toBeUndefined();
  });

  it('transitions out of running and stays openable when respond catch hits 4 MiB or a disk error', async () => {
    // 1. Conversation near the 4 MiB budget: adding a long error message exceeds 4 MiB.
    const nearLimit = await create();
    await chat.close();
    const fillMessage = (index: number, text: string) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      role: 'assistant' as const,
      text,
      at: index + 1,
    });
    const fullChunk = 'a'.repeat(131_000);
    const baseMessages = Array.from({ length: 31 }, (_, index) => fillMessage(index, fullChunk));
    const draftDoc: ChatDocument = { ...nearLimit, messages: [...baseMessages] };
    const baseSize = Buffer.byteLength(JSON.stringify(draftDoc));
    const targetBudget = 4 * 1024 * 1024 - 140;
    const fillerLength =
      targetBudget - baseSize - Buffer.byteLength(JSON.stringify(fillMessage(31, ''))) - 1;
    const stored: ChatDocument = {
      ...draftDoc,
      messages: [...baseMessages, fillMessage(31, 'b'.repeat(fillerLength))],
    };
    const file = path.join(root, 'private', 'chat-documents', nearLimit.id + '.json');
    await new ChatDocumentStore(file).save(stored);
    chat = new Chats(path.join(root, 'private'), ports);
    await chat.request({ kind: 'open', id: nearLimit.id }, 1, origin);

    generate.mockRejectedValueOnce(new Error('Provider failure: ' + 'z'.repeat(600)));
    await chat.request({ kind: 'send', id: nearLimit.id, text: 'Hi', providerID: provider.id }, 1);
    const failed = await settled(nearLimit.id);
    expect(failed.status).toBe('failed');

    // Reopening a near-4-MiB document that was left running also recovers without hitting 4 MiB.
    await chat.close();
    await new ChatDocumentStore(file).save({ ...failed, status: 'running', error: undefined });
    chat = new Chats(path.join(root, 'private'), ports);
    const reopened = document(await chat.request({ kind: 'open', id: nearLimit.id }, 1, origin));
    expect(reopened.status).toBe('stopped');

    // 2. Transient disk write failure inside respond catch still unsticks status from running.
    const updates: ChatDocument[] = [];
    ports.changed = (_owner, doc) => {
      updates.push(doc);
    };
    const conversation = await create();
    const realSave = ChatDocumentStore.prototype.save;
    let calls = 0;
    const saveSpy = vi.spyOn(ChatDocumentStore.prototype, 'save').mockImplementation(function (
      this: ChatDocumentStore,
      doc: ChatDocument,
    ) {
      calls += 1;
      if (calls === 2) return Promise.reject(new Error('Disk full'));
      return realSave.call(this, doc);
    });
    try {
      generate.mockRejectedValueOnce(new Error('Upstream timeout'));
      await send(conversation.id);
      await vi.waitFor(() => {
        expect(updates.at(-1)?.status).toBe('failed');
      });
      const current = document(
        await chat.request({ kind: 'open', id: conversation.id }, 1, origin),
      );
      expect(current.status).toBe('failed');
    } finally {
      saveSpy.mockRestore();
    }
    // Recover durable state so afterEach chat.close() succeeds cleanly.
    await chat.request({ kind: 'draft', id: conversation.id, text: 'Ok', revision: 1 }, 1);
  });

  it('recovers orphaned running chats on stop, drops oversized fallback error, and retries settled saves on flush', async () => {
    // 1. stop recovers an orphaned running conversation even without an active in-process run.
    const orphaned = await create();
    const orphanedFile = path.join(root, 'private', 'chat-documents', orphaned.id + '.json');
    await new ChatDocumentStore(orphanedFile).save({ ...orphaned, status: 'running' });
    (chat as unknown as { documents: Map<string, ChatDocument> }).documents.delete(orphaned.id);
    const stopUpdates: ChatDocument[] = [];
    ports.changed = (_owner, doc) => {
      stopUpdates.push(doc);
    };
    const stopped = document(await chat.request({ kind: 'stop', id: orphaned.id }, 1));
    expect(stopped.status).toBe('stopped');
    expect(stopUpdates.at(-1)?.status).toBe('stopped');
    expect(JSON.parse(await readFile(orphanedFile, 'utf8')).status).toBe('stopped');

    // 2. Near-4-MiB ZodError followed by a disk error omits oversized error in memory and retries on flush.
    const nearLimit = await create();
    await chat.close();
    const fillMessage = (index: number, text: string) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      role: 'assistant' as const,
      text,
      at: index + 1,
    });
    const fullChunk = 'a'.repeat(131_000);
    const baseMessages = Array.from({ length: 31 }, (_, index) => fillMessage(index, fullChunk));
    const draftDoc: ChatDocument = { ...nearLimit, messages: [...baseMessages] };
    const baseSize = Buffer.byteLength(JSON.stringify(draftDoc));
    const targetBudget = 4 * 1024 * 1024 - 140;
    const fillerLength =
      targetBudget - baseSize - Buffer.byteLength(JSON.stringify(fillMessage(31, ''))) - 1;
    const nearFile = path.join(root, 'private', 'chat-documents', nearLimit.id + '.json');
    await new ChatDocumentStore(nearFile).save({
      ...draftDoc,
      messages: [...baseMessages, fillMessage(31, 'b'.repeat(fillerLength))],
    });
    const nearUpdates: ChatDocument[] = [];
    ports.changed = (_owner, doc) => {
      nearUpdates.push(doc);
    };
    chat = new Chats(path.join(root, 'private'), ports);
    await chat.request({ kind: 'open', id: nearLimit.id }, 1, origin);

    const realSave = ChatDocumentStore.prototype.save;
    let saveCalls = 0;
    const nearSpy = vi.spyOn(ChatDocumentStore.prototype, 'save').mockImplementation(function (
      this: ChatDocumentStore,
      doc: ChatDocument,
    ) {
      saveCalls += 1;
      if (saveCalls >= 2) return Promise.reject(new Error('Disk full'));
      return realSave.call(this, doc);
    });
    try {
      await chat.request(
        { kind: 'send', id: nearLimit.id, text: 'Hi', providerID: provider.id },
        1,
      );
      await vi.waitFor(() => {
        expect(nearUpdates.at(-1)?.status).toBe('failed');
      });
      const fallback = nearUpdates.at(-1)!;
      expect(fallback.error).toBeUndefined();
      expect(chatDocumentSchema.safeParse(fallback).success).toBe(true);
      await expect(chat.flush()).rejects.toThrow('Disk full');
    } finally {
      nearSpy.mockRestore();
    }
    await expect(chat.flush()).resolves.toBeUndefined();
    const persistedNear = JSON.parse(await readFile(nearFile, 'utf8')) as ChatDocument;
    expect(persistedNear.status).toBe('failed');
    expect(persistedNear.error).toBeUndefined();

    // 3. Transient disk error during settleStatus still fails flush until disk recovers, then persists on Retry.
    const updates: ChatDocument[] = [];
    ports.changed = (_owner, doc) => {
      updates.push(doc);
    };
    const transient = await create();
    const transientFile = path.join(root, 'private', 'chat-documents', transient.id + '.json');
    let failWrites = false;
    let sendWritten = false;
    const transientSpy = vi.spyOn(ChatDocumentStore.prototype, 'save').mockImplementation(function (
      this: ChatDocumentStore,
      doc: ChatDocument,
    ) {
      if (failWrites) return Promise.reject(new Error('Disk full'));
      if (!sendWritten && doc.id === transient.id && doc.status === 'running') {
        sendWritten = true;
        failWrites = true;
      }
      return realSave.call(this, doc);
    });
    try {
      generate.mockRejectedValueOnce(new Error('Upstream timeout'));
      await send(transient.id);
      await vi.waitFor(() => {
        expect(updates.at(-1)?.status).toBe('failed');
      });
      await expect(chat.flush()).rejects.toThrow('Disk full');
      failWrites = false;
      await expect(chat.flush()).resolves.toBeUndefined();
    } finally {
      transientSpy.mockRestore();
    }
    const persistedTransient = JSON.parse(await readFile(transientFile, 'utf8')) as ChatDocument;
    expect(persistedTransient.status).toBe('failed');
    expect(persistedTransient.error).toContain('Upstream timeout');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'preserves a legacy document when its backup cannot be written',
    async () => {
      const conversation = await create();
      await chat.close();
      const folder = path.join(root, 'private', 'chat-documents');
      const file = path.join(folder, conversation.id + '.json');
      const original = Buffer.from(JSON.stringify({ ...conversation, version: 1 }, null, 2));
      await writeFile(file, original);
      await chmod(folder, 0o500);
      try {
        const store = new ChatDocumentStore(file);
        await expect(store.load()).rejects.toThrow();
        expect(await readFile(file)).toEqual(original);
      } finally {
        await chmod(folder, 0o700);
      }
      chat = new Chats(path.join(root, 'private'), ports);
      expect(
        document(await chat.request({ kind: 'open', id: conversation.id }, 1, origin)).version,
      ).toBe(4);
    },
  );

  it('bounds an inspection loop and reports a damaged conversation without hiding intact ones', async () => {
    const conversation = await create();
    generate.mockResolvedValue(step('metadata', { path: path.join(root, 'context', 'notes.txt') }));
    await send(conversation.id);
    const result = await settled(conversation.id);
    expect(result.status).toBe('failed');
    expect(result.error).toContain('eight-step limit');
    expect(generate).toHaveBeenCalledTimes(8);
    const broken = '590d87b9-8b81-4d53-9d67-546e3a638c2f';
    await writeFile(path.join(root, 'private', 'chat-documents', broken + '.json'), '{broken');
    const summaries = await chat.request({ kind: 'list' }, 1);
    expect(Array.isArray(summaries)).toBe(true);
    if (!Array.isArray(summaries)) throw new Error('Expected conversation summaries.');
    expect(summaries.find((item) => item.id === conversation.id)?.problem).toBeUndefined();
    expect(summaries.find((item) => item.id === broken)?.problem).toBeTruthy();
  });
  it('rejects escaping symlinks before inspecting their contents', async () => {
    const outside = path.join(root, 'outside.txt');
    await writeFile(outside, 'Never sent');
    const link = path.join(root, 'context', 'escape.txt');
    await symlink(outside, link);
    generate.mockResolvedValue(step('read', { path: link }));
    const conversation = await create();
    await send(conversation.id);
    const result = await settled(conversation.id);
    expect(result.status).toBe('failed');
    expect(result.error).toContain('outside');
    expect(inspect).not.toHaveBeenCalled();
    expect(result.messages.some((message) => message.text.includes('Never sent'))).toBe(false);
  });

  it('requires excerpt permission before reading and keeps the stopped transcript after reopening', async () => {
    const conversation = await create();
    ports.permit = async () => {
      throw new Error('Excerpts need approval');
    };
    generate.mockResolvedValue(step('read', { path: path.join(root, 'context', 'notes.txt') }));
    await send(conversation.id);
    const result = await settled(conversation.id);
    expect(result).toMatchObject({
      status: 'failed',
      level: 'excerpts',
      error: 'Excerpts need approval',
    });
    expect(inspect).not.toHaveBeenCalled();
    await chat.close();
    chat = new Chats(path.join(root, 'private'), ports);
    const recovered = document(
      await chat.request({ kind: 'open', id: conversation.id }, 2, origin),
    );
    expect(recovered.messages).toEqual(result.messages);
    expect(recovered.status).toBe('failed');
  });

  it('creates a rename review without writing files or applying the review', async () => {
    const file = path.join(root, 'context', 'notes.txt');
    rename.mockResolvedValue({ id: '10a21b40-72b2-46d4-85ad-d76cfba84d7a' });
    generate
      .mockResolvedValueOnce(
        step('rename', { renames: [{ path: file, name: 'Clearer.txt' }], text: 'Suggested name' }),
      )
      .mockResolvedValue(step('reply', { text: 'The rename is ready for your review.' }));
    const conversation = await create();
    await send(conversation.id);
    const result = await settled(conversation.id);
    expect(result.status).toBe('idle');
    expect(rename).toHaveBeenCalledOnce();
    expect(rename.mock.calls[0]![1][0]).toMatchObject({
      kind: 'rename',
      sources: [await realpath(file)],
      name: 'Clearer.txt',
    });
    expect(await readFile(file, 'utf8')).toBe('Original content');
    expect(result.messages.some((message) => message.proposal?.kind === 'operation')).toBe(true);
    expect(command).not.toHaveBeenCalled();
    expect(configuration).not.toHaveBeenCalled();
  });

  it('preserves a draft written while the provider is answering', async () => {
    let finish!: (value: ChatStep) => void;
    generate.mockImplementation(
      () =>
        new Promise<ChatStep>((resolve) => {
          finish = resolve;
        }),
    );
    const conversation = await create();
    await send(conversation.id);
    await vi.waitFor(() => expect(finish).toBeDefined());
    await chat.request(
      { kind: 'draft', id: conversation.id, text: 'The next question', revision: 1 },
      1,
    );
    finish(step('reply', { text: 'Answer' }));
    const result = await settled(conversation.id);
    expect(result.draft).toBe('The next question');
    expect(result.messages.at(-1)?.text).toBe('Answer');
    await expect(
      chat.request(
        { kind: 'send', id: conversation.id, text: 'Other window', providerID: provider.id },
        2,
      ),
    ).rejects.toThrow('another window');
  });

  it('rejects command proposals targeting a directory outside attached conversation scopes', async () => {
    const notesFile = path.join(root, 'context', 'notes.txt');
    const sensitiveDir = path.join(root, 'sensitive');
    const sensitiveFile = path.join(sensitiveDir, 'secret.txt');
    await mkdir(sensitiveDir);
    await writeFile(sensitiveFile, 'Sensitive');

    // Single-file scope does not grant folder commands on its parent directory.
    const fileOnly = document(
      await chat.request({ kind: 'create', paths: [notesFile] }, 1, origin),
    );
    command.mockResolvedValue({ id: '10a21b40-72b2-46d4-85ad-d76cfba84d7a' });
    generate
      .mockResolvedValueOnce(step('command', { commandID: 'hidden', text: 'Toggle hidden' }))
      .mockResolvedValueOnce(step('reply', { text: 'Proposed.' }));
    await send(fileOnly.id);
    const fileOnlyResult = await settled(fileOnly.id);
    expect(fileOnlyResult.status).toBe('failed');
    expect(fileOnlyResult.error).toContain('outside the attached conversation context');
    expect(command).not.toHaveBeenCalled();

    const fileOnlyProposal: AgentProposal = {
      id: '10a21b40-72b2-46d4-85ad-d76cfba84d7a',
      clientID: 'chat:' + fileOnly.id,
      kind: 'command',
      title: 'Toggle hidden',
      commandID: 'hidden',
      target: structuredClone(origin.target),
      detail: 'Run Toggle hidden for the captured selection.',
      status: 'review',
    };
    await expect(chat.authorizeProposal(fileOnlyProposal)).rejects.toThrow(
      'outside the attached conversation context',
    );

    // Reopening a folder-scoped conversation from an unrelated directory refuses commands there.
    const folderScoped = await create();
    await chat.close();
    chat = new Chats(path.join(root, 'private'), ports);
    const sensitiveOrigin = {
      ...origin,
      target: {
        ...origin.target,
        paneID: 'p-other',
        directory: sensitiveDir,
        selection: [],
      },
    };
    await chat.request({ kind: 'open', id: folderScoped.id }, 1, sensitiveOrigin);
    generate.mockReset();
    generate
      .mockResolvedValueOnce(step('command', { commandID: 'hidden', text: 'Toggle hidden' }))
      .mockResolvedValueOnce(step('reply', { text: 'Proposed.' }));
    await send(folderScoped.id);
    const reopenedResult = await settled(folderScoped.id);
    expect(reopenedResult.status).toBe('failed');
    expect(reopenedResult.error).toContain('outside the attached conversation context');
    expect(command).not.toHaveBeenCalled();

    const reopenedProposal: AgentProposal = {
      id: '20a21b40-72b2-46d4-85ad-d76cfba84d7a',
      clientID: 'chat:' + folderScoped.id,
      kind: 'command',
      title: 'Toggle hidden',
      commandID: 'hidden',
      target: structuredClone(sensitiveOrigin.target),
      detail: 'Run Toggle hidden for the captured selection.',
      status: 'review',
    };
    await expect(chat.authorizeProposal(reopenedProposal)).rejects.toThrow(
      'outside the attached conversation context',
    );

    // An attached directory still allows commands, while an unattached selection item is refused.
    await chat.close();
    chat = new Chats(path.join(root, 'private'), ports);
    const unattachedSelectionOrigin = {
      ...origin,
      target: {
        ...origin.target,
        selection: [await entry(sensitiveFile)],
      },
    };
    await chat.request({ kind: 'open', id: folderScoped.id }, 1, unattachedSelectionOrigin);
    generate.mockReset();
    generate
      .mockResolvedValueOnce(step('command', { commandID: 'hidden', text: 'Toggle hidden' }))
      .mockResolvedValueOnce(step('reply', { text: 'Proposed.' }));
    await send(folderScoped.id);
    const badSelectionResult = await settled(folderScoped.id);
    expect(badSelectionResult.status).toBe('failed');
    expect(badSelectionResult.error).toContain('outside the attached conversation context');
    expect(command).not.toHaveBeenCalled();

    await chat.close();
    chat = new Chats(path.join(root, 'private'), ports);
    await chat.request({ kind: 'open', id: folderScoped.id }, 1, origin);
    generate.mockReset();
    generate
      .mockResolvedValueOnce(step('command', { commandID: 'hidden', text: 'Toggle hidden' }))
      .mockResolvedValueOnce(step('reply', { text: 'Proposed.' }));
    await send(folderScoped.id);
    const allowedResult = await settled(folderScoped.id);
    expect(allowedResult.status).toBe('idle');
    expect(command).toHaveBeenCalledOnce();
    await expect(
      chat.authorizeProposal({
        id: '30a21b40-72b2-46d4-85ad-d76cfba84d7a',
        clientID: 'chat:' + folderScoped.id,
        kind: 'command',
        title: 'Toggle hidden',
        commandID: 'hidden',
        target: structuredClone(origin.target),
        detail: 'Run Toggle hidden for the captured selection.',
        status: 'review',
      }),
    ).resolves.toBeUndefined();
  });
});

it('stops the linked model turn when its canvas is disabled and leaves it stopped on enable', async () => {
  const canvases = new Canvases(path.join(root, 'private'), {
    changed() {},
    disabled: (id) => chat.cancelTurn(id),
  });
  ports.canvases = canvases;
  const conversation = await create();
  const linked = document(await chat.request({ kind: 'canvas', id: conversation.id }, 1));
  const canvas = await canvases.read(1, linked.canvasID!);
  generate.mockImplementation(
    async (_provider, _instructions, _input, _schema, signal: AbortSignal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
  );
  await send(conversation.id);
  await vi.waitFor(() => expect(generate).toHaveBeenCalledOnce());
  const disabled = await canvases.configure(1, canvas.id, canvas.revision, canvas.title, false);
  await canvases.configure(1, canvas.id, disabled.revision, canvas.title, true);
  expect((await settled(conversation.id)).status).toBe('stopped');
  expect(generate).toHaveBeenCalledOnce();
});
