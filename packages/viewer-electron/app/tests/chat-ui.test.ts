// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import type { ChatDocument, ChatRequest } from '../src/domain/models/chat';
import type { ModelDataPermission } from '../src/domain/models/permissions';
import type { ModelProvider } from '../src/domain/services';
import ChatPlane from '../src/renderer/chat/ChatPlane';
import { Composer } from '../src/renderer/chat/Composer';
import { Transcript } from '../src/renderer/chat/Transcript';
import { chatSelection } from '../src/renderer/chat/selection';
import { initialize } from '../src/renderer/state/store';
import { getState, replaceState } from '../src/renderer/state/core';
import { WorkspaceContext, type WorkspaceController } from '../src/renderer/workspace/context';
import { trackCanvasWrite } from '../src/renderer/canvases/writes';
import { deferred } from './support/deferred';
import { choiceLabel } from './support/choice-button';

const providers: ModelProvider[] = ['Alpha', 'Beta'].map((name) => ({
  id: name.toLowerCase(),
  name,
  kind: 'openai',
  endpoint: `https://${name.toLowerCase()}.invalid/v1`,
  model: `${name.toLowerCase()}-model`,
  allowContent: true,
}));
const conversation = (): ChatDocument => ({
  version: 4,
  id: crypto.randomUUID(),
  title: 'Example',
  path: '/fixtures',
  providerID: 'alpha',
  scopes: [],
  messages: [
    {
      id: '0169eea7-de1e-4bb3-85db-9295def180fc',
      role: 'assistant',
      text: 'Answer produced by Alpha',
      at: 1,
      provider: { id: 'alpha', name: 'Alpha', model: 'alpha-model' },
    },
  ],
  draft: '',
  draftRevision: 0,
  revision: 1,
  updated: 1,
  status: 'idle',
  level: 'names',
});
let document: ChatDocument;
const chat = vi.fn(async (_request: ChatRequest) => document);
const providerPermissionGet = vi.fn<() => Promise<ModelDataPermission | null>>();
beforeEach(() => {
  document = conversation();
  chat.mockReset();
  chat.mockImplementation(async (request) => {
    if (request.kind === 'draft') {
      document = { ...document, draft: request.text, draftRevision: request.revision };
    }
    return document;
  });
  providerPermissionGet.mockReset();
  providerPermissionGet.mockResolvedValue(null);
  Object.assign(window, {
    viewer: {
      save: vi.fn(async () => {}),
      chat,
      onEvent: () => () => {},
      providerPermissionGet,
    },
  });
  initialize({ home: '/fixtures', platform: 'darwin', state: null, locations: [], openPaths: [] });
  const state = getState();
  replaceState({
    ...state,
    settings: { ...state.settings, settings: { ...state.settings.settings, providers } },
  });
});
afterEach(cleanup);

it('quotes exact text within one message and leaves unrelated selection alone after navigation', () => {
  const scroll = vi.fn();
  const before = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scroll;
  const message = document.messages[0]!;
  const focusMessage = { id: message.id, start: 7, end: 15 };
  const onQuote = vi.fn();
  const props = {
    messages: document.messages,
    running: false,
    onReview: vi.fn(),
    onQuote,
    focusMessage,
  };
  const view = render(createElement(Transcript, props));
  const root = view.container.querySelector<HTMLElement>('.chat-transcript')!;
  expect(window.getSelection()!.toString()).toBe('produced');
  expect(chatSelection(root, window.getSelection())).toEqual({
    messageID: message.id,
    start: 7,
    end: 15,
  });
  fireEvent.mouseUp(root);
  fireEvent.click(screen.getByRole('button', { name: 'Ask About Selection' }));
  expect(onQuote).toHaveBeenCalledWith({ messageID: message.id, start: 7, end: 15 });
  window.getSelection()!.removeAllRanges();
  view.rerender(createElement(Transcript, { ...props, messages: [...document.messages] }));
  expect(window.getSelection()!.isCollapsed).toBe(true);
  expect(scroll).toHaveBeenCalledTimes(1);
  Element.prototype.scrollIntoView = before;
});

function mount(workspace = {} as WorkspaceController) {
  return render(
    createElement(
      WorkspaceContext.Provider,
      { value: workspace },
      createElement(ChatPlane, {
        pane: { id: 'chat', type: 'chat', path: '/fixtures', conversationID: document.id },
      }),
    ),
  );
}

describe('attached context', () => {
  it('labels context relative to the conversation and opens files and folders as linked planes', async () => {
    document.path = '/fixtures/project';
    document.scopes = [
      { path: '/fixtures/project/SO-101', directory: true },
      { path: '/fixtures/project/Inputs/mounting-brief.json', directory: false },
      { path: '/fixtures/shared/notes.txt', directory: false },
    ];
    const openPath = vi.fn(async () => {});
    mount({ openPath } as unknown as WorkspaceController);
    for (const [index, label] of [
      'SO-101',
      'Inputs/mounting-brief.json',
      '../shared/notes.txt',
    ].entries()) {
      const button = await screen.findByRole('button', { name: `Open ${label}` });
      expect(button.textContent).toBe(label);
      expect(button.title).toBe(document.scopes[index]!.path);
      fireEvent.click(button);
      expect(openPath).toHaveBeenLastCalledWith(document.scopes[index]!.path, {
        paneID: 'chat',
        linked: true,
        activate: true,
      });
    }
  });
});

describe('conversation identity', () => {
  it('keeps the generating model attribution when the next model is selected', async () => {
    const view = mount();
    await screen.findByText('Answer produced by Alpha');
    fireEvent.click(screen.getByRole('button', { name: choiceLabel('Chat model') }));
    fireEvent.click(screen.getByText('Beta'));
    await waitFor(() =>
      expect(view.container.querySelector('.chat-message > strong')?.textContent).toBe('Alpha'),
    );
    expect(view.container.querySelector('.chat-message')?.getAttribute('data-model')).toBe(
      'alpha-model',
    );
  });

  it('uses neutral attribution for historical messages with no known model', async () => {
    delete document.messages[0]!.provider;
    const view = mount();
    await screen.findByText('Answer produced by Alpha');
    expect(view.container.querySelector('.chat-message > strong')?.textContent).toBe('Assistant');
  });
});

describe('files a reply names', () => {
  it('shows them as buttons that open each file beside the chat', async () => {
    document.messages[0]!.links = [{ kind: 'file', path: '/fixtures/Field trip.zip' }];
    const openPath = vi.fn(async () => {});
    render(
      createElement(
        WorkspaceContext.Provider,
        { value: { openPath } as unknown as WorkspaceController },
        createElement(ChatPlane, {
          pane: { id: 'chat', type: 'chat', path: '/fixtures', conversationID: document.id },
        }),
      ),
    );
    const list = await screen.findByRole('list', { name: 'Files to open' });
    fireEvent.click(list.querySelector('button')!);
    expect(list.textContent).toBe('Field trip.zip');
    expect(openPath).toHaveBeenCalledWith('/fixtures/Field trip.zip', {
      paneID: 'chat',
      linked: true,
      activate: true,
    });
  });
});

describe('Chat controls and state', () => {
  it('waits for current canvas inputs before sending a refinement', async () => {
    providerPermissionGet.mockResolvedValue({
      providerID: 'alpha',
      kind: 'openai',
      endpoint: providers[0]!.endpoint,
      level: 'names',
    });
    mount();
    const field = await screen.findByRole('textbox', { name: 'Chat message' });
    fireEvent.change(field, { target: { value: 'Keep these inputs and add a chart' } });
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    const save = deferred();
    trackCanvasWrite(save.promise);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await act(async () => {});
      expect(chat.mock.calls.some(([request]) => request.kind === 'send')).toBe(false);
    } finally {
      await act(async () => save.resolve());
    }
    await waitFor(() =>
      expect(chat.mock.calls.some(([request]) => request.kind === 'send')).toBe(true),
    );
  });

  it('waits for current canvas inputs before forking a quoted alternative', async () => {
    const openChat = vi.fn(async () => {});
    render(
      createElement(
        WorkspaceContext.Provider,
        { value: { openChat } as unknown as WorkspaceController },
        createElement(ChatPlane, {
          pane: { id: 'chat', type: 'chat', path: '/fixtures', conversationID: document.id },
        }),
      ),
    );
    const branch = await screen.findByRole('button', { name: 'Ask about this message' });
    const save = deferred();
    trackCanvasWrite(save.promise);
    try {
      fireEvent.click(branch);
      await act(async () => {});
      expect(chat.mock.calls.some(([request]) => request.kind === 'branch')).toBe(false);
    } finally {
      await act(async () => save.resolve());
    }
    await waitFor(() => expect(openChat).toHaveBeenCalledWith(document.id, 'chat'));
    expect(chat.mock.calls.find(([request]) => request.kind === 'branch')?.[0]).toMatchObject({
      kind: 'branch',
      start: 0,
      end: document.messages[0]!.text.length,
    });
  });

  it('keeps the draft editable while checking permission and preserves the consent wording', async () => {
    let permissionLoaded!: (permission: ModelDataPermission | null) => void;
    providerPermissionGet.mockReturnValue(
      new Promise((resolve) => {
        permissionLoaded = resolve;
      }),
    );
    document.messages = [];
    document.draft = 'A saved question';
    const view = mount();
    const field = await screen.findByRole('textbox', { name: 'Chat message' });
    expect((field as HTMLTextAreaElement).value).toBe('A saved question');
    expect((field as HTMLTextAreaElement).disabled).toBe(false);
    expect(screen.getByText('Checking data permission…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow Names' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(field, { target: { value: 'A saved question, with more detail' } });
    await act(async () => permissionLoaded(null));
    expect(
      screen.getByText(/needs permission to receive file names and your request/),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Allow Names' })).toBeTruthy();
    expect((field as HTMLTextAreaElement).value).toBe('A saved question, with more detail');
    expect(
      view.container.querySelector('.chat-footer')?.hasAttribute('data-viewer-overlay-protected'),
    ).toBe(true);
    expect(
      view.container.querySelector('.chat-toolbar')?.hasAttribute('data-viewer-overlay-protected'),
    ).toBe(true);
    expect(chat.mock.calls.some(([request]) => request.kind === 'send')).toBe(false);
  });

  it('retains a failed request draft through a real plane remount', async () => {
    providerPermissionGet.mockResolvedValue({
      providerID: 'alpha',
      kind: 'openai',
      endpoint: providers[0]!.endpoint,
      level: 'names',
    });
    const persist = chat.getMockImplementation()!;
    chat.mockImplementation(async (request) => {
      if (request.kind === 'send') throw new Error('The model rejected this request.');
      return persist(request);
    });
    const view = mount();
    const field = await screen.findByRole('textbox', { name: 'Chat message' });
    fireEvent.change(field, { target: { value: 'Keep my question after a failure' } });
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true });
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The model rejected this request.',
    );
    expect((field as HTMLTextAreaElement).value).toBe('Keep my question after a failure');
    view.unmount();
    mount();
    const restored = await screen.findByRole('textbox', { name: 'Chat message' });
    expect((restored as HTMLTextAreaElement).value).toBe('Keep my question after a failure');
    expect(chat.mock.calls.filter(([request]) => request.kind === 'send')).toHaveLength(1);
  });

  it('explains how to start when no model is configured without losing the draft', async () => {
    const state = getState();
    replaceState({
      ...state,
      settings: { ...state.settings, settings: { ...state.settings.settings, providers: [] } },
    });
    document.messages = [];
    document.draft = 'Start here later';
    mount();
    const field = await screen.findByRole('textbox', { name: 'Chat message' });
    expect(screen.getByRole('button', { name: 'Add a Model in Settings' })).toBeTruthy();
    expect(screen.getByText('Add a model in Settings to send a message.')).toBeTruthy();
    expect((field as HTMLTextAreaElement).value).toBe('Start here later');
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Ask about your files')).toBeTruthy();
  });

  it('does not submit an IME composition and keeps ordinary Enter as a newline', () => {
    const onSend = vi.fn();
    const onChange = vi.fn();
    render(
      createElement(Composer, {
        draft: 'A question',
        busy: false,
        running: false,
        allowed: true,
        onChange,
        onSend,
        onStop: vi.fn(),
      }),
    );
    const field = screen.getByRole('textbox', { name: 'Chat message' });
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true, isComposing: true });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Send' }).getAttribute('aria-keyshortcuts')).toBe(
      'Meta+Enter Control+Enter',
    );
  });

  it('shows the running state while keeping the next draft available and unsent', async () => {
    providerPermissionGet.mockResolvedValue({
      providerID: 'alpha',
      kind: 'openai',
      endpoint: providers[0]!.endpoint,
      level: 'names',
    });
    document.status = 'running';
    document.messages = [];
    document.draft = 'My next question';
    mount();
    const field = await screen.findByRole('textbox', { name: 'Chat message' });
    expect((field as HTMLTextAreaElement).disabled).toBe(false);
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    expect(screen.getByText('Reply in progress…').getAttribute('role')).toBe('status');
    expect(screen.queryByText('Ask about your files')).toBeNull();
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true });
    expect(chat.mock.calls.some(([request]) => request.kind === 'send')).toBe(false);
    expect((field as HTMLTextAreaElement).value).toBe('My next question');
  });

  it('keeps Open Canvas… in More while a reply runs, waiting and saying why', async () => {
    document.status = 'running';
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'More' }));
    const row = screen.getByRole('menuitem', { name: /Open Canvas…/ });
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(row.textContent).toBe('Open Canvas…Wait for the reply to finish.');
    const requests = chat.mock.calls.length;
    fireEvent.click(row);
    expect(chat.mock.calls).toHaveLength(requests);
    // the rows beside it still run
    expect(
      screen.getByRole('menuitem', { name: 'Export…' }).getAttribute('aria-disabled'),
    ).toBeNull();
    cleanup();

    document.status = 'idle';
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'More' }));
    const ready = screen.getByRole('menuitem', { name: 'Open Canvas…' });
    expect(ready.getAttribute('aria-disabled')).toBeNull();
    expect(ready.textContent).toBe('Open Canvas…');
  });

  it('keeps complete context paths available without adding every item to overlay protection', async () => {
    const path = '/fixtures/a-very-long-folder-name/another-folder/notes.txt';
    document.scopes = [
      { path, directory: false },
      { path: '/fixtures/Images', directory: true },
    ];
    const view = mount();
    await screen.findByRole('textbox', { name: 'Chat message' });
    const context = screen.getByRole('group', { name: 'Attached context' });
    expect(context.querySelectorAll('li')).toHaveLength(2);
    expect(context.querySelector('button')?.title).toBe(path);
    expect(context.querySelector('button > span')?.textContent).toBe(
      'a-very-long-folder-name/another-folder/notes.txt',
    );
    expect(context.querySelector('[data-viewer-overlay-protected]')).toBeNull();
    expect(view.container.querySelectorAll('[data-viewer-overlay-protected]')).toHaveLength(2);
  });

  it('uses the interface font for the actual composer field', () => {
    const style = window.document.createElement('style');
    style.textContent = readFileSync('src/renderer/chat/chat.css', 'utf8');
    window.document.head.append(style);
    try {
      const view = render(
        createElement(Composer, {
          draft: '',
          busy: false,
          running: false,
          allowed: false,
          onChange: vi.fn(),
          onSend: vi.fn(),
          onStop: vi.fn(),
        }),
      );
      view.container.style.fontFamily = 'Arial';
      const field = screen.getByRole('textbox', { name: 'Chat message' });
      expect(getComputedStyle(field).fontFamily).toBe('Arial');
    } finally {
      style.remove();
    }
  });
});
