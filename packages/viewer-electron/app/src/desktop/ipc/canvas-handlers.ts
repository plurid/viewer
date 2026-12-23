import { realpath } from 'node:fs/promises';
import path from 'node:path';
import type { BrowserWindow } from 'electron';
import { canvasResultName } from '@/domain/canvases/results';
import { reconstructionCredentialID } from '@/domain/canvases/reconstruction';
import type { DesktopEvent } from '@/domain/contracts';
import { tr } from '@/domain/language/text';
import { validateReconstructedGLB } from '@/desktop/canvases/glb';
import { modelCanvasHTML } from '@/desktop/canvases/model-app';
import type { Reconstructions } from '@/desktop/canvases/reconstruction';
import type { Canvases } from '@/desktop/canvases/service';
import { containsPath } from '@/desktop/files/containment';
import type { FileServices } from '@/desktop/files/file-services';
import type { Credentials } from '@/desktop/models/providers';
import type { DialogAccess } from '@/desktop/native/dialogs';
import { saveOnce } from '@/desktop/native/dialogs';
import type { SettingsService } from '@/desktop/preferences/settings';
import type { WebPreviews } from '@/desktop/previews/web/service';
import type { ApiHandlers } from './schemas';

type CanvasHandlers = Pick<
  ApiHandlers,
  'canvas' | 'canvasLibrary' | 'reconstruction' | 'reconstructionKey'
>;
interface CanvasPorts {
  canvases: Canvases;
  reconstructions: Pick<Reconstructions, 'handle'>;
  credentials: Pick<Credentials, 'set'>;
  settings: Pick<SettingsService, 'announce'>;
  files: Pick<FileServices, 'inspect'>;
  webPreviews: Pick<WebPreviews, 'openCanvas'>;
  fileAccess: DialogAccess;
  /** Viewer's private data, which no canvas may read. */
  dataPath: string;
  window(owner: number): BrowserWindow | undefined;
  chooseFolder(owner: number, defaultPath: string): Promise<string | null>;
  emit(event: DesktopEvent): void;
}

/** A conversation's canvases, their library, and the 3D models made for them. */
export function createCanvasHandlers(ports: CanvasPorts): CanvasHandlers {
  return {
    reconstructionKey: async ([key]) => {
      await ports.credentials.set(reconstructionCredentialID, key);
      ports.settings.announce();
    },
    reconstruction: ([request], owner) => ports.reconstructions.handle(owner, request),
    canvasLibrary: async ([request], owner) => {
      const document =
        request.kind === 'configure'
          ? await ports.canvases.configure(
              owner,
              request.id,
              request.revision,
              request.title,
              request.enabled,
            )
          : undefined;
      return { ...(await ports.canvases.library(owner)), document };
    },
    canvas: async ([request], owner) => {
      let document = await ports.canvases.read(owner, request.id);
      if (request.kind === 'register-actions')
        return {
          document: await ports.canvases.registerActions(
            owner,
            request.id,
            request.revision,
            request.frameID,
            request.actions,
          ),
        };
      if (request.kind === 'detach-actions')
        ports.canvases.actions.detach(owner, request.id, request.frameID);
      if (request.kind === 'cancel-action') ports.canvases.actions.cancel(request.id);
      if (request.kind === 'complete-action')
        ports.canvases.actions.complete(
          owner,
          request.id,
          request.frameID,
          request.runID,
          request.output,
          request.error,
        );
      if (request.kind === 'invoke-action')
        return ports.canvases.invoke(
          owner,
          request.id,
          request.revision,
          request.stateRevision,
          request.action,
          request.input,
          'You',
          new AbortController().signal,
        );
      if (request.kind === 'observe')
        return {
          document: await ports.canvases.observe(owner, request.id, request.revision, {
            status: request.status,
            message: request.message,
          }),
        };
      if (request.kind === 'refresh-source') {
        const source = document.sources.find((item) => item.id === request.sourceID);
        if (!source?.path)
          throw new Error(
            'This is a portable snapshot. Attach the original file in Chat to use a current source.',
          );
        await ports.fileAccess.require([source.path]);
        const file = await realpath(source.path);
        if (containsPath(await realpath(ports.dataPath), file))
          throw new Error('Viewer private data cannot be a canvas source.');
        await ports.fileAccess.require([file]);
        const inspection = await ports.files.inspect(file, true, false);
        await ports.canvases.source(owner, document.id, request.revision, inspection, source.id);
        document = await ports.canvases.read(owner, document.id);
      }
      if (request.kind === 'save-result') {
        const saved = await ports.canvases.saveResult(
          owner,
          document.id,
          request.revision,
          request.stateRevision,
          request.result,
          () =>
            saveOnce(ports.fileAccess, ports.window(owner), {
              title: tr('Save canvas result as a new file'),
              defaultPath: path.join(document.path, canvasResultName(request.result)),
            }),
        );
        if (saved) ports.emit({ type: 'folder-changed', path: path.dirname(saved) });
        return { document: await ports.canvases.read(owner, document.id), saved };
      }
      if (request.kind === 'attach') {
        await ports.fileAccess.require([request.path]);
        const file = await realpath(request.path);
        if (containsPath(await realpath(ports.dataPath), file))
          throw new Error('Viewer private data cannot be attached to a canvas.');
        await ports.fileAccess.require([file]);
        await ports.canvases.attachFile(owner, document.id, file);
        document = await ports.canvases.read(owner, document.id);
      }
      if (request.kind === 'model') {
        const asset = document.assets.find(
          (item) => item.id === request.assetID && /\.glb$/i.test(item.name),
        );
        if (!asset) throw new Error('Choose an attached GLB model.');
        validateReconstructedGLB(await ports.canvases.assetBytes(asset));
        document = await ports.canvases.write(
          owner,
          document.id,
          request.revision,
          tr('Object studio'),
          modelCanvasHTML(asset.id),
          { ...document.defaults, modelLight: 1, modelWire: false, modelBackground: '#20242c' },
        );
      }
      if (request.kind === 'preview' && document.enabled === false)
        throw new Error('Enable this tool before running it.');
      if (request.kind === 'preview')
        return {
          document,
          preview: await ports.webPreviews.openCanvas(
            owner,
            'canvas:' + request.id,
            await ports.canvases.files(document),
          ),
        };
      if (request.kind === 'state')
        document = await ports.canvases.state(
          owner,
          request.id,
          request.revision,
          request.contentRevision,
          request.patch,
        );
      if (request.kind === 'undo')
        document = await ports.canvases.undo(owner, request.id, request.revision);
      if (request.kind === 'apply')
        document = await ports.canvases.apply(owner, request.id, request.revision);
      if (request.kind === 'export') {
        const folder = await ports.chooseFolder(owner, document.path);
        if (folder)
          return { document, exported: await ports.canvases.export(owner, request.id, folder) };
      }
      return { document };
    },
  };
}
