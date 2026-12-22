import { tr } from '@/domain/language/text';
import { keepBuffer } from '@/renderer/editing/buffers';
import { viewNavigation } from './view-history';
import { contentPlaneActions } from './content-planes';
import { effectiveWindowSettings, effectiveWindowUI } from '@/renderer/state/effective-ui';
import type { PlanePlacement } from '@/domain/workspaces/project';
import { useCallback, useMemo, useRef, type RefObject } from 'react';
import { pluridStateModules, type PluridApplicationHandle } from '@plurid/plurid-react';
import { PLURID_PUBSUB_TOPIC, type TreePlane, type TreePlaneLocation } from '@plurid/plurid-data';
import type { FileEntry, PreviewPane } from '@/domain/contracts';
import type { EvidenceNavigation } from '@/domain/files/inspection';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import {
  baseName,
  itemPlaneType,
  matchingPane,
  normalizedPanePath,
} from '@/domain/workspaces/planes';
import {
  activeWorkspace,
  addPane,
  addRootFolder,
  addScratchPane,
  addSearchPane,
  addTerminalPane,
  addCollectionPane,
  getState,
  installProject,
  consumeProjectLayout,
  updatePane,
  pairPanes,
  changePreferences,
  report,
  reconcilePanes,
  removePanes,
  setActivePane,
} from '@/renderer/state/store';
import { focusPlane, rootOwners } from './sessions';
import { editingPlane } from '@/renderer/editing/planes';
import { continueEditing } from '@/renderer/editing/sessions';
import { previewState } from '@/renderer/previews/state';
import { choosePreview } from '@/renderer/previews/registry';
import { repeatedPreviews } from './recovery';
import { flattenTree, hostID, paneRoute, parentPaneID, linkedPaneID } from './tree';
import { cancelWorkspaceFraming, frameWorkspace, whenWorkspaceAtRest } from './framing';
import { applyTiling } from './tiling';
import { explodePlan } from '@/domain/workspaces/explode';
import { folderPairArea, folderPairGeometry } from './folder-pair';
import { frontPlaneDepth, planeLayoutGeometry } from './plane-layout';
import type { WorkspaceController } from './context';
import { openWorkspacePath } from './open-path';
import { openTourFile, presentTour } from './tour';
import { hasAnchorCamera, pluridStage, workspaceStage } from './tours/stage';
import { isTourFile } from '@/domain/tours/tour';
import { announce } from '@/renderer/state/core';
import { addContentPane, addServerPane } from '@/renderer/state/panes';
import { fileSelector } from '@/renderer/explorer/anchors';
import { connectLocalServers, localServerSessions } from '@/renderer/local-servers/runtime';
import { rememberTiling, restoreTiling } from './tiling-history';
import { gitTerminalProfileID } from '@/domain/comparison/git-actions';
import { runGitAction } from '@/renderer/git/runtime';
import { taskController } from '@/renderer/tasks/controller';
import { captureStacks, restoreStacks, spatialActions } from './spatial-actions';
import { noteFirstRunStep } from '@/renderer/state/preferences';

/** Where a new plane goes, as this window shows the space: its workspace may choose its own. */
const openingPreference = () => effectiveWindowUI(getState()).space.opening;
/** Asks the engine to place a new plane as a child of `parentPlaneID`, without moving the camera. */
function spawnChildPlane(
  api: PluridApplicationHandle,
  route: string,
  parentPlaneID: string,
  link?: string,
): void {
  api.pubsub.publish({
    topic: PLURID_PUBSUB_TOPIC.SPACE_SPAWN_PLANE,
    data: { route, parentPlaneID, link, framing: 'none' },
  });
}
/**
 * Makes a plane the active one, as following a link does: it takes the wheel (plurid's
 * click-to-scroll owner, whose header is tinted) and the keys. The camera alone moved there, and the
 * plane clicked from stayed active. Plurid's selection, for moving planes, is left as
 * it is. A plane just spawned is activated once it is in the tree.
 */
function activatePlane(engine: RefObject<PluridApplicationHandle | null>, id: string): void {
  const until = performance.now() + 1500;
  const attempt = () => {
    const api = engine.current;
    const node = api && flattenTree(api.tree.get()).find((item) => hostID(item) === id);
    if (api && node) {
      api.store.dispatch(pluridStateModules.ui.actions.setScrollPlaneID(node.planeID));
      focusPlane(id);
    } else if (performance.now() < until) requestAnimationFrame(attempt);
  };
  attempt();
}
/** Owns engine routes, host-plane identity and placement; feature actions share this adapter. */
export function useWorkspaceController({
  engine,
  surface,
  readyRef,
}: {
  engine: RefObject<PluridApplicationHandle | null>;
  surface: RefObject<HTMLDivElement | null>;
  readyRef: RefObject<boolean>;
}): WorkspaceController {
  const pendingOwners = useRef(new Map<string, Map<string, string>>());
  /** Records the root a spawning plane belongs to, until the engine has placed it. */
  const ownPending = (workspaceID: string, paneID: string, root: string) => {
    const pending = pendingOwners.current.get(workspaceID) ?? new Map<string, string>();
    pendingOwners.current.set(workspaceID, pending);
    pending.set(paneID, root);
  };
  const serverStarts = useRef(new Map<string, Promise<void>>());
  const serverParents = useRef(new Map<string, { workspaceID: string; parentID: string }>());
  const waitForPlanes = useCallback(
    (paneIDs: readonly string[], workspaceID: string) =>
      new Promise<void>((resolve, reject) => {
        const deadline = performance.now() + 5000;
        const attempt = () => {
          try {
            if (activeWorkspace().id !== workspaceID)
              throw new Error(tr('The workspace changed while opening the task.'));
            const api = engine.current;
            const mounted = new Set(
              api && readyRef.current ? flattenTree(api.tree.get()).map(hostID) : [],
            );
            if (paneIDs.every((id) => mounted.has(id))) {
              resolve();
              return;
            }
            if (performance.now() >= deadline)
              throw new Error(
                tr('The task’s planes didn’t finish opening. Open the task again from Tasks.'),
              );
            requestAnimationFrame(attempt);
          } catch (error) {
            reject(error);
          }
        };
        attempt();
      }),
    [engine, readyRef],
  );
  const registerContent = useCallback(
    (pane: Parameters<typeof addContentPane>[0], parentID?: string) => {
      const api = engine.current;
      const space = activeWorkspace();
      const parent =
        parentID && api
          ? flattenTree(api.tree.get()).find((node) => hostID(node) === parentID)
          : undefined;
      if (parentID && !parent)
        throw new Error(tr('The source plane closed. Open the comparison again.'));
      const pending = pendingOwners.current.get(space.id) ?? new Map<string, string>();
      const root =
        parent && api
          ? rootOwners(api.tree.get(), hostID, space.roots, pending).get(parentID!)
          : undefined;
      addContentPane(pane, !parent);
      if (parent && api) {
        pendingOwners.current.set(space.id, pending);
        pending.set(pane.id, root ?? parentID!);
        try {
          spawnChildPlane(api, paneRoute(pane.type, pane.id), parent.planeID, '.plane-controls');
        } catch (error) {
          pending.delete(pane.id);
          removePanes([pane.id]);
          throw error;
        }
      }
    },
    [engine],
  );
  const controller: WorkspaceController = useMemo<WorkspaceController>(
    () => ({
      ...contentPlaneActions({ controller: () => controller, registerContent }),
      ...viewNavigation(engine, surface),
      ...spatialActions(engine, surface, waitForPlanes),
      whenPanesReady: (ids) => waitForPlanes(ids, activeWorkspace().id),
      async openCheckPlane(check, parentPaneID) {
        const owner = activeWorkspace().id;
        const existing = activeWorkspace().panes.find(
          (pane) => pane.type === 'check' && pane.checkID === check.id,
        );
        const id = existing?.id ?? crypto.randomUUID();
        if (!existing)
          registerContent(
            { id, type: 'check', checkID: check.id, path: check.folder, title: check.job },
            parentPaneID,
          );
        await waitForPlanes([id], owner);
        if (!existing && !controller.pinPane(id, { width: 420 }))
          throw new Error(
            tr('The check opened in space, but could not be pinned. Use Pin plane to try again.'),
          );
        controller.focusPane(id, { activate: true, frame: false });
        return id;
      },
      ...taskController({
        controller: () => controller,
        register: registerContent,
        waitFor: waitForPlanes,
        engine,
        surface,
      }),
      async openWorktree(target, selection, another = false) {
        const captured = structuredClone(target);
        const origin = () => {
          const space = activeWorkspace();
          const pane = space.panes.find((pane) => pane.id === captured.paneID);
          if (
            !engine.current ||
            !readyRef.current ||
            space.id !== captured.workspaceID ||
            pane?.type !== 'folder' ||
            pane.path !== captured.panePath ||
            controller.rootID(pane.id) !== captured.rootID
          )
            throw new Error(
              tr('The folder this started from changed or was closed. Open Worktrees again.'),
            );
          return { space, pane };
        };
        origin();
        const result = await window.viewer.gitWorktrees({ kind: 'open', ...selection });
        const { space, pane } = origin();
        if (result.kind !== 'folder') throw new Error(tr('The worktree could not be opened.'));
        const existing = space.panes.find(
          (item) =>
            item.type === 'folder' &&
            normalizedPanePath(item.path, getState().bootstrap.platform) ===
              normalizedPanePath(result.entry.path, getState().bootstrap.platform),
        );
        if (existing && !another) {
          controller.focusPane(existing.id, { activate: true });
          return existing.id;
        }
        const before = new Set(space.panes.map((pane) => pane.id));
        controller.splitFolder(
          { workspaceID: space.id, paneID: pane.id, path: pane.path },
          'x',
          result.entry.path,
        );
        const opened = activeWorkspace().panes.find((pane) => !before.has(pane.id));
        if (!opened) throw new Error(tr('The new worktree view could not open. Try again.'));
        controller.focusPane(opened.id, { frame: false, activate: true });
        return opened.id;
      },
      present() {
        if (!presentTour(controller, effectiveWindowSettings(getState()).tour))
          announce(tr('Save a view or open a tour file to present.'));
      },
      // Rows ask whether a linked plane exists; only tree changes can alter that, not
      // the camera updates the engine store also publishes every frame.
      subscribeLinks: (listener) => {
        const api = engine.current;
        if (!api) return () => {};
        let tree = api.tree.get();
        return api.store.subscribe(() => {
          const next = api.tree.get();
          if (next === tree) return;
          tree = next;
          listener();
        });
      },
      parentPaneID: (id) =>
        engine.current ? parentPaneID(engine.current.tree.get(), id) : undefined,
      linkedPaneID: (id, entry) =>
        engine.current
          ? linkedPaneID(
              engine.current.tree.get(),
              activeWorkspace(),
              id,
              entry,
              getState().bootstrap.platform,
            )
          : undefined,
      existingPaneID(id, entry) {
        const direct = controller.linkedPaneID(id, entry);
        if (direct) return direct;
        const nodes = new Set(
          engine.current ? flattenTree(engine.current.tree.get()).map(hostID) : [],
        );
        const path = normalizedPanePath(entry.path, getState().bootstrap.platform);
        const matches = activeWorkspace().panes.filter(
          (pane) =>
            nodes.has(pane.id) &&
            pane.type === itemPlaneType(entry) &&
            normalizedPanePath(pane.path, getState().bootstrap.platform) === path,
        );
        const owners = engine.current
          ? rootOwners(
              engine.current.tree.get(),
              hostID,
              activeWorkspace().roots,
              new Map<string, string>(),
            )
          : new Map<string, string>();
        return (
          matches.find((pane) => owners.get(pane.id) === owners.get(id))?.id ?? matches.at(-1)?.id
        );
      },
      captureLayout() {
        const api = engine.current;
        if (!api) throw new Error(tr('Wait for the workspace to finish opening.'));
        const placements: PlanePlacement[] = [];
        const visit = (nodes: TreePlane[], parent?: string) => {
          for (const node of nodes) {
            const id = hostID(node);
            if (!activeWorkspace().panes.some((pane) => pane.id === id)) continue;
            placements.push({
              id,
              parent,
              location: { ...node.location },
              width: node.width,
              height: node.height,
              show: node.show,
              pinned: node.pinned && structuredClone(node.pinned),
              bridge: {
                length: node.bridgeLength,
                side: node.bridgeSide,
                offset: node.bridgeOffset,
                angle: node.planeAngle,
              },
            });
            visit(node.children || [], id);
          }
        };
        visit(api.tree.get());
        const docked = flattenTree(api.tree.get()).find(
          (node) => node.planeID === api.camera.docked(),
        );
        return {
          placements,
          active: getState().activePane || undefined,
          docked: docked ? hostID(docked) : undefined,
          stacks: captureStacks(api),
        };
      },
      restoreLayout(layout) {
        const api = engine.current;
        if (!api) throw new Error(tr('Wait for the workspace to finish opening.'));
        const nodes = new Map(flattenTree(api.tree.get()).map((node) => [hostID(node), node]));
        const tree = new Map<string, TreePlane>();
        for (const placement of layout.placements) {
          const node = nodes.get(placement.id);
          if (!node)
            throw new Error(
              tr(
                'This arrangement needs a plane that is no longer open. Reload the saved project to restore it.',
              ),
            );
          tree.set(placement.id, {
            ...node,
            children: [],
            location: { ...placement.location },
            width: placement.width,
            height: placement.height,
            show: placement.show,
            pinned: placement.pinned && structuredClone(placement.pinned),
            manuallyPositioned: true,
            sizeMode: 'manual',
            spawnedByLinkID: undefined,
            bridgeLength: placement.bridge?.length,
            bridgeSide: placement.bridge?.side,
            bridgeOffset: placement.bridge?.offset,
            planeAngle: placement.bridge?.angle,
          });
        }
        const roots: TreePlane[] = [];
        for (const placement of layout.placements) {
          const node = tree.get(placement.id)!;
          if (placement.parent) tree.get(placement.parent)!.children!.push(node);
          else roots.push(node);
        }
        // An exact arrangement write: setTree reconciles against the live tree and would
        // keep every plane that is already pinned, including by an earlier restore, in place.
        api.store.dispatch(
          pluridStateModules.space.actions.restoreArrangement({
            tree: roots,
            links: api.getSnapshot().space.links,
            stacks: restoreStacks(layout.stacks, tree),
          }),
        );
        // Planes outside the arrangement have left the engine. Close their records before
        // the roots change, so none lingers unseen and arrangement Undo restores it as it was.
        reconcilePanes(flattenTree(roots).map(hostID));
        consumeProjectLayout(layout);
        if (layout.active) setActivePane(layout.active);
        const docked = layout.docked && tree.get(layout.docked);
        if (docked) api.camera.dock(docked.planeID, { animate: false });
        else {
          api.camera.reveal({ animate: false });
          frameWorkspace(engine, surface);
        }
      },
      newTerminal(target, profileID) {
        const api = engine.current;
        const space = activeWorkspace();
        if (!api || !readyRef.current || target.workspaceID !== space.id) return;
        const rootTarget =
          ((target.paneID === 'none' && target.rootID === 'none') ||
            (target.paneID === '' && target.rootID === '')) &&
          target.panePath === undefined &&
          target.selection.length === 0;
        const parent = rootTarget
          ? undefined
          : flattenTree(api.tree.get()).find((node) => hostID(node) === target.paneID);
        const origin = space.panes.find((pane) => pane.id === target.paneID);
        if (!rootTarget && (!parent || !origin || controller.rootID(origin.id) !== target.rootID))
          throw new Error(tr('The plane this started from was closed.'));
        if (target.panePath !== undefined && origin?.path !== target.panePath)
          throw new Error(tr('The folder this started from changed.'));
        const pane = addTerminalPane(
          target.directory,
          profileID || getState().settings.settings.terminals.profileID,
          !parent,
        );
        ownPending(target.workspaceID, pane.id, parent ? target.rootID : pane.id);
        if (parent) spawnChildPlane(api, paneRoute('terminal', pane.id), parent.planeID);
        frameWorkspace(engine, surface, [pane.id]);
      },
      async newGitAction(target, action) {
        const captured = structuredClone(target);
        const origin = () => {
          const api = engine.current;
          const space = activeWorkspace();
          const pane = space.panes.find((pane) => pane.id === captured.paneID);
          const parent =
            api && flattenTree(api.tree.get()).find((node) => hostID(node) === pane?.id);
          if (
            !api ||
            !readyRef.current ||
            space.id !== captured.workspaceID ||
            pane?.type !== 'folder' ||
            !parent ||
            controller.rootID(pane.id) !== captured.rootID ||
            pane.path !== captured.panePath
          )
            throw new Error(
              tr('The folder this started from changed or was closed. Choose the action again.'),
            );
          if (space.panes.length >= 200)
            throw new Error(tr('Close a plane before opening another.'));
          return { api, parent };
        };
        origin();
        const id = crypto.randomUUID();
        await runGitAction(
          { ...action, id, target: captured },
          getState().settings.settings.terminals.scrollback,
          (reply) => {
            try {
              const { api, parent } = origin();
              const pane = addTerminalPane(reply.root, gitTerminalProfileID, false, {
                id,
                gitAction: action.kind,
              });
              ownPending(captured.workspaceID, pane.id, captured.rootID);
              spawnChildPlane(api, paneRoute('terminal', pane.id), parent.planeID);
              frameWorkspace(engine, surface, [pane.id]);
            } catch (error) {
              throw new Error(
                tr(
                  'Git started, but the folder it started from changed before the output could open. Check the repository before you run the action again.',
                ),
                { cause: error },
              );
            }
          },
        );
      },
      newServer(target) {
        const captured = structuredClone(target);
        const key = JSON.stringify([
          captured.workspaceID,
          captured.paneID,
          normalizedPanePath(captured.directory, getState().bootstrap.platform),
        ]);
        const pending = serverStarts.current.get(key);
        if (pending) return pending;
        const origin = () => {
          const api = engine.current;
          const space = activeWorkspace();
          const pane = space.panes.find((item) => item.id === captured.paneID);
          const parent =
            api && flattenTree(api.tree.get()).find((node) => hostID(node) === pane?.id);
          if (
            !api ||
            !readyRef.current ||
            space.id !== captured.workspaceID ||
            !pane ||
            !parent ||
            controller.rootID(pane.id) !== captured.rootID ||
            (captured.panePath !== undefined && captured.panePath !== pane.path)
          )
            throw new Error(
              tr('The folder this started from changed or was closed. Start the server again.'),
            );
          return { api, space, pane, parent };
        };
        const work = (async () => {
          const initial = origin();
          const [selected] = captured.selection;
          if (
            captured.selection.length > 1 ||
            (selected && (!selected.directory || selected.path !== captured.directory)) ||
            (!selected && initial.pane.type !== 'folder')
          )
            throw new Error(tr('Choose one folder to serve.'));
          const folder = await window.viewer.stat(captured.directory);
          if (folder.kind !== 'directory' || !folder.directory)
            throw new Error(tr('Choose a regular folder to serve.'));
          if (selected && selected.identity !== folder.identity)
            throw new Error(
              tr('The selected folder changed. Select it again before starting a server.'),
            );
          const { api, space, parent } = origin();
          const nodes = flattenTree(api.tree.get());
          const children = new Set((parent.children ?? []).map(hostID));
          const live = new Set(
            getState().saved.workspaces.flatMap((workspace) =>
              workspace.panes.map((pane) => pane.id),
            ),
          );
          for (const [id, owner] of serverParents.current)
            if (
              !live.has(id) ||
              (owner.workspaceID === space.id && nodes.some((node) => hostID(node) === id))
            )
              serverParents.current.delete(id);
          const existing = space.panes.find(
            (pane) =>
              pane.type === 'server' &&
              (children.has(pane.id) ||
                serverParents.current.get(pane.id)?.parentID === captured.paneID) &&
              normalizedPanePath(pane.path, getState().bootstrap.platform) ===
                normalizedPanePath(folder.path, getState().bootstrap.platform),
          );
          if (
            existing?.type === 'server' &&
            existing.sourceIdentity &&
            existing.sourceIdentity !== folder.identity
          )
            throw new Error(
              tr('This folder was replaced. Close its old server plane and start again.'),
            );
          const pane =
            existing?.type === 'server'
              ? existing
              : addServerPane(
                  folder.path,
                  folder.identity,
                  localServerSessions().runtimeFor(folder.path, folder.identity),
                );
          connectLocalServers();
          if (!existing) {
            ownPending(space.id, pane.id, captured.rootID);
            serverParents.current.set(pane.id, {
              workspaceID: space.id,
              parentID: captured.paneID,
            });
            try {
              spawnChildPlane(
                api,
                paneRoute('server', pane.id),
                parent.planeID,
                captured.selection.length ? fileSelector(folder.path) : '.plane-controls',
              );
            } catch (error) {
              removePanes([pane.id]);
              serverParents.current.delete(pane.id);
              throw error;
            }
            frameWorkspace(engine, surface, [pane.id]);
          } else controller.focusPane(pane.id);
          await localServerSessions().start(pane.id);
        })();
        serverStarts.current.set(key, work);
        const finished = () => {
          if (serverStarts.current.get(key) === work) serverStarts.current.delete(key);
        };
        void work.then(finished, finished);
        return work;
      },
      rootID(id) {
        const space = activeWorkspace();
        return rootOwners(
          engine.current?.tree.get() || [],
          hostID,
          space.roots,
          pendingOwners.current.get(space.id) || new Map(),
        ).get(id);
      },
      newSearch(query, name, root, recursive, content) {
        if (!engine.current || !readyRef.current) return;
        const id = addSearchPane(query, name, root, recursive, content);
        frameWorkspace(engine, surface, [id]);
      },
      openCollection(id) {
        if (!engine.current || !readyRef.current) return;
        const paneID = addCollectionPane(id);
        frameWorkspace(engine, surface, [paneID]);
      },
      newScratch(text) {
        if (!engine.current || !readyRef.current) return;
        const pane = addScratchPane();
        if (text) {
          keepBuffer({
            id: pane.bufferID,
            kind: 'scratch',
            title: pane.title,
            language: pane.language,
            text,
          });
        }
        setActivePane(pane.id);
        frameWorkspace(engine, surface, [pane.id], {
          dock: openingPreference() === 'dock',
        });
      },
      async newNote(kind, directory, parentID) {
        if (!engine.current || !readyRef.current) return;
        const workspaceID = activeWorkspace().id;
        const result = await window.viewer.notes({
          kind: 'create',
          format: kind,
          directory: directory || getState().bootstrap.home,
        });
        if (result.kind !== 'document') throw new Error(tr('The note could not be created.'));
        if (activeWorkspace().id !== workspaceID)
          throw new Error(
            tr('The workspace changed. Your note was saved; reopen it through Notes.'),
          );
        const pane = {
          id: crypto.randomUUID(),
          type: 'note' as const,
          path: result.document.directory,
          documentID: result.document.id,
          title: result.document.title,
        };
        registerContent(pane, parentID);
        frameWorkspace(engine, surface, [pane.id], {
          dock: openingPreference() === 'dock',
        });
      },
      async openNote(id) {
        if (!engine.current || !readyRef.current) return;
        const space = activeWorkspace();
        const existing = space.panes.find((pane) => pane.type === 'note' && pane.documentID === id);
        if (existing) {
          setActivePane(existing.id);
          frameWorkspace(engine, surface, [existing.id]);
          return;
        }
        const result = await window.viewer.notes({ kind: 'read', id });
        if (result.kind !== 'document') throw new Error(tr('The note could not be opened.'));
        if (activeWorkspace().id !== space.id)
          throw new Error(tr('The workspace changed. Open the note again.'));
        const pane = {
          id: crypto.randomUUID(),
          type: 'note' as const,
          path: result.document.directory,
          documentID: id,
          title: result.document.title,
        };
        registerContent(pane);
        frameWorkspace(engine, surface, [pane.id], {
          dock: openingPreference() === 'dock',
        });
      },
      newRootFolder(target) {
        if (!engine.current || !readyRef.current) return;
        const pane = addRootFolder(target);
        if (pane)
          frameWorkspace(engine, surface, [pane.id], {
            dock: openingPreference() === 'dock',
          });
      },
      splitFolder(target, axis, destination) {
        const api = engine.current;
        const element = surface.current;
        const space = activeWorkspace();
        const folder = space.panes.find((pane) => pane.id === target.paneID);
        if (
          !api ||
          !element ||
          !readyRef.current ||
          target.workspaceID !== space.id ||
          folder?.type !== 'folder' ||
          folder.path !== target.path
        )
          return;
        if (space.panes.length >= 200)
          throw new Error(
            tr('This workspace has 200 planes. Close a plane or create another workspace.'),
          );
        const previous = api.tree.get();
        const nodes = flattenTree(previous);
        const source = nodes.find((node) => hostID(node) === folder.id);
        if (!source) throw new Error(tr('The files plane this started from was closed.'));
        // Bring the pair in front of existing sheets, including a previous split.
        // Bound every rotated corner so an older plane cannot cover either half.
        const front = frontPlaneDepth(nodes);
        const links = api.getSnapshot().space.links;
        const geometry = folderPairGeometry(
          { width: element.clientWidth, height: element.clientHeight },
          folderPairArea(element),
          { ...source.location, translateZ: front },
          axis,
        );
        cancelWorkspaceFraming(api);
        let copyID: string | undefined;
        api.store.dispatch(pluridStateModules.space.actions.historyBegin());
        try {
          const copy = addPane(destination ?? folder.path, 'folder', true);
          copyID = copy.id;
          // the two as a commander's panels: ⌃⌘C copies to the other
          if (destination === undefined) pairPanes(folder.id, copy.id);
          updatePane(copy.id, {
            sidebar: folder.sidebar ? { ...folder.sidebar } : undefined,
          });
          // The topic builds the root synchronously; this Plurid version's setView
          // handle only schedules it. Read the live view so rapid invocations keep every root.
          api.pubsub.publish({
            topic: PLURID_PUBSUB_TOPIC.VIEW_SET_PLANES,
            data: {
              view: [
                ...api
                  .getSnapshot()
                  .space.view.map((entry) => (typeof entry === 'string' ? entry : entry.plane)),
                paneRoute('folder', copy.id),
              ],
            },
          });
          const added = api.tree.get().find((node) => hostID(node) === copy.id);
          if (!added) throw new Error(tr('The second files plane could not open. Try again.'));
          const place = (node: TreePlane, location: TreePlaneLocation): TreePlane => ({
            ...node,
            width: geometry.width,
            height: geometry.height,
            location,
            sizeMode: 'manual',
            manuallyPositioned: true,
            show: true,
          });
          const replace = (nodes: TreePlane[]): TreePlane[] =>
            nodes.map((node) =>
              node.planeID === source.planeID
                ? place(node, geometry.first)
                : node.children?.length
                  ? { ...node, children: replace(node.children) }
                  : node,
            );
          // setTree reconciles authored nodes against their old manual size/pose.
          // An exact arrangement write also permits splitting an already pinned plane.
          api.store.dispatch(
            pluridStateModules.space.actions.restoreArrangement({
              tree: [...replace(previous), place(added, geometry.second)],
              links,
            }),
          );
          api.pubsub.publish({ topic: PLURID_PUBSUB_TOPIC.ISOLATE_PLANE, data: { planeID: '' } });
          setActivePane(folder.id);
          // A docked plane follows geometry changes for a commit. Frame after that
          // and the measured boxes settle, so the old dock cannot reclaim this camera.
          frameWorkspace(engine, surface, [folder.id, copy.id], { camera: geometry.camera });
        } catch (error) {
          api.pubsub.publish({ topic: PLURID_PUBSUB_TOPIC.SET_TREE, data: { tree: previous } });
          api.store.dispatch(
            pluridStateModules.space.actions.restoreArrangement({ tree: previous, links }),
          );
          if (copyID) removePanes([copyID]);
          throw error;
        } finally {
          api.store.dispatch(pluridStateModules.space.actions.historyEnd());
        }
      },
      open(
        entry: FileEntry,
        parentPaneID?: string,
        options?: {
          another?: boolean;
          link?: string;
          evidence?: EvidenceNavigation;
          reference?: PreviewPane['reference'];
          activate?: boolean;
          edit?: boolean;
          browse?: boolean;
          frame?: boolean;
        },
      ) {
        // a file on a server is shown, never installed as a project or played as a tour
        const definition =
          !entry.directory &&
          !options?.edit &&
          !(options && 'evidence' in options) &&
          !hasRemoteLocationScheme(entry.path);
        if (definition && entry.name === 'viewer.project.jsonc') {
          const workspaceID = activeWorkspace().id;
          const opened = window.viewer
            .project({ kind: 'read', file: entry.path })
            .then((document) => {
              if (activeWorkspace().id !== workspaceID)
                throw new Error(
                  tr('The workspace changed while the project opened. Open it again.'),
                );
              if (!document || typeof document !== 'object')
                throw new Error(tr('The project could not be opened.'));
              return installProject(document, undefined, workspaceID);
            });
          void opened.catch(report);
          return opened;
        }
        // A tour file plays: its stops open files and move the camera, and nothing runs.
        if (definition && isTourFile(entry.name)) {
          const opened = openTourFile(controller, entry.path);
          void opened.catch(report);
          return opened;
        }
        const api = engine.current;
        if (!api || !readyRef.current) return;
        const space = activeWorkspace();
        const tree = api.tree.get();
        const parent =
          parentPaneID && flattenTree(tree).find((node) => hostID(node) === parentPaneID);
        const pending = pendingOwners.current.get(space.id) ?? new Map<string, string>();
        pendingOwners.current.set(space.id, pending);
        const owners = rootOwners(tree, hostID, space.roots, pending);
        const pendingParent =
          parentPaneID &&
          pending.has(parentPaneID) &&
          space.panes.some((pane) => pane.id === parentPaneID);
        if (parentPaneID && !parent && !pendingParent)
          throw new Error(tr('The plane this started from was closed.'));
        const type = options?.browse && entry.directory ? 'folder' : itemPlaneType(entry);
        const platform = getState().bootstrap.platform;
        const path = normalizedPanePath(entry.path, platform);
        const rootMatches = !parentPaneID
          ? space.panes.filter(
              (pane) =>
                space.roots.includes(pane.id) &&
                pane.type === type &&
                normalizedPanePath(pane.path, platform) === path,
            )
          : [];
        const existingRoot =
          rootMatches.find((pane) => pane.id === getState().activePane) ?? rootMatches.at(-1);
        const rootID = parentPaneID ? owners.get(parentPaneID) : existingRoot?.id;
        const existing =
          !options?.another &&
          rootID &&
          matchingPane(space, entry.path, type, getState().activePane, platform, {
            rootID,
            owners,
          });
        if (existing) {
          // given, even as undefined, the evidence replaces the last one: a tour's stop without an
          // anchor, or at a changed file, keeps no outline or highlight from the stop before
          if (existing.type === 'preview' && options && 'evidence' in options)
            updatePane(existing.id, { evidence: options.evidence });
          if (existing.type === 'preview' && options?.reference)
            updatePane(existing.id, { reference: options.reference });
          if (options?.frame === false) {
            // a closed plane is shown again where it is; the stage then brings the camera to it
            const node = flattenTree(tree).find((item) => hostID(item) === existing.id);
            if (node?.show === false) api.tree.open(node.planeID);
          }
          controller.focusPane(existing.id, {
            jump: !!parent && options?.frame !== false,
            activate: options?.activate,
            ...(options?.frame === false ? { frame: false } : {}),
          });
          if (options?.edit) editingPlane(existing.id)?.edit?.();
          return;
        }
        if (parentPaneID && !parent) throw new Error(tr('The plane this started from was closed.'));
        if (parent && options?.frame !== false) controller.rememberView();
        const linked = !!parent && !options?.another;
        const pane = addPane(entry.path, type, !linked, {
          keepSeparate: options?.another,
        });
        pending.set(pane.id, linked ? (rootID ?? pane.id) : pane.id);
        if (pane.type === 'preview' && options?.reference)
          updatePane(pane.id, { reference: options.reference });
        if (pane.type === 'preview' && options?.evidence)
          updatePane(pane.id, { evidence: options.evidence });
        // its text preview starts editing when it mounts; any other preview has no editor to start
        if (options?.edit && pane.type === 'preview' && choosePreview(entry).editing === 'text')
          continueEditing(pane.id, crypto.randomUUID());
        setActivePane(pane.id);
        // a tour's stage takes the camera to the plane itself: a fit here would race its move
        if (options?.frame === false) {
          if (api && linked)
            spawnChildPlane(api, paneRoute(type, pane.id), parent!.planeID, options.link);
        } else if (api && linked) {
          spawnChildPlane(api, paneRoute(type, pane.id), parent!.planeID, options?.link);
          const liveParent = flattenTree(api.tree.get()).find(
            (node) => hostID(node) === parentPaneID,
          );
          const opening = openingPreference();
          frameWorkspace(
            engine,
            surface,
            opening === 'pair' && liveParent ? [hostID(liveParent), pane.id] : [pane.id],
            { dock: opening === 'dock' },
          );
        } else
          frameWorkspace(engine, surface, [pane.id], {
            dock: openingPreference() === 'dock',
          });
        if (options?.activate) activatePlane(engine, pane.id);
      },
      openPath: (path, target): Promise<void> =>
        openWorkspacePath(path, target, controller).then(() => {}),
      focusPane(id, options) {
        if (!activeWorkspace().panes.some((pane) => pane.id === id)) return;
        const node =
          engine.current &&
          flattenTree(engine.current.tree.get()).find((node) => hostID(node) === id);
        const api = engine.current;
        // a plane already on screen (hints, directional focus) becomes active where it is
        if (options?.frame === false || node?.pinned) {
          setActivePane(id);
          if (node?.pinned) api?.planes.raise(node.planeID);
          if (options?.activate) activatePlane(engine, id);
          return;
        }
        if (options?.jump) controller.rememberView();
        if (node && api) {
          api.tree.open(node.planeID);
          const docked = api.camera.docked();
          // Folder navigation retains the current presentation. Framing a docked
          // page would reveal space, even when the destination is the same plane.
          if (docked && docked !== node.planeID) api.camera.dock(node.planeID, { animate: true });
          else if (!docked) frameWorkspace(engine, surface, [id]);
        } else frameWorkspace(engine, surface, [id]);
        setActivePane(id);
        if (options?.activate) activatePlane(engine, id);
      },
      frameAll: () => {
        controller.rememberView();
        noteFirstRunStep('frame-all');
        frameWorkspace(engine, surface);
      },
      // the space's named views are plurid's bookmarks, saved with the workspace's arrangement
      bookmarks: () =>
        (engine.current?.bookmarks.get() ?? [])
          .filter((entry) => entry.source === 'bookmark' && !!entry.camera)
          .map(({ name, label }) => ({ name, label })),
      saveBookmark: (name) => engine.current?.bookmarks.save(name),
      goBookmark(name, options) {
        const api = engine.current;
        if (
          !api?.bookmarks.get().some((entry) => entry.source === 'bookmark' && entry.name === name)
        )
          return false;
        if (!options) controller.rememberView();
        api.bookmarks.go(name, { animate: true, easing: 'in-out-cubic', ...options });
        return true;
      },
      removeBookmark: (name) => engine.current?.bookmarks.remove(name),
      retile: (previous) => {
        if (engine.current) rememberTiling(engine.current.tree.get(), previous);
        applyTiling(engine, surface);
      },
      keepTogether(origin, owner, files, positions) {
        const api = engine.current;
        const space = activeWorkspace();
        const nodes = api && flattenTree(api.tree.get());
        const parent = nodes?.find((item) => hostID(item) === origin);
        if (
          !api ||
          !nodes ||
          !parent ||
          !readyRef.current ||
          space.id !== owner ||
          !surface.current
        )
          throw new Error(tr('The source plane is no longer available.'));
        const platform = getState().bootstrap.platform;
        if (
          files.length < 2 ||
          files.length > 4 ||
          files.some((file) => file.kind !== 'file') ||
          new Set(files.map((file) => normalizedPanePath(file.path, platform))).size !==
            files.length
        )
          throw new Error(tr('Choose two to four different files.'));
        const root = controller.rootID(origin) ?? origin;
        const existing = files.map((file) => {
          const id = controller.existingPaneID(origin, file);
          return id && controller.rootID(id) === root ? id : undefined;
        });
        if (space.panes.length + existing.filter((id) => !id).length > 200)
          throw new Error(tr('Close some planes to make room for this group.'));
        if (
          nodes.some((node) => node.pinned && existing.includes(hostID(node))) ||
          captureStacks(api).some((stack) => stack.panes.some((id) => existing.includes(id)))
        )
          throw new Error(tr('Place pinned previews in space and unstack grouped previews first.'));
        if (
          space.tiling?.panes.some((id) => existing.includes(id)) &&
          space.tiling.panes.some((id) => !existing.includes(id))
        )
          throw new Error(
            tr('An existing preview belongs to another tiled group. Untile it first.'),
          );
        controller.rememberView();
        rememberTiling(api.tree.get(), space.tiling);
        cancelWorkspaceFraming(api);
        const ids: string[] = [];
        api.history.transaction(() => {
          files.forEach((file, index) => {
            const reuse = existing[index];
            if (reuse) {
              ids.push(reuse);
              return;
            }
            const pane = addPane(file.path, 'preview', false);
            ownPending(owner, pane.id, root);
            const state = previewState(pane.id, file);
            for (const [key, value] of Object.entries(positions[index] ?? {}))
              state.set(key, value);
            api.tree.spawn(paneRoute('preview', pane.id), parent.planeID);
            ids.push(pane.id);
          });
          // One-shot placement leaves any unrelated resize policy intact.
          applyTiling(engine, surface, 0, true, {
            panes: ids,
            layout: ids.length === 2 ? 'even-horizontal' : 'tiled',
            main: 0.5,
          });
        });
        setActivePane(ids[0]!);
        return ids[0]!;
      },
      async explode(id, depth) {
        const api = engine.current;
        const space = activeWorkspace();
        const pane = space.panes.find((item) => item.id === id);
        if (!api || !readyRef.current || pane?.type !== 'folder') return 0;
        const limit = Math.min(60, 200 - space.panes.length);
        if (limit <= 0) throw new Error(tr('This workspace has 200 planes. Close some first.'));
        const plan = await explodePlan(
          pane.path,
          depth,
          (path) => window.viewer.list(path).then((listing) => listing.entries),
          { limit, showHidden: pane.showHidden },
        );
        if (!plan.length)
          throw new Error(
            tr('“{baseName}” has no subfolders to open.', { baseName: baseName(pane.path) }),
          );
        // the workspace or the plane changed while the folders were read
        const root = flattenTree(api.tree.get()).find((node) => hostID(node) === id);
        if (activeWorkspace().id !== space.id || !root) return 0;
        const pending = pendingOwners.current.get(space.id) || new Map<string, string>();
        pendingOwners.current.set(space.id, pending);
        const owner = controller.rootID(id) || id;
        const planes = new Map([[pane.path, root.planeID]]);
        cancelWorkspaceFraming(api);
        api.history.transaction(() => {
          for (const { path, parent } of plan) {
            const parentPlane = planes.get(parent);
            if (!parentPlane) continue;
            const child = addPane(path, 'folder', false, { keepSeparate: true, remember: false });
            updatePane(child.id, { exploded: id });
            pending.set(child.id, owner);
            const planeID = api.tree.spawn(paneRoute('folder', child.id), parentPlane);
            if (planeID) planes.set(path, planeID);
          }
        });
        setActivePane(id);
        frameWorkspace(engine, surface);
        return planes.size - 1;
      },
      collapse(id) {
        const api = engine.current;
        const exploded = activeWorkspace().panes.filter(
          (pane) => pane.type === 'folder' && pane.exploded === id,
        );
        if (!api || !exploded.length) return;
        // closing a plane closes those under it: each exploded plane once, from the top
        api.history.transaction(() => {
          for (const pane of exploded)
            if (activeWorkspace().panes.some((item) => item.id === pane.id))
              controller.closePane(pane.id);
        });
        setActivePane(id);
        frameWorkspace(engine, surface, [id]);
      },
      renameBookmark: (from, to) => engine.current?.bookmarks.rename(from, to),
      dock: (id) => {
        const api = engine.current;
        if (!api) return;
        const node = flattenTree(api.tree.get()).find(
          (node) => hostID(node) === (id || getState().activePane),
        );
        if (node) setActivePane(hostID(node));
        if (api.camera.docked()) api.camera.reveal({ animate: true });
        else api.camera.dock(node?.planeID, { animate: true });
      },
      subtree: (id) => {
        const api = engine.current;
        const node = api && flattenTree(api.tree.get()).find((node) => hostID(node) === id);
        return node ? flattenTree([node]).map(hostID) : [id];
      },
      closePane: (id) => {
        const api = engine.current;
        if (!api) return;
        const tree = api.tree.get();
        const node = flattenTree(tree).find((node) => hostID(node) === id);
        if (!node) return;
        const space = activeWorkspace();
        const active = getState().activePane;
        const removed = new Set(flattenTree([node]).map(hostID));
        for (const [child, owner] of serverParents.current)
          if (owner.workspaceID === space.id && removed.has(owner.parentID)) removed.add(child);
        const closesActive = removed.has(active);
        // Capture pending scroll, playback and orbit samples while their plane
        // records still exist. Closing a view never removes its file recall.
        window.dispatchEvent(new Event('viewer-preview-flush'));
        const wasDocked = closesActive && !!api.camera.docked();
        const surviving = new Set(
          space.panes.filter((pane) => !removed.has(pane.id)).map((pane) => pane.id),
        );
        let destination: string | undefined;
        if (closesActive) {
          // The active descendant and its parents disappear together; capture ancestry first.
          const visited = new Set<string>();
          let current: string | undefined = active;
          while (current && !visited.has(current)) {
            visited.add(current);
            const pendingParent = serverParents.current.get(current);
            current =
              parentPaneID(tree, current) ??
              (pendingParent?.workspaceID === space.id ? pendingParent.parentID : undefined);
            if (current && surviving.has(current)) {
              destination = current;
              break;
            }
          }
          cancelWorkspaceFraming(api);
        }
        const closesTile = space.tiling?.panes.some((id) => removed.has(id));
        if (closesTile) rememberTiling(tree, space.tiling);
        api.history.transaction(() => {
          api.tree.remove(node.planeID);
          removePanes([...removed]);
          // Removing a tile and arranging its survivors form one user action.
          // The later React effect sees identical geometry and adds no history step.
          if (closesTile) applyTiling(engine, surface, 0, false);
          if (!closesActive) return;
          // Independent roots retain the store's established first-survivor fallback.
          const next = destination ?? space.panes.find((pane) => surviving.has(pane.id))?.id;
          if (!next) return;
          const dockedTarget =
            wasDocked && flattenTree(api.tree.get()).find((item) => hostID(item) === next);
          if (dockedTarget) {
            api.tree.open(dockedTarget.planeID);
            api.camera.dock(dockedTarget.planeID, { animate: true });
            controller.focusPane(next, { frame: false });
          } else controller.focusPane(next);
          // Batch closes may remove this fallback next; never retry focus for a closed target.
          queueMicrotask(() => {
            if (
              engine.current === api &&
              activeWorkspace().id === space.id &&
              getState().activePane === next &&
              activeWorkspace().panes.some((pane) => pane.id === next)
            )
              activatePlane(engine, next);
          });
        });
      },
      consolidatePreviews: () => {
        const api = engine.current;
        if (!api) return;
        const active = getState().activePane;
        const groups = repeatedPreviews(
          activeWorkspace(),
          api.tree.get(),
          active,
          getState().bootstrap.platform,
        );
        if (!groups.length) return;
        // The exported engine history actions group all removals into one undoable edit.
        api.store.dispatch(pluridStateModules.space.actions.historyBegin());
        try {
          const closed = groups.flatMap((group) => group.close);
          for (const node of closed) api.tree.remove(node.planeID);
          removePanes(closed.map(hostID));
        } finally {
          api.store.dispatch(pluridStateModules.space.actions.historyEnd());
        }
        const keep = groups.find((group) => hostID(group.keep) === active)?.keep ?? groups[0]?.keep;
        if (keep) controller.focusPane(hostID(keep));
      },
      layoutPlane(target, edit) {
        const api = engine.current;
        const element = surface.current;
        const space = activeWorkspace();
        if (
          !api ||
          !element ||
          !readyRef.current ||
          target.workspaceID !== space.id ||
          !space.panes.some((pane) => pane.id === target.paneID)
        )
          return;
        const previous = api.tree.get();
        const nodes = flattenTree(previous);
        const source = nodes.find((node) => hostID(node) === target.paneID);
        if (!source) return;
        const geometry = planeLayoutGeometry(
          { width: element.clientWidth, height: element.clientHeight },
          folderPairArea(element),
          source,
          api.camera.get(),
          edit,
          frontPlaneDepth(nodes),
        );
        const replace = (tree: TreePlane[]): TreePlane[] =>
          tree.map((node) =>
            node.planeID === source.planeID
              ? {
                  ...node,
                  width: geometry.width,
                  height: geometry.height,
                  location: geometry.location,
                  sizeMode: 'manual',
                  manuallyPositioned: true,
                  show: true,
                }
              : node.children?.length
                ? { ...node, children: replace(node.children) }
                : node,
          );
        cancelWorkspaceFraming(api);
        api.store.dispatch(pluridStateModules.space.actions.historyBegin());
        try {
          api.store.dispatch(
            pluridStateModules.space.actions.restoreArrangement({
              tree: replace(previous),
              links: api.getSnapshot().space.links,
            }),
          );
          api.pubsub.publish({ topic: PLURID_PUBSUB_TOPIC.ISOLATE_PLANE, data: { planeID: '' } });
        } finally {
          api.store.dispatch(pluridStateModules.space.actions.historyEnd());
        }
        setActivePane(target.paneID);
        frameWorkspace(engine, surface, [target.paneID], { camera: geometry.camera });
      },
      editPlane(target, mode) {
        const api = engine.current;
        if (
          !api ||
          !readyRef.current ||
          target.workspaceID !== activeWorkspace().id ||
          !activeWorkspace().panes.some((pane) => pane.id === target.paneID)
        )
          return;
        const node = flattenTree(api.tree.get()).find((node) => hostID(node) === target.paneID);
        if (!node) return;
        if (api.camera.docked()) controller.layoutPlane(target, {});
        else cancelWorkspaceFraming(api);
        changePreferences((ui) => ({
          ...ui,
          space: {
            ...ui.space,
            planeHeaders: true,
            ...(mode === 'move' ? { dragging: true } : { resizing: true }),
          },
        }));
        controller.setTransformTool(null);
        if (mode === 'resize')
          api.pubsub.publish({
            topic: PLURID_PUBSUB_TOPIC.CONFIGURATION,
            data: { elements: { plane: { resizable: true } } },
          });
        api.pubsub.publish({ topic: PLURID_PUBSUB_TOPIC.SPACE_GRAB, data: { on: false } });
        api.selection.set([node.planeID]);
        setActivePane(target.paneID);
      },
      arrange: (axis) => {
        const api = engine.current;
        if (!api) return;
        api.selection.set(
          flattenTree(api.tree.get())
            .filter((node) => node.show)
            .map((node) => node.planeID),
        );
        api.selection.align(axis === 'x' ? 'top' : 'left');
        api.selection.distribute(axis);
        api.selection.clear();
        frameWorkspace(engine, surface);
      },
      arrangementHistory: () => {
        const history = engine.current?.history.get();
        return { canUndo: !!history?.canUndo, canRedo: !!history?.canRedo };
      },
      isDocked: () => !!engine.current?.camera.docked(),
      hasRepeatedPreviews: () =>
        !!engine.current &&
        repeatedPreviews(
          activeWorkspace(),
          engine.current.tree.get(),
          getState().activePane,
          getState().bootstrap.platform,
        ).length > 0,
      transformTool: () => {
        const mode = engine.current?.getSnapshot().configuration.space.transformMode;
        return mode === 'ROTATION'
          ? 'rotate'
          : mode === 'SCALE'
            ? 'scale'
            : mode === 'TRANSLATION'
              ? 'translate'
              : null;
      },
      setTransformTool: (tool) =>
        engine.current?.pubsub.publish({
          topic: PLURID_PUBSUB_TOPIC.CONFIGURATION,
          data: {
            space: {
              transformMode:
                tool === 'rotate'
                  ? 'ROTATION'
                  : tool === 'scale'
                    ? 'SCALE'
                    : tool === 'translate'
                      ? 'TRANSLATION'
                      : 'ALL',
            },
          },
        }),
      selectForDrag: (id) => {
        const api = engine.current;
        const node = api && flattenTree(api.tree.get()).find((item) => hostID(item) === id);
        if (api && node && !api.selection.get().includes(node.planeID))
          api.selection.set([node.planeID]);
      },
      subscribeEngine: (listener) => engine.current?.store.subscribe(listener) ?? (() => {}),
      whenAtRest: (signal) => whenWorkspaceAtRest(engine, signal),
      tourStage() {
        const isOpen = (id: string) => activeWorkspace().panes.some((pane) => pane.id === id);
        const api = engine.current;
        if (!hasAnchorCamera(api)) return workspaceStage(controller, isOpen);
        // the engine names a plane by its route: the one showing the pane now
        return pluridStage(api, {
          isOpen,
          routeOf(id) {
            const live = engine.current;
            if (!live) return undefined;
            return flattenTree(live.tree.get()).find((item) => hostID(item) === id)?.route;
          },
        });
      },
      undo: () => {
        if (engine.current) cancelWorkspaceFraming(engine.current);
        engine.current?.history.undo();
        if (engine.current) {
          reconcilePanes(flattenTree(engine.current.tree.get()).map(hostID));
          restoreTiling(engine.current.tree.get());
        }
      },
      redo: () => {
        if (engine.current) cancelWorkspaceFraming(engine.current);
        engine.current?.history.redo();
        if (engine.current) {
          reconcilePanes(flattenTree(engine.current.tree.get()).map(hostID));
          restoreTiling(engine.current.tree.get());
        }
      },
    }),
    [engine, readyRef, surface, registerContent, waitForPlanes],
  );
  return controller;
}
