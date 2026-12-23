import { tr } from '@/domain/language/text';
import { openInApp } from '@/renderer/state/recent-files';
import {
  memo,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { WorkspaceContext } from '@/renderer/workspace/context';
import {
  effectiveWindowLook,
  effectiveWindowSettings,
  effectiveWindowUI,
} from '@/renderer/state/effective-ui';
import type { FileEntry, Resource } from '@/domain/contracts';
import { Empty, ErrorBoundary, IconButton, Loading } from '@/renderer/ui/primitives';
import {
  activeWorkspace,
  getState,
  quickPreview,
  report,
  useViewer,
  updatePane,
} from '@/renderer/state/store';
import { useCommands } from '@/renderer/commands/context';
import { quickPreviewSource, shownPreviewSource } from '@/renderer/commands/registry';
import { PreviewCommandList, PreviewFrameContext, usePreviewControlsSlot } from './controls';
import type { PreviewFileTool, PreviewFrame } from './controls';
import { HeldPreviewHiddenContext } from './held-context';
import type {
  AttachmentSave,
  PreviewCommand,
  PreviewContext,
  PreviewModule,
  PreviewToolbarSet,
} from './contracts';
import { usePreviewSelection } from './PreviewSelection';
import { previewState } from './state';
import { choosePreview } from './registry';
import {
  FolderAccessButton,
  needsFolderAccess,
} from '@/renderer/ui/permissions/FolderAccessButton';
import {
  sameSourceVersion,
  sourceVersion,
  type EvidenceNavigation,
  type SourceVersion,
} from '@/domain/files/inspection';
import { parentPath } from '@/domain/workspaces/planes';
import { editingPlane } from '@/renderer/editing/planes';
import { researchServices } from './research-services';
import { useResource } from './useResource';
import { PreviewRecovery } from './PreviewRecovery';
import { documentServices } from './document-cache';
import { PreviewFileInfo } from './PreviewFileInfo';
import { rotatedCopyRequest } from './rotation';
import { rotatableImage, transformableImage } from '@/domain/operations/image-conversions';
import { optimizable } from '@/domain/operations/optimization';
import { editableMedia } from '@/domain/operations/transforms';
import { kindLabel } from '@/domain/files/entries';
import { notDownloadedCode } from '@/domain/files/downloads';
import { NotDownloaded } from './NotDownloaded';
import { pictureShortcuts } from '@/domain/preferences/shortcuts';
import { saveAttachments } from './attachments';
import { loadedPreviewModule, preloadPreviewModule } from './module-loading';
import { useDarkPages } from './dark-pages';

const components = new Map<string, ReturnType<typeof lazy<React.ComponentType<PreviewContext>>>>();
/** One stable component per module. Once its code has loaded, the loader settles in the same call,
 * so React renders it without suspending (`module-loading.ts` says why that matters). */
function componentFor(module: PreviewModule) {
  let component = components.get(module.id);
  if (!component) {
    component = lazy(() => {
      const ready = loadedPreviewModule(module);
      if (!ready) return preloadPreviewModule(module).then((value) => ({ default: value }));
      const settled = {
        then: (resolve: (value: { default: React.ComponentType<PreviewContext> }) => void) =>
          resolve({ default: ready }),
      };
      return settled as unknown as Promise<{ default: React.ComponentType<PreviewContext> }>;
    });
    components.set(module.id, component);
  }
  return component;
}
/** While a format's code loads: "Loading PDF…", by the file's kind. */
function loadingLabel(entry: FileEntry): string {
  const kind = kindLabel(entry);
  return kind === 'File' ? tr('Loading…') : tr('Loading {kind}…', { kind });
}
/** Any file's bytes, which the host shows in place of its module with Show as Hex. */
const hexModule: PreviewModule = {
  id: 'hex',
  label: tr('Hex'),
  formats: [],
  detect: () => 0,
  load: () => import('./modules/HexPreview'),
};
/** Show as Hex, which a footer of the caller's own may offer, as Quick Preview's offers the way
 * back. */
export interface HexToggle {
  shown: boolean;
  toggle(): void;
}
const services: PreviewContext['services'] = {
  htmlPreview: (id, message) => window.viewer.htmlPreview(id, message),
  htmlPreviewClose: (id) => window.viewer.htmlPreviewClose(id),
  thumbnail: (file, size) => window.viewer.thumbnail(file, size),
  document: (id, request) => window.viewer.document(id, request),
  cancelDocument: (id, requestID) => window.viewer.cancelDocument(id, requestID),
  ...researchServices,
  archive: (id) => window.viewer.archive(id),
  archiveEntry: (id, name) => window.viewer.archiveEntry(id, name),
  sqlite: (id, request) => window.viewer.sqlite(id, request),
  rendition: (id, request) => window.viewer.imageRendition(id, request),
  videoRendition: (id, requestID) => window.viewer.videoRendition(id, requestID),
  officeLayout: (id, request) => window.viewer.officeLayout(id, request),
  inspectPostscript: (id, requestID) => window.viewer.inspectPostscript(id, requestID),
  postscriptStatus: () => window.viewer.postscriptStatus(),
  renderPostscript: (id, requestID) => window.viewer.renderPostscript(id, requestID),
  officeImage: (id, part, requestID) => window.viewer.officeImage(id, part, requestID),
  imageCodes: (id, requestID) => window.viewer.imageCodes(id, requestID),
};
export const PreviewHost = memo(function PreviewHost({
  path,
  evidence,
  reference,
  active = true,
  interactive = true,
  resource: supplied,
  paneID,
  quick = false,
  within,
  editable = false,
  renderFooter,
  comparison,
}: {
  comparison?: NonNullable<PreviewContext['state']>;
  path?: string;
  evidence?: EvidenceNavigation;
  reference?: PreviewContext['reference'];
  active?: boolean;
  interactive?: boolean;
  resource?: Resource;
  /** The preview plane it fills. */
  paneID?: string;
  /** Quick Preview, whose title bar holds the format's tools. */
  quick?: boolean;
  /** The folder plane it stands in, as its Columns or Gallery preview. */
  within?: string;
  /** A workspace preview plane, whose text may be edited where it is. */
  editable?: boolean;
  /** A footer of the caller's own. `details` are the facts the preview's toolbar gave it, such as
   * an image's dimensions. */
  renderFooter?(
    resource: Resource,
    module: PreviewModule,
    hex?: HexToggle,
    details?: readonly string[],
  ): ReactNode;
}) {
  const [retry, setRetry] = useState(0);
  const [activated, setActivated] = useState(active);
  const {
    resource,
    signal,
    error,
    code: errorCode,
    cancel,
  } = useResource(path, supplied, activated, retry);
  const [subscriber] = useState(() => `preview:${paneID || crypto.randomUUID()}`);
  const registry = useCommands();
  // Quick Preview's next file loads out of sight: its tools and commands wait with it
  const waiting = useContext(HeldPreviewHiddenContext);
  const slot = usePreviewControlsSlot(quick ? quickPreviewSource : paneID);
  const [offstage] = useState(() => document.createElement('div'));
  const header = quick && (waiting || !slot) ? offstage : slot;
  const workspace = useContext(WorkspaceContext);
  const openRelated = useMemo(
    () =>
      paneID && workspace
        ? (file: string, referenceKey?: string, match?: { paper: FileEntry; library: FileEntry }) =>
            void workspace
              .openPath(file, { paneID, linked: true, activate: true, referenceKey, match })
              .catch(report)
        : undefined,
    [paneID, workspace],
  );
  useEffect(() => {
    if (active) setActivated(true);
  }, [active]);
  const entry = resource?.entry;
  // A toolbar's facts, such as an image's dimensions, shown in the footer, for this resource only.
  const [details, setDetails] = useState<{
    resourceID?: string;
    values: Record<string, readonly string[]>;
  }>({ values: {} });
  const detailResourceID = resource?.id;
  const registerDetails = useCallback(
    (id: string, values: readonly string[]) => {
      setDetails((previous) => ({
        resourceID: detailResourceID,
        values: {
          ...(previous.resourceID === detailResourceID ? previous.values : {}),
          [id]: values,
        },
      }));
      return () =>
        setDetails((previous) => {
          if (previous.resourceID !== detailResourceID) return previous;
          const remaining = { ...previous.values };
          delete remaining[id];
          return { resourceID: detailResourceID, values: remaining };
        });
    },
    [detailResourceID],
  );
  const [previewCommands] = useState(() => new PreviewCommandList());
  const {
    host: selectionHost,
    selections,
    commands: selectionCommands,
    dialog: selectionDialog,
  } = usePreviewSelection(
    resource,
    signal,
    !!paneID &&
      active &&
      interactive &&
      !comparison &&
      !supplied &&
      typeof window.viewer?.observeRegion === 'function',
  );
  useEffect(
    () => (selectionCommands.length ? previewCommands.add(selectionCommands) : undefined),
    [previewCommands, selectionCommands],
  );
  /** Runs a file command on the previewed file alone, in the plane it is seen from. */
  const invokeFile = useCallback(
    (id: string) => {
      if (!entry) return;
      const owner = paneID || within || getState().quickPreview?.paneID || getState().activePane;
      const invocation = {
        paneID: owner,
        context: {
          scope: 'preview' as const,
          workspaceID: activeWorkspace().id,
          paneID: owner,
          path: entry.path,
          selection: [entry],
          jobs: getState().jobs,
          clipboard: getState().clipboard,
        },
      };
      quickPreview(null);
      void registry.invoke(id, invocation).catch(report);
    },
    [entry, paneID, within, registry],
  );
  const ownFile = !comparison && !supplied;
  // what the file's own tools are, for the "…" of a toolbar that shows none of them
  const fileTools = useMemo<readonly PreviewFileTool[]>(() => {
    if (!entry || !ownFile) return [];
    const tool = (id: string, label: string) => ({ id, label, run: () => invokeFile(id) });
    return [
      ...(optimizable(entry) ? [tool('optimize-files', tr('Optimize…'))] : []),
      ...(transformableImage(entry) ? [tool('image-tools', tr('Image Tools…'))] : []),
      ...(entry.extension.toLowerCase() === 'pdf' ? [tool('pdf-tools', 'PDF Tools…')] : []),
    ];
  }, [entry, ownFile, invokeFile]);
  const frame = useMemo<PreviewFrame>(
    () => ({ details: registerDetails, commands: previewCommands, fileTools, selections }),
    [registerDetails, previewCommands, fileTools, selections],
  );
  const owner = useViewer((state) => state.saved.activeWorkspace);
  const scopedServices = useMemo(
    () => (resource ? documentServices(services, owner, resource, signal) : services),
    [owner, resource, signal],
  );
  // A PREVIEW PLANE FOLLOWS ITS FILE: saved in another app, it shows the new version.
  // Its folder is watched; a change there is the file's only when the file's version changed.
  const seen = useRef<SourceVersion | undefined>(undefined);
  // the file as it is now, for the footer: a save changes its size after the preview opened
  const [current, setCurrent] = useState<FileEntry | undefined>(undefined);
  const [sourceIssue, setSourceIssue] = useState<{ path: string; detail: string }>();
  const [recheck, setRecheck] = useState(0);
  const absent = errorCode === notDownloadedCode;
  useEffect(() => {
    seen.current = entry ? sourceVersion(entry) : undefined;
    setCurrent(undefined);
    setSourceIssue(undefined);
  }, [entry]);
  useEffect(() => {
    if (!path || supplied || !activated) return;
    const folder = parentPath(path);
    void window.viewer.watch(folder, subscriber).catch(() => {});
    let live = true;
    let checking = false,
      again = false;
    const check = async (): Promise<void> => {
      const latest = await window.viewer.stat(path);
      if (!live) return;
      setSourceIssue(undefined);
      // downloaded by another app, or by Download Now in the folder
      if (absent && !latest.notDownloaded) return setRetry((value) => value + 1);
      const version = sourceVersion(latest);
      if (!seen.current || sameSourceVersion(version, seen.current)) return;
      seen.current = version;
      // a link's own entry is not its file's
      if (latest.kind === 'file') setCurrent(latest);
      // a text plane reads it again in place, and an edited one asks before losing edits
      const plane = paneID ? editingPlane(paneID) : undefined;
      if (plane?.changedOnDisk) plane.changedOnDisk();
      else setRetry((value) => value + 1);
    };
    const changed = () => {
      if (checking) {
        again = true;
        return;
      }
      checking = true;
      const run = (): Promise<void> =>
        check()
          .catch(() => {
            if (live)
              setSourceIssue({
                path,
                detail: tr('The file moved, or the disk it’s on isn’t connected.'),
              });
          })
          .then(() => {
            if (!again || !live) return;
            again = false;
            return run();
          });
      void run().finally(() => {
        checking = false;
      });
    };
    const off = window.viewer.onEvent((event) => {
      if (event.type === 'folder-changed' && event.path === folder) changed();
    });
    window.addEventListener('focus', changed);
    if (recheck) changed();
    return () => {
      live = false;
      off();
      window.removeEventListener('focus', changed);
      void window.viewer.unwatch(subscriber).catch(() => {});
    };
  }, [paneID, path, supplied, activated, subscriber, recheck, absent]);
  const viewState = useMemo(
    () => comparison ?? previewState(paneID || path || supplied?.id || 'temporary', entry),
    [comparison, paneID, path, supplied?.id, entry],
  );
  const limits = useViewer((state) => state.settings.settings.previews);
  const fontSize = useViewer((state) => effectiveWindowSettings(state).previews.textFontSize);
  // a picture's keys, as the person set them, or left to a binding of their own (shortcuts.ts)
  const windowSettings = useViewer(effectiveWindowSettings);
  const shortcuts = useMemo(() => pictureShortcuts(windowSettings), [windowSettings]);
  const editing = useMemo(
    () => (editable && paneID && !supplied ? { paneID } : undefined),
    [editable, paneID, supplied],
  );
  const look = useViewer(effectiveWindowLook);
  const pages = useDarkPages();
  // every preview shows a format's main tools, unless the person wants every one
  const formatTools = useViewer(
    (state) => effectiveWindowUI(state).space.headerControls.formatTools,
  );
  const toolbar: PreviewToolbarSet = formatTools ? 'all' : 'essential';
  useEffect(
    () =>
      window.viewer.onEvent((event) => {
        if (event.type !== 'file-access') return;
        const file = path || supplied?.entry.path;
        const within =
          file &&
          (file === event.path ||
            file.startsWith(event.path.endsWith('/') ? event.path : event.path + '/'));
        if (!within && !event.resources?.includes(resource?.id || supplied?.id || '')) return;
        // Dispose decoded bytes, media and GPU state as soon as access stops. The
        // completion event can retry the owned path after an unsuccessful eject.
        if (supplied) cancel(tr('This preview is no longer available.'));
        else {
          cancel();
          setRetry((value) => value + 1);
        }
      }),
    [path, supplied, resource?.id, cancel],
  );
  // A module and the views inside it register commands here: one registry source holds them
  // all, with the host's own Show as Hex.
  const registered = useRef(new Set<readonly PreviewCommand[]>());
  const [hexFor, setHexFor] = useState<string>();
  const [hexAllowedFor, setHexAllowedFor] = useState<string>();
  const hexShown = !!resource && hexFor === resource.id;
  // A non-directory `.key` file may be a PEM or DER private key; hold Show as Hex until
  // EmbeddedPreview confirms a Keynote archive.
  const defersHex =
    !!resource &&
    !resource.entry.directory &&
    resource.entry.extension.toLowerCase() === 'key' &&
    choosePreview(resource.entry).id === 'embedded';
  const offersHex =
    !!resource &&
    (hexShown ||
      (choosePreview(resource.entry).hex !== 'own' &&
        (!defersHex || hexAllowedFor === resource.id)));
  const resourceID = resource?.id;
  const toggleHex = useCallback(
    () => setHexFor((current) => (current === resourceID ? undefined : resourceID)),
    [resourceID],
  );
  const allowHex = useCallback(() => {
    if (resourceID) setHexAllowedFor(resourceID);
  }, [resourceID]);
  const hostCommands = useMemo<readonly PreviewCommand[]>(
    () =>
      offersHex
        ? [
            {
              id: 'hex',
              label: () => (hexShown ? tr('Show Preview') : tr('Show as Hex')),
              aliases: ['hex', 'bytes'],
              run: toggleHex,
            },
          ]
        : [],
    [offersHex, hexShown, toggleHex],
  );
  useEffect(
    () => (hostCommands.length ? previewCommands.add(hostCommands) : undefined),
    [previewCommands, hostCommands],
  );
  const commandSource = quick
    ? quickPreviewSource
    : paneID
      ? `preview:${paneID}`
      : within
        ? shownPreviewSource(within)
        : undefined;
  const commands = useMemo<PreviewContext['commands']>(
    () =>
      !commandSource || !resource
        ? undefined
        : {
            header,
            register: (definitions) => {
              registered.current.add(definitions);
              if (!waiting) registry.touch(commandSource);
              return () => {
                registered.current.delete(definitions);
                if (!waiting) registry.touch(commandSource);
              };
            },
          },
    [commandSource, resource, header, registry, waiting],
  );
  useEffect(() => {
    if (!commandSource || !resource || waiting) return;
    const file = resource.entry.path;
    /** Whether the person still sees this file where the command was offered. */
    const inView = () => {
      const quickNow = getState().quickPreview;
      if (quick) return quickNow?.paths[quickNow.index] === file;
      return activeWorkspace().panes.some((pane) =>
        paneID ? pane.id === paneID && pane.path === file : pane.id === within,
      );
    };
    return registry.register(commandSource, {
      context: () => ({
        scope: 'preview',
        workspaceID: activeWorkspace().id,
        paneID: paneID ?? within ?? getState().quickPreview?.paneID,
        path: resource.entry.path,
        resourceID: resource.id,
        selection: [],
        // what this plane's file tools act on: the plane's own file, never borrowed elsewhere
        subject: resource.entry,
        jobs: getState().jobs,
        clipboard: getState().clipboard,
      }),
      definitions: () =>
        [...[...registered.current].flat(), ...hostCommands, ...selectionCommands].map(
          (command) => ({
            ...command,
            id: `preview.${command.id}`,
            group: 'Preview',
            icon: command.icon ?? 'eye',
            // given its bytes, a preview's own tools work on those, wherever the file is
            servers: !!supplied,
            when: (context) =>
              ['window', 'preview'].includes(context.scope) &&
              command.available !== false &&
              active,
          }),
        ),
      valid: (invocation) => !signal.aborted && invocation.resourceID === resource.id && inView(),
    });
  }, [
    commandSource,
    paneID,
    quick,
    within,
    waiting,
    resource,
    registry,
    signal,
    active,
    hostCommands,
    selectionCommands,
    supplied,
  ]);
  // stable, so a message's commands are not registered again on every render
  const message = supplied || comparison ? undefined : resource?.entry;
  const saveMessageAttachments = useMemo(
    () => (message ? (request: AttachmentSave) => saveAttachments(message, request) : undefined),
    [message],
  );
  const locate =
    !comparison && !supplied && (paneID || workspace)
      ? async (target: FileEntry) => {
          // A dirty editor stays attached to its original draft. A located copy opens
          // separately; Save As remains the person's explicit choice.
          if (paneID && !editingPlane(paneID)?.dirty())
            updatePane(paneID, { path: target.path, evidence: undefined });
          else if (workspace) {
            await workspace.openPath(target.path, { paneID, linked: true, another: true });
            quickPreview(null);
          }
        }
      : undefined;
  if (absent && path)
    return <NotDownloaded path={path} onDownloaded={() => setRetry((value) => value + 1)} />;
  if (error)
    return (
      <Empty icon="warning" title={tr('Can’t show this file')} detail={error}>
        {/* one row of actions, as every failure shows them */}
        <div className="empty-actions">
          {!supplied && path && (
            <PreviewRecovery
              path={path}
              inline
              retry={() => setRetry((value) => value + 1)}
              locate={locate}
            />
          )}
          {path && (
            <button onClick={() => void openInApp(path).catch(report)}>
              {tr('Open in Default App')}
            </button>
          )}
          {path && needsFolderAccess(errorCode) && (
            <FolderAccessButton
              folder={path.replace(/[/\\][^/\\]+$/, '') || '/'}
              onGranted={() => setRetry((value) => value + 1)}
            />
          )}
        </div>
      </Empty>
    );
  if (!resource) return <Loading label={tr('Opening preview…')} />;
  if (!activated)
    return (
      <Empty
        icon="eye"
        title={tr('Preview paused')}
        detail={tr('Bring this plane into view to load its preview.')}
      />
    );
  const module = choosePreview(resource.entry);
  const Viewer = componentFor(hexShown ? hexModule : module);
  const hex = offersHex ? { shown: hexShown, toggle: toggleHex } : undefined;
  const facts = details.resourceID === resource.id ? Object.values(details.values).flat() : [];
  return (
    <div className="preview-host" data-preview-module={module.id}>
      {path && sourceIssue?.path === path && (
        <PreviewRecovery
          path={path}
          entry={resource.entry}
          detail={sourceIssue.detail}
          retry={() => setRecheck((value) => value + 1)}
          locate={locate}
        />
      )}
      <PreviewFrameContext value={frame}>
        <div className="preview-body" ref={selectionHost}>
          <ErrorBoundary key={`${resource.id}:${hexShown}`}>
            <Suspense fallback={<Loading label={loadingLabel(resource.entry)} />}>
              <Viewer
                key={resource.id}
                resource={resource}
                evidence={
                  evidence && sameSourceVersion(sourceVersion(resource.entry), evidence.version)
                    ? evidence
                    : undefined
                }
                active={active}
                interactive={interactive}
                signal={signal}
                services={scopedServices}
                look={look}
                pages={pages}
                toolbar={toolbar}
                turnsPages={!!paneID && !supplied}
                commands={commands}
                state={viewState}
                limits={limits}
                reading={{ fontSize }}
                shortcuts={shortcuts}
                openRelated={openRelated}
                openEvidence={
                  paneID && workspace && editable && !supplied && !comparison
                    ? (target) => void workspace.openEvidence(target, paneID).catch(report)
                    : undefined
                }
                reference={reference}
                relationships={
                  paneID && !supplied && !comparison && editable
                    ? window.viewer.relationships
                    : undefined
                }
                editing={editing}
                optimize={ownFile ? () => invokeFile('optimize-files') : undefined}
                editPDF={ownFile ? () => invokeFile('pdf-tools') : undefined}
                editImage={ownFile ? () => invokeFile('image-tools') : undefined}
                rotatedCopy={
                  !comparison && !supplied && rotatableImage(resource.entry)
                    ? (turn) =>
                        void window.viewer
                          .operate(rotatedCopyRequest(current ?? resource.entry, turn))
                          .catch(report)
                    : undefined
                }
                editMedia={
                  !comparison && !supplied && workspace && editableMedia(resource.entry)
                    ? () =>
                        void workspace
                          .openMedia(
                            [resource.entry.path],
                            paneID || getState().quickPreview?.paneID || getState().activePane,
                          )
                          .then(() => quickPreview(null))
                          .catch(report)
                    : undefined
                }
                retry={() => setRetry((value) => value + 1)}
                showHex={() => setHexFor(resource.id)}
                allowHex={allowHex}
                openInApp={
                  !supplied ? () => void openInApp(resource.entry.path).catch(report) : undefined
                }
                saveAttachments={saveMessageAttachments}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      </PreviewFrameContext>
      {selectionDialog}
      {renderFooter ? (
        renderFooter(resource, hexShown ? hexModule : module, hex, facts)
      ) : (
        <footer className="preview-info">
          <PreviewFileInfo
            entry={current ?? resource.entry}
            // the file's own kind, as the Kind column names it, not the module that shows it
            kind={hexShown ? hexModule.label : kindLabel(current ?? resource.entry)}
            details={facts}
            // a plane's header names its file; the preview beside a folder's rows names its own
            named={!paneID}
          />
          {!supplied && (
            <IconButton
              icon="external"
              label={tr('Open file in default app')}
              onClick={() => {
                void openInApp(resource.entry.path).catch(report);
              }}
            />
          )}
        </footer>
      )}
    </div>
  );
});
