import type { ImageTransform } from '@/domain/operations/transforms';
import type { WorkerBackend } from '@/desktop/workers/utility-client';
import type { ImageInspection } from './image';
import {
  imageInspectionProcess,
  imageProcess,
  layoutImageProcess,
  svgPreviewProcess,
} from './image-process';
import type { LayoutImaging } from './layout-image';

/** The image utility process, with where its worker and processors are already settled. */
export interface ImageTools {
  /** The folder of the bundled processors. */
  readonly processors: string;
  transform(bytes: Buffer, plan: ImageTransform, signal: AbortSignal): Promise<Buffer>;
  inspect(bytes: Buffer, signal: AbortSignal): Promise<ImageInspection>;
  svgPreview(bytes: Buffer, size: number, signal: AbortSignal): Promise<Buffer>;
  layout(): LayoutImaging;
}

export function createImageTools(
  worker: string,
  processors: string,
  backend?: WorkerBackend,
): ImageTools {
  return {
    processors,
    transform: (bytes, plan, signal) =>
      imageProcess(worker, processors, bytes, plan, signal, backend),
    inspect: (bytes, signal) => imageInspectionProcess(worker, processors, bytes, signal, backend),
    svgPreview: (bytes, size, signal) =>
      svgPreviewProcess(worker, processors, bytes, size, signal, backend),
    layout: () => layoutImageProcess(worker, processors, backend),
  };
}
