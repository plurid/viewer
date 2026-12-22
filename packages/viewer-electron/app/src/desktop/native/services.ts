import { launchRequestSchema, type LaunchRequest } from '@/domain/workspaces/launch';

/** What a Services item asks Viewer to open, or nothing when it is outside Viewer's limits. */
export function serviceLaunch(
  paths: readonly string[],
  text: string | null,
): LaunchRequest | undefined {
  if (!paths.length && !text) return undefined;
  return launchRequestSchema.safeParse({
    paths,
    newWindow: false,
    terminal: false,
    ...(text ? { text } : {}),
  }).data;
}
