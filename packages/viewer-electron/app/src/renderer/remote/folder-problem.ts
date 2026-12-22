import { tr } from '@/domain/language/text';
import { hasRemoteLocationScheme } from '@/domain/remote/location';

/** Why a folder could not be listed, in the plane's words: a server's own text is not shown. */
export function folderProblem(path: string, error: string, code?: string): string {
  if (!hasRemoteLocationScheme(path)) return error;
  if (code === 'ENOENT') return tr('It is no longer on the server.');
  if (code === 'VIEWER_REMOTE_DENIED') return tr('The server does not let this account read it.');
  return error;
}
