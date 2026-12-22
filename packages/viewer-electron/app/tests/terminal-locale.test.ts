/** An app opened from Finder has no `LANG`: a shell then shows ș as “M-HM-” (2026-12-22). */
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { terminalLocale } from '@/desktop/terminals/process-environment';
import { serverTerminalCommand } from '@/domain/remote/terminal';
import { temporaryRoot } from '@tools/temporary';

it('gives a shell on this Mac an encoding only when nothing else does', () => {
  expect(terminalLocale({})).toEqual(process.platform === 'darwin' ? { LANG: 'en_US.UTF-8' } : {});
  for (const own of ['LANG', 'LC_ALL', 'LC_CTYPE'])
    expect(terminalLocale({ [own]: 'ro_RO.UTF-8' })).toEqual({});
});

/** A server whose `locale` knows only the locales in `has`, asked for the encoding its shell gets. */
async function encodingOn(has: readonly string[] | undefined, lang: string): Promise<string> {
  const bin = await temporaryRoot('viewer-locale-');
  if (has) {
    const known = has.map((name) => `${name}) echo UTF-8;;`).join(' ');
    await writeFile(
      path.join(bin, 'locale'),
      `#!/bin/sh\ncase "\${LC_ALL:-\${LC_CTYPE:-$LANG}}" in ${known} *) echo ANSI_X3.4-1968;; esac\n`,
      { mode: 0o700 },
    );
  }
  const shell = path.join(bin, 'shell');
  await writeFile(shell, '#!/bin/sh\necho "${LC_CTYPE:-none} $LANG"\n', { mode: 0o700 });
  return execFileSync('/bin/sh', ['-c', serverTerminalCommand('/')], {
    // without `has`, no `locale` is found at all
    env: { PATH: bin, SHELL: shell, LANG: lang },
    encoding: 'utf8',
  }).trim();
}

it('has a server’s shell read UTF-8 through a locale the server has', async () => {
  expect(await encodingOn(['C.UTF-8'], 'ro_RO.UTF-8')).toBe('C.UTF-8 C.UTF-8');
  expect(await encodingOn(['en_US.UTF-8'], '')).toBe('en_US.UTF-8 en_US.UTF-8');
  expect(await encodingOn(['ro_RO.UTF-8', 'C.UTF-8'], 'ro_RO.UTF-8')).toBe('none ro_RO.UTF-8');
  expect(await encodingOn([], 'C')).toBe('none C');
  expect(await encodingOn(undefined, 'C')).toBe('none C');
});
