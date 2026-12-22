import { tr } from '@/domain/language/text';
import type { CommandContext, CommandDefinition } from '@/renderer/commands/registry';
import { getState, report, update } from '@/renderer/state/core';

/**
 * What the person copied on a server, as the desktop last said: places on one server, or null.
 * The desktop holds the items for every window of the person's; a window asks again when the
 * clipboard is read, as it does on focus and before a paste.
 */
let held: readonly string[] | null = null;

/** Whether this window connects to servers and has the route: a build without them asks nothing. */
const available = () =>
  getState()?.bootstrap?.serversAvailable === true &&
  typeof window.viewer?.remoteClipboard === 'function';

/**
 * Whether a command runs because the person chose it: not at an agent's request, in a model's
 * line or in a custom action. Only the person copies, pastes and drags on a server.
 */
export function personChose(context: CommandContext): boolean {
  return (
    !context.modelRequest && !context.agentDispatchID && context.invocation !== 'custom-action'
  );
}

/**
 * Whether a command is asked for by no agent and in no model's line. A custom action is left to
 * `humanOnly`, which refuses it in so many words.
 */
const noAgent = (context: CommandContext) => !context.modelRequest && !context.agentDispatchID;

const refusedHere = () =>
  new Error(tr('Only you can copy and paste items on a server. Choose the command yourself.'));

/** Asks the desktop what is copied on a server; nothing at all in a build without servers. */
export async function refreshServerCopy(): Promise<void> {
  if (!available()) {
    held = null;
    return;
  }
  try {
    held = (await window.viewer.remoteClipboard({ type: 'read' })).sources ?? null;
  } catch {
    held = null;
  }
}

/** Whether this window asks the desktop about server copies when it reads the clipboard. */
export const serverCopyAvailable = available;

/** Forgets the server copy once this window has copied something else. */
export function forgetServerCopy(): void {
  held = null;
}

/** The server items this window knows to be copied, if any. */
export const serverCopy = (): readonly string[] | null => held;

/** Whether a folder of this Mac offers to paste what the person copied on a server. */
export function serverCopyOffered(context: CommandContext): boolean {
  return !!held?.length && available() && personChose(context);
}

/**
 * Pastes what the person copied on a server into `destination`, as one job: true once it has
 * started, false when nothing is copied there any more, so that the folder's own paste goes on.
 */
export async function pasteServerCopy(
  context: CommandContext,
  destination: string,
  move: boolean,
): Promise<boolean> {
  if (!serverCopyOffered(context)) return false;
  const reply = await window.viewer.remoteClipboard({ type: 'paste', destination, move });
  if (reply.job && !move) return true;
  held = null;
  return !!reply.job;
}

/**
 * Copy, Paste Here and Move Copied Items Here on a server plane: the IDs, keys and Edit menu items
 * of a folder of this Mac, defined again for the server, as no one definition serves both. A copy
 * is held by the desktop for every window of the person's, and the system pasteboard is given its
 * server address as text, never a file. Paste copies, or moves, what was copied last: items of
 * a server, or files of this Mac. Only the person runs them: an agent is never offered them, a
 * model's line cannot name them, and a custom action cannot run them.
 */
export function serverClipboardCommands(actions: {
  owns(paneID: string | undefined): boolean;
  usable(paneID: string | undefined): boolean;
  /** The server folder a paste goes into: the one a plane shows, or its open column's. */
  folder(context: CommandContext): string | undefined;
}): CommandDefinition[] {
  const pasteable = (move: boolean) => {
    const clipboard = getState()?.clipboard;
    return !!held?.length || !!clipboard?.paths.length || (!move && !!clipboard?.image);
  };
  const paste = (move: boolean) => async (context: CommandContext) => {
    if (!personChose(context)) throw refusedHere();
    const destination = actions.folder(context);
    if (!destination) return;
    try {
      const reply = await window.viewer.remoteClipboard({ type: 'paste', destination, move });
      if (reply.job && move) held = null;
    } catch (error) {
      report(error);
    }
  };
  return [
    {
      id: 'copy',
      label: tr('Copy'),
      group: 'Files',
      icon: 'copy',
      aliases: ['cp'],
      shortcut: '⌘C',
      servers: true,
      humanOnly: true,
      remember: false,
      when: (context) =>
        actions.owns(context.paneID) &&
        context.selection.length > 0 &&
        available() &&
        noAgent(context),
      run: async (context) => {
        if (!personChose(context)) throw refusedHere();
        const sources = context.selection.map((entry) => entry.path);
        if (!sources.length) return;
        try {
          await window.viewer.remoteClipboard({ type: 'copy', sources });
          held = sources;
          // the pasteboard holds the items' server addresses now, no file of this Mac
          const state = getState();
          if (state) update({ ...state, clipboard: null });
        } catch (error) {
          report(error);
        }
      },
    },
    {
      id: 'paste',
      label: tr('Paste Here'),
      group: 'Files',
      icon: 'copy',
      aliases: ['ps'],
      shortcut: '⌘V',
      servers: true,
      humanOnly: true,
      remember: false,
      when: (context) =>
        actions.owns(context.paneID) &&
        actions.usable(context.paneID) &&
        available() &&
        noAgent(context) &&
        pasteable(false),
      run: paste(false),
    },
    {
      id: 'paste-move',
      label: tr('Move Copied Items Here'),
      group: 'Files',
      icon: 'move',
      shortcut: '⌥⌘V',
      servers: true,
      humanOnly: true,
      remember: false,
      when: (context) =>
        actions.owns(context.paneID) &&
        actions.usable(context.paneID) &&
        available() &&
        noAgent(context) &&
        pasteable(true),
      run: paste(true),
    },
  ];
}
