import type { TerminalProfile } from '@/domain/automation/actions';

export const shellExecutable = (profile: TerminalProfile) =>
  profile.executable ||
  process.env.SHELL ||
  (process.platform === 'win32' ? 'powershell.exe' : '/bin/zsh');

/** Variables that change how Electron, Node or the dynamic loader start a child. */
export const reservedEnvironment = (key: string) =>
  key.startsWith('DYLD_') || key.startsWith('ELECTRON_') || key === 'NODE_OPTIONS';

/**
 * What a terminal on this Mac starts with when nothing says how text is encoded. An app opened from
 * Finder has no `LANG`; Apple's Terminal sets one, and without it a shell shows ș as “M-HM-”.
 */
export function terminalLocale(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
  const said = environment.LC_ALL || environment.LC_CTYPE || environment.LANG;
  return process.platform !== 'darwin' || said ? {} : { LANG: 'en_US.UTF-8' };
}

/** Viewer's environment for a user command or shell, without its own loader settings. */
export function childEnvironment(extra: Record<string, string | undefined> = {}) {
  return Object.fromEntries(
    Object.entries({ ...process.env, ...extra }).filter(
      ([key, value]) => value !== undefined && !reservedEnvironment(key),
    ),
  ) as Record<string, string>;
}
