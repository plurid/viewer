import { shell } from 'electron';
import type { DiagnosticErrorFields } from '@/domain/diagnostics/failure';
import { Codes } from '@/desktop/barcodes/codes';
import { unavailableCodeDetector, visionCodeDetector } from '@/desktop/barcodes/detector';
import type { FileServices } from '@/desktop/files/file-services';
import { assetPath, processorFolder } from '@/desktop/native/assets';
import { imageDecoder } from '@/desktop/native/quick-look-render';
import { guardTestTrash } from '@/desktop/native/test-removal-policy';
import type { ImageTools } from '@/desktop/transforms/image-tools';
import { DerivedPreviews, rawDecoder } from './derived';
import { officeDecoder } from './office-renderer';
import { officeRuntimeName } from './office-runtime-manifest';
import { Ghostscript } from './postscript-renderer';
import { Resources } from './resources';
import { Thumbnails } from './thumbnails';
import { serverThumbnailPlan } from '@/desktop/remote/thumbnails';
import { videoDecoder } from './video-rendition';

/** Thumbnails and small renditions at the same time. */
const imageHelpers = 3;
const imageCacheBytes = 64 * 1024 * 1024;
const renditionTimeoutMs = 12000;

interface PreviewPorts {
  access(files: readonly string[]): Promise<void>;
  imageTools: ImageTools;
  sqlite: FileServices['sqlite'];
  diagnose(detail: string, fields?: DiagnosticErrorFields): void;
  diagnoseFailure(error: unknown): void;
}
export interface DesktopPreviews {
  /** Pictures as the previews show them, behind their access check. */
  images: DerivedPreviews;
  thumbnails: Thumbnails;
  codes: Codes;
  resources: Resources;
}

/** The decoders and helpers behind every preview, and the resources that lease their results. */
export function createDesktopPreviews(ports: PreviewPorts): DesktopPreviews {
  const { access, imageTools } = ports;
  const raw = rawDecoder(assetPath(`viewer-raw-v3-darwin-${process.arch}`, 'viewer-raw'));
  const video = videoDecoder(assetPath(processorFolder));
  const derived = new DerivedPreviews(access, (source, mode, signal) =>
    mode === 'video' ? video(source, mode, signal) : raw(source, mode, signal),
  );
  const images = new DerivedPreviews(
    access,
    imageDecoder(
      assetPath('viewer-image-preview'),
      assetPath(processorFolder, 'ffmpeg'),
      (bytes, size, signal) => imageTools.svgPreview(bytes, size, signal),
    ),
    imageCacheBytes,
    imageHelpers,
  );
  const thumbnails = new Thumbnails(derived, images, (bytes, size, signal) =>
    // a server's picture has no file on this Mac: it is made from its bytes
    imageTools.transform(bytes, serverThumbnailPlan(size), signal),
  );
  const codes = new Codes({
    detect:
      process.platform === 'darwin'
        ? visionCodeDetector(assetPath('viewer-barcodes'))
        : unavailableCodeDetector,
    // the picture a preview shows, at most 4096 pixels on a side, behind its access check
    picture: async (file, signal) => {
      const lease = await images.read(file, 'image', signal, 4096);
      return { data: lease.value.data, release: lease.release };
    },
  });
  const office = new DerivedPreviews(access, officeDecoder(assetPath(officeRuntimeName)));
  const ghostscript = new Ghostscript({
    store: () => !!process.mas,
    trash: guardTestTrash((file: string) => shell.trashItem(file)),
    diagnose: ports.diagnose,
  });
  const postscript = new DerivedPreviews(access, ghostscript.decode);
  const resources = new Resources(
    access,
    undefined,
    renditionTimeoutMs,
    derived,
    images,
    office,
    ports.sqlite,
    { renderer: ghostscript, cache: postscript },
    ports.diagnoseFailure,
  );
  return { images, thumbnails, codes, resources };
}
