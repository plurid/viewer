import { tr } from '@/domain/language/text';
import { projectMatch } from '@/domain/workspaces/ownership';
import { learnedLayout, layoutProposal } from '@/desktop/workspaces/learned';
import { shell } from 'electron';
import type { BrowserWindow } from 'electron';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { definitionWasRemoved } from '@/domain/workspaces/catalog';
import type { ApiHandlers } from './schemas';
import type { WorkspaceDefinitions } from '@/desktop/workspaces/definitions';
import type { WorkspaceSessions } from '@/desktop/windows/workspace-sessions';
import type { DialogAccess } from '@/desktop/native/dialogs';
import { chooseRemembered } from '@/desktop/native/dialogs';
import type { DefinedWorkspaces } from '@/desktop/workspaces/defined-workspaces';

interface DefinitionPorts {
  learningEnabled?(): boolean;
  definitions: Pick<
    WorkspaceDefinitions,
    | 'load'
    | 'snapshot'
    | 'entry'
    | 'opened'
    | 'reload'
    | 'edit'
    | 'refreshRoots'
    | 'checkRoot'
    | 'searchRoots'
    | 'save'
    | 'proposal'
    | 'setProjectManager'
    | 'refreshSourceOffer'
  > &
    Partial<
      Pick<
        WorkspaceDefinitions,
        | 'prepareKeys'
        | 'hideFound'
        | 'showFound'
        | 'dismissOffers'
        | 'clearOffers'
        | 'restoreOffers'
      >
    >;
  memory: Pick<DefinedWorkspaces, 'get' | 'remember' | 'forget' | 'problem'>;
  sessions: Pick<
    WorkspaceSessions,
    'findByDefinition' | 'owner' | 'reserveDefinition' | 'definitionOwner' | 'snapshot'
  >;
  isAgent(owner: number): boolean;
  window(owner: number): BrowserWindow | undefined;
  fileAccess: DialogAccess;
}

export function createDefinitionHandlers(
  ports: DefinitionPorts,
): Pick<ApiHandlers, 'workspaceDefinitions' | 'workspaceDefinitionFile'> {
  const human = (owner: number) => {
    if (ports.isAgent(owner))
      throw new Error('Workspace definitions are available only to the person.');
  };
  const elsewhere = (owner: number) => {
    const window = ports.window(owner);
    if (window && !window.isDestroyed()) {
      window.show();
      window.focus();
    }
    return { kind: 'elsewhere' as const };
  };
  return {
    workspaceDefinitions: async ([request], owner) => {
      human(owner);
      await ports.definitions.load();
      human(owner);
      await ports.definitions.prepareKeys?.();
      human(owner);
      if (request.kind === 'forget') {
        const reserved = ports.sessions.definitionOwner(request.key);
        if (reserved !== undefined && reserved !== owner)
          throw new Error('Switch to that window to forget its remembered planes.');
        const open = ports.sessions.findByDefinition(request.key);
        if (
          open &&
          ports.sessions.owner(open.id) !== undefined &&
          ports.sessions.owner(open.id) !== owner
        )
          throw new Error('Switch to that window to forget its remembered planes.');
        if (request.expectedAt !== undefined) {
          if (open) throw new Error('This layout is already open.');
          await ports.memory.forget(request.key, request.expectedAt);
        } else await ports.memory.forget(request.key);
        return { kind: 'forgotten' };
      }
      if (request.kind !== 'open') {
        const state = ports.sessions.snapshot();
        const workspace = state?.workspaces.find((space) => space.id === request.workspaceID);
        if (!state || !workspace) throw new Error('This workspace is no longer available.');
        const other = ports.sessions.owner(workspace.id);
        if (other !== undefined && other !== owner)
          throw new Error(
            'Switch to that window to ' +
              (request.kind === 'close' ? 'close it.' : 'change its definition.'),
          );
        const key = workspace.definition?.key;
        if (request.kind === 'save-as') {
          const found =
            workspace.definition?.source === 'found' &&
            !!key &&
            ports.definitions.entry(key)?.source === 'found';
          if (key && !found && !definitionWasRemoved(workspace, ports.definitions.snapshot()))
            throw new Error('This workspace already has a definition. Use Save to Definition.');
          const proposed = ports.definitions.proposal(workspace);
          if (request.key === undefined && request.name === undefined)
            return { kind: 'proposal', ...proposed };
          if (!request.key || !request.name) throw new Error('Enter a key and name.');
          const existing = ports.sessions.findByDefinition(request.key);
          if (existing && !(found && existing.id === workspace.id && request.key === key))
            throw new Error('This key is already open. Use Save to Definition in that workspace.');
          if (ports.sessions.reserveDefinition(owner, request.key) !== owner)
            throw new Error('This definition is being opened in another window.');
          human(owner);
          return ports.definitions.save(
            workspace,
            request.order,
            true,
            { key: request.key, name: request.name },
            () => human(owner),
          );
        }
        if (!key && (request.kind === 'close-info' || request.kind === 'close')) {
          const catalog = ports.definitions.snapshot();
          const match =
            ports.learningEnabled?.() &&
            projectMatch(workspace, catalog.definitions, catalog.dismissedOffers);
          if (!match)
            throw new Error(
              'No single project can remember this workspace. Use Save as Definition to keep it.',
            );
          const target = match.definition;
          const proposal = layoutProposal(workspace, match);
          if ((await ports.definitions.checkRoot(target.key)) !== 'present')
            throw new Error('The project folder is unavailable. The workspace stays open.');
          human(owner);
          const fresh = ports.sessions.snapshot();
          const current = fresh?.workspaces.find((item) => item.id === workspace.id);
          const latest = ports.definitions.snapshot();
          const verified =
            current && projectMatch(current, latest.definitions, latest.dismissedOffers);
          if (
            !current ||
            !fresh ||
            !verified ||
            !ports.learningEnabled?.() ||
            layoutProposal(current, verified).token !== proposal.token ||
            (ports.sessions.owner(current.id) ?? owner) !== owner
          )
            throw new Error('The workspace changed. Review it before closing.');
          if (ports.sessions.findByDefinition(target.key) || ports.memory.get(target.key))
            throw new Error(
              'This project is open or already remembers a layout. Save this workspace under a new definition.',
            );
          const projected = learnedLayout(
            current,
            fresh,
            verified,
            request.kind === 'close' ? request.layout : undefined,
          );
          const problem = ports.memory.problem(projected.workspace, projected.positions);
          if (problem) throw new Error('Cannot remember this layout. ' + problem);
          if (request.kind === 'close-info') return { kind: 'close-info', proposal };
          if (request.layoutToken !== proposal.token || request.withoutMemory)
            throw new Error('Review the matching planes again before closing.');
          if (ports.sessions.reserveDefinition(owner, target.key, current.id) !== owner)
            throw new Error('This project is opening in another window.');
          human(owner);
          await ports.memory.remember(projected.workspace, projected.positions, true);
          const saved = ports.memory.get(target.key);
          if (!saved || saved.workspace.id !== current.id)
            throw new Error('The layout could not be verified.');
          return {
            kind: 'closed',
            learned: { key: target.key, at: saved.at, name: proposal.name, count: proposal.count },
          };
        }
        if (!key) throw new Error('This workspace has no definition.');
        if (
          workspace.definition?.source === 'found' &&
          ports.definitions.entry(key)?.source !== undefined &&
          ports.definitions.entry(key)?.source !== 'found'
        )
          throw new Error('Viewer no longer finds this folder. Save it as another definition.');
        if (request.kind === 'close-info')
          return { kind: 'close-info', problem: ports.memory.problem(workspace, state) };
        if (ports.sessions.reserveDefinition(owner, key) !== owner)
          throw new Error('This definition is being changed in another window.');
        human(owner);
        if (request.kind === 'close') {
          const problem = ports.memory.problem(workspace, state);
          if (problem && !request.withoutMemory) return { kind: 'close-info', problem };
          const remembered = {
            ...workspace,
            panes: workspace.panes.map((pane) => {
              if (pane.type === 'scratch') return { ...pane, bufferID: randomUUID() };
              if (pane.type === 'preview' || pane.type === 'diff') {
                const { bufferID: _buffer, ...rest } = pane;
                return rest;
              }
              return pane;
            }),
          };
          if (!problem) await ports.memory.remember(remembered, state);
          else if (ports.memory.get(key)) await ports.memory.forget(key);
          return { kind: 'closed' };
        }
        if (request.kind === 'reset') {
          const definition = ports.definitions.entry(key);
          if (!definition)
            throw new Error(
              'Viewer can’t find this workspace’s definition. It may have been removed from its file.',
            );
          await ports.memory.forget(key);
          return { kind: 'reset', definition: structuredClone(definition) };
        }
        return ports.definitions.save(
          workspace,
          request.order,
          !!request.confirmed,
          undefined,
          () => human(owner),
        );
      }
      let definition = ports.definitions.entry(request.key);
      if (!definition || definition.hidden)
        throw new Error(
          'Viewer can’t find this workspace’s definition. It may have been removed from its file.',
        );
      if (definition.rootState === 'missing')
        throw new Error('The root folder for this workspace is missing.');
      if (definition.rootState === 'unknown') {
        const root = definition.root;
        if ((await ports.definitions.checkRoot(request.key)) === 'missing')
          throw new Error('The root folder for this workspace is missing.');
        definition = ports.definitions.entry(request.key);
        if (!definition || definition.hidden)
          throw new Error(
            'Viewer can’t find this workspace’s definition. It may have been removed from its file.',
          );
        if (definition.root !== root)
          throw new Error('This definition changed while its root was checked. Open it again.');
      }
      human(owner);
      const reservedOwner = ports.sessions.definitionOwner(request.key);
      if (reservedOwner !== undefined && reservedOwner !== owner) return elsewhere(reservedOwner);
      const open = ports.sessions.findByDefinition(request.key);
      if (open && !(open.definition?.source === 'found' && definition.source !== 'found')) {
        const other = ports.sessions.owner(open.id);
        if (other !== undefined && other !== owner) return elsewhere(other);
        return { kind: 'active', workspaceID: open.id };
      }
      // An interrupted close can leave the unlinked original in the saved session.
      const saved = ports.memory.get(request.key);
      if (
        saved &&
        !(saved.workspace.definition?.source === 'found' && definition.source !== 'found')
      ) {
        const original = ports.sessions
          .snapshot()
          ?.workspaces.find((space) => space.id === saved.workspace.id);
        if (original && !original.definition) {
          const other = ports.sessions.owner(original.id);
          if (other !== undefined && other !== owner) return elsewhere(other);
          return { kind: 'active', workspaceID: original.id };
        }
      }
      const reserved = ports.sessions.reserveDefinition(owner, request.key);
      if (reserved !== owner) return elsewhere(reserved);
      await ports.definitions.opened(request.key);
      human(owner);
      const closed = ports.memory.get(request.key);
      return {
        kind: 'build',
        definition: structuredClone(definition),
        closed:
          closed?.workspace.definition?.source === 'found' && definition.source !== 'found'
            ? undefined
            : closed,
      };
    },
    workspaceDefinitionFile: async ([request], owner) => {
      // The workspace offer's dismissals change only by the person's own clicks: a card's ×, Show
      // Hidden Insights and Clear recent folders' Undo. No agent reaches them, as Show Hidden
      // Insights is the person's command alone, so a click counts even while an agent's command
      // runs in the same window.
      if (
        request.kind === 'dismiss-offers' ||
        request.kind === 'show-offers' ||
        request.kind === 'restore-offers'
      ) {
        await ports.definitions.load();
        if (request.kind === 'dismiss-offers')
          await ports.definitions.dismissOffers?.(request.roots);
        else if (request.kind === 'show-offers') await ports.definitions.clearOffers?.();
        else await ports.definitions.restoreOffers?.();
        return ports.definitions.snapshot();
      }
      human(owner);
      await ports.definitions.load();
      human(owner);
      let changed: number | undefined;
      if (request.kind === 'project-manager')
        await ports.definitions.setProjectManager(request.enabled, () => human(owner));
      if (request.kind === 'not-a-workspace') {
        // an open workspace linked to it would lose its definition: it is closed first
        const open = ports.sessions.findByDefinition(request.key);
        if (open) throw new Error(`Close “${open.name}” first.`);
        await ports.definitions.hideFound?.(request.key);
      } else if (request.kind === 'show-found')
        changed = await ports.definitions.showFound?.(request.root);
      else if (request.kind === 'hide-found-again')
        changed = await ports.definitions.showFound?.(undefined, true);
      if (request.kind === 'edit') {
        const file = await ports.definitions.edit();
        const error = await shell.openPath(file);
        if (error) throw new Error(error);
      } else if (request.kind === 'validate') await ports.definitions.reload();
      else if (request.kind === 'catalog') {
        await ports.definitions.refreshSourceOffer();
        if (request.keys !== undefined) ports.definitions.refreshRoots(request.keys, owner);
        else if (request.query !== undefined)
          ports.definitions.searchRoots(request.query, owner, request.limit);
        else ports.definitions.refreshRoots();
      }
      if (
        request.kind === 'allow-source' ||
        (request.kind === 'project-manager' &&
          request.enabled &&
          ports.definitions.snapshot().projectManager.state === 'needs-access')
      ) {
        human(owner);
        if (ports.definitions.snapshot().projectManager.enabled !== true)
          throw new Error('Choose Use VS Code Projects before allowing access.');
        const window = ports.window(owner);
        if (!window) throw new Error('This window has closed.');
        await chooseRemembered(
          ports.fileAccess,
          window,
          {
            title: tr('Allow access to Project Manager'),
            defaultPath: path.dirname(ports.definitions.snapshot().projectManager.path),
            properties: ['openDirectory'],
          },
          true,
        );
        await ports.definitions.reload();
      }
      human(owner);
      const snapshot = ports.definitions.snapshot();
      return changed === undefined ? snapshot : { ...snapshot, changed };
    },
  };
}
