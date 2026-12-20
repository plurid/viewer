import { describe, expect, it } from 'vitest';
import { mkdir, realpath, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { temporaryRoot } from '../tools/temporary';
import { checkCodexHome, launchProfile } from '../src/desktop/agents/harness/mac';
import { requirement, candidates } from '../src/desktop/agents/harness/installation';
import { chooseAdapters } from '../src/desktop/agents/work-adapter';
import { defaultPolicy } from '../src/domain/agents/delegation';
import { harnessWorker } from '../src/desktop/agents/harness/worker';

const home = '/Users/a "path" (allow default)';
const root = '/private/tmp/viewer-fixture';
const binary = '/opt/homebrew/bin/cli';
describe('direct Mac worker boundary', () => {
  it('permits a fixed signed program, no shell, user environment, unlink, or project', () => {
    for (const kind of ['codex', 'claude', 'agy'] as const) {
      const { profile, env, args, cwd } = launchProfile(kind, binary, home, root, true);
      expect(profile).toContain('(deny default)');
      expect(profile).toContain('(allow process-exec (literal "' + binary + '"))');
      expect(profile).not.toMatch(
        /^\(allow (?:default\)|process-fork|file-write\*|file-write-unlink|network\*)/mu,
      );
      // no folder of the person's is opened whole; one may be hidden whole
      expect(
        profile
          .split('\n')
          .filter((rule) => rule.startsWith('(allow'))
          .join('\n'),
      ).not.toMatch(/\(subpath "\/Users|Keychains/u);
      expect(profile).toContain('(allow network-outbound (remote tcp "*:443"))');
      expect(cwd).toBe(root + '/work');
      expect(env.HOME).toBe(root);
      expect(Object.keys(env).join(' ')).not.toMatch(/TOKEN|AUTH|API_KEY|SSH|SHELL/);
      expect(args.join(' ')).not.toContain(home);
      expect(requirement(kind)).toMatch(
        /anchor apple generic and identifier ".+" and certificate leaf\[subject.OU\] = "[A-Z0-9]{10}"/u,
      );
      expect(
        candidates(kind, home).every(
          (p) =>
            p.startsWith(home + '/') ||
            p.startsWith('/opt/homebrew/') ||
            p.startsWith('/usr/local/') ||
            p.startsWith('/Applications/'),
        ),
      ).toBe(true);
    }
  });
  it('keeps test profiles offline, excludes desktop preferences, and uses provider-specific controls', () => {
    for (const kind of ['codex', 'claude', 'agy'] as const) {
      const { profile, args } = launchProfile(kind, binary, home, root, false);
      expect(profile).not.toContain('*:443');
      expect(profile).not.toContain('com.apple.securityd');
      if (kind === 'claude') {
        expect(args).toContain('--no-session-persistence');
        expect(args[args.indexOf('--tools') + 1]).toBe('');
      }
      expect(profile).not.toContain('com.apple.SecurityServer');
      expect(profile).not.toContain('/mds');
      if (kind === 'codex') {
        expect(profile).toContain('auth.json');
        expect(args).toContain('stdio://');
        expect(args).toContain('unified_exec');
      }
      if (kind === 'agy') expect(args).toContain('--include-default-customizations=false');
    }
  });
  it('shows Codex a folder that holds its sign-in and installation ID, and nothing else', () => {
    const { profile } = launchProfile('codex', binary, home, root, true);
    const folder = JSON.stringify(home + '/.codex');
    const file = (name: string) => JSON.stringify(home + '/.codex/' + name);
    const rules = profile.split('\n');
    // a later rule wins: everything in the folder is missing, then two files are there
    const hidden = rules.indexOf(
      '(deny file-read* file-test-existence (with errno ENOENT) (subpath ' + folder + '))',
    );
    const shown = rules.indexOf(
      '(allow file-read* file-test-existence (literal ' +
        file('auth.json') +
        ' ' +
        file('installation_id') +
        '))',
    );
    expect(hidden).toBeGreaterThan(-1);
    expect(shown).toBeGreaterThan(hidden);
    expect(rules.indexOf('(allow file-read* file-test-existence (literal ' + folder + '))')).toBe(
      hidden + 1,
    );
    expect(rules.slice(hidden + 1).join('\n')).not.toMatch(/\(deny /u);
    // a folder of rules or a configuration it may not read stops the client; a missing one does not
    for (const name of ['config.toml', 'rules', 'AGENTS.md', 'skills'])
      expect(profile).not.toContain(file(name));
    expect(rules.filter((rule) => rule.includes('file-write') && rule.includes(folder))).toEqual(
      [],
    );
    expect(rules.filter((rule) => rule.includes(file('installation_id')))).toHaveLength(2);
  });
  it('lets Codex check a server’s certificate when it runs a request, and no other client', () => {
    const account = '/private/var/folders/ab/cd_ef0123/T/viewer-worker-fixture';
    const trust = [
      '(allow mach-lookup (global-name "com.apple.SecurityServer" "com.apple.system.opendirectoryd.membership"))',
      '(allow file-read* (subpath "/private/var/db/mds"))',
      '(allow file-read* file-write-data (subpath "/private/var/folders/ab/cd_ef0123/C/mds"))',
    ];
    const online = launchProfile('codex', binary, home, account, true).profile.split('\n');
    for (const rule of trust) expect(online).toContain(rule);
    // a scratch folder that is not in the account's temporary folder names no index
    const elsewhere = launchProfile('codex', binary, home, root, true).profile.split('\n');
    expect(elsewhere).toContain(trust[0]);
    expect(elsewhere).toContain(trust[1]);
    expect(elsewhere.filter((rule) => rule.includes('/C/mds'))).toEqual([]);
    for (const kind of ['claude', 'agy'] as const) {
      const other = launchProfile(kind, binary, home, account, true).profile;
      expect(other).not.toContain('com.apple.SecurityServer');
      expect(other).not.toContain('/mds');
    }
    const offline = launchProfile('codex', binary, home, account, false).profile;
    expect(offline).not.toContain('com.apple.SecurityServer');
    expect(offline).not.toContain('/mds');
  });
  it('rejects budgets that the installation cannot enforce', () => {
    const codex = harnessWorker({ kind: 'codex', path: binary, revision: 'test' });
    const id = codex.provider.id;
    const plan = {
      directory: '/example',
      goal: 'Check the table',
      assignments: [{ id: 'one', role: 'work' as const, provider: id, brief: 'Check', after: [] }],
      policy: defaultPolicy,
      evidence: [],
    };
    expect(chooseAdapters(plan, [codex], false)).toEqual([codex]);
    expect(() =>
      chooseAdapters(
        { ...plan, policy: { ...defaultPolicy, outputTokens: 32000 } },
        [codex],
        false,
      ),
    ).toThrow('output limit');
    expect(() =>
      chooseAdapters({ ...plan, policy: { ...defaultPolicy, cents: 1000 } }, [codex], false),
    ).toThrow('spending limit');
  });
});

it('requires a plain local login and validates only the installation ID', async () => {
  const folder = await realpath(await temporaryRoot('viewer-cli-account-'));
  const account = path.join(folder, '.codex');
  await mkdir(account, { mode: 0o700 });
  await writeFile(path.join(account, 'installation_id'), randomUUID(), { mode: 0o644 });
  await expect(checkCodexHome(folder)).rejects.toThrow(/sign-in/);
  await writeFile(path.join(account, 'auth.json'), 'unreadable synthetic credential', {
    mode: 0o600,
  });
  await expect(checkCodexHome(folder)).resolves.toBeUndefined();
  const sibling = path.join(folder, 'alternate');
  await mkdir(sibling);
  await symlink(account, path.join(sibling, '.codex'));
  await expect(checkCodexHome(sibling)).rejects.toThrow(/sign-in/);
});
