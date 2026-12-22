import { sourceVersion } from '@/domain/files/inspection';
import type { ArchiveFormat } from '@/domain/operations/archives';
import type { DiskImageFormat } from '@/domain/operations/disk-images';
import { withAgentDispatch } from '@/renderer/app/agent-dispatch';
import type { CommandContext } from './registry';

interface DialogOperation {
  kind: 'rename' | 'copy' | 'move' | 'trash' | 'mkdir' | 'mkfile' | 'disk-image' | 'compress';
  name?: string;
  destination?: string;
  imageFormat?: DiskImageFormat;
  archiveFormat?: ArchiveFormat;
  password?: string;
}

/** Carry the original selection and its versions through the dialog and any earlier job. */
export function operateFrom(context: CommandContext, request: DialogOperation) {
  const files = request.kind === 'mkdir' || request.kind === 'mkfile' ? [] : context.selection;
  return withAgentDispatch(context.agentDispatchID, () =>
    window.viewer.operate({
      ...request,
      sources: files.map((file) => file.path),
      ...(files.length && {
        expectedSources: files.map((file) => ({ path: file.path, version: sourceVersion(file) })),
      }),
    }),
  );
}
