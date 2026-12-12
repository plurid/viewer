import * as fileSystem from '../src/desktop/files/filesystem';
import { itemIdentity } from '../src/domain/files/item-identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  ExternalTerminals,
  shellQuote,
  type ExternalTerminalAdapter,
} from '../src/desktop/terminals/terminal-launch';
import { Terminals } from '../src/desktop/terminals/terminals';
import { Executions } from '../src/desktop/actions/executions';
import { AgentRequests } from '../src/desktop/agents/agent-requests';
import { SettingsService } from '../src/desktop/preferences/settings';
import { defaultSettings } from '../src/domain/services';
import {
  actionArguments,
  actionAvailable,
  terminalDirectory,
  type CapturedTarget,
  type CustomAction,
} from '../src/domain/automation/actions';
import { entry } from '../src/desktop/files/filesystem';
import { temporaryRoot, trashTemporary } from '../tools/temporary';
import { removalBlocked } from './support/preservation';
let root: string;
let config: ReturnType<typeof defaultSettings>;
const cleanup: (() => void)[] = [];
const command = (executor: CustomAction['executor']): CustomAction => ({
  id: 'fixture',
  name: 'Fixture action',
  aliases: [],
  icon: 'command',
  shortcut: '',
  order: 0,
  pinned: true,
  when: { target: 'any', extensions: [], min: 0, max: 10000 },
  executor,
});
const target = (directory = root): CapturedTarget => ({
  workspaceID: 'workspace',
  rootID: 'root-one',
  paneID: 'folder',
  panePath: root,
  directory,
  selection: [],
});
beforeEach(async () => {
  root = await temporaryRoot('viewer-programs-');
  config = defaultSettings(root);
});
afterEach(async () => {
  cleanup.splice(0).forEach((stop) => stop());
  await trashTemporary(root);
});

describe('literal command execution', () => {
  it.each([false, true])(
    'revalidates a synthetic captured selection before launch (substituted: %s)',
    async (substituted) => {
      const file = path.join(root, 'Empty.txt');
      await fs.writeFile(file, '', { flag: 'wx' });
      const captured = { ...(await entry(file)), identity: itemIdentity({ dev: 1n, ino: -1n }) };
      const original = fileSystem.entry;
      const probe = vi.spyOn(fileSystem, 'entry').mockImplementation(async (name) =>
        name === file
          ? {
              ...captured,
              identity: itemIdentity({ dev: 1n, ino: -2n }),
              created: captured.created + (substituted ? 1 : 0),
            }
          : original(name),
      );
      const action = command({
        kind: 'executable',
        executable: process.execPath,
        args: ['-e', ''],
        perItem: false,
      });
      config.customActions = [action];
      const executions = new Executions(
        () => config,
        () => {},
        undefined,
        async () => {},
      );
      cleanup.push(() => executions.close());
      try {
        const selected = { ...target(), selection: [captured] };
        if (substituted)
          await expect(executions.start(action.id, selected)).rejects.toThrow('Selection changed');
        else {
          await executions.start(action.id, selected);
          await vi.waitFor(() => expect(executions.list()[0]?.status).toBe('completed'));
        }
      } finally {
        probe.mockRestore();
      }
    },
  );

  it('keeps parameter substitutions literal and enforces folder scope in the service', async () => {
    const literal = '$(touch should-not-exist) {directory} "quotes"';
    const action = command({
      kind: 'executable',
      executable: process.execPath,
      args: ['-e', 'process.stdout.write(process.argv[1])', '{input:value}'],
      perItem: false,
    });
    action.inputs = [{ name: 'value', label: 'Value', kind: 'text', required: true }];
    action.when.directories = [root];
    config.customActions = [action];
    const executions = new Executions(
      () => config,
      () => {},
      undefined,
      async () => {},
    );
    cleanup.push(() => executions.close());
    const id = await executions.start(action.id, target(), { value: literal });
    await vi.waitFor(() => expect(executions.list()[0]?.status).toBe('completed'));
    expect(executions.list().find((task) => task.id === id)?.output).toBe(literal);
    expect(actionAvailable(action, target(root + '-other'))).toBe(false);
    await expect(
      executions.start(action.id, target(root + '-other'), { value: literal }),
    ).rejects.toThrow('doesn’t apply to the selected items');
    await expect(executions.start(action.id, target(), { other: 'unexpected' })).rejects.toThrow(
      'unknown',
    );
    config.customActions = [
      {
        ...action,
        executor: {
          kind: 'shell',
          executable: '/bin/sh',
          script: 'printf "%s" "$VIEWER_INPUT_VALUE"',
          perItem: false,
        },
      },
    ];
    const shell = await executions.start(action.id, target(), { value: literal });
    await vi.waitFor(() =>
      expect(executions.list().find((task) => task.id === shell)?.status).toBe('completed'),
    );
    expect(executions.list().find((task) => task.id === shell)?.output).toBe(literal);
    await expect(fs.stat(path.join(root, 'should-not-exist'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
  it('drains an in-flight preparation without launching after folder access is revoked', async () => {
    config.customActions = [
      command({
        kind: 'executable',
        executable: '/bin/echo',
        args: ['must not launch'],
        perItem: false,
      }),
    ];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const access = vi.fn(async () => {
      await gate;
    });
    const executions = new Executions(
      () => config,
      () => {},
      access,
      async () => {},
    );
    cleanup.push(() => executions.close());
    const starting = executions.start('fixture', target());
    const rejected = expect(starting).rejects.toThrow('canceled before it started');
    let drained = false;
    const revoking = executions.quiesce(root).then(() => {
      drained = true;
    });
    await Promise.resolve();
    expect(drained).toBe(false);
    release();
    await rejected;
    await revoking;
    expect(drained).toBe(true);
    expect(executions.list()).toEqual([]);
  });
  it('keeps spaces, quotes, dollar substitutions, and multiple paths as literal argv', async () => {
    const file = path.join(root, "Notes ' $(touch injected).txt");
    await fs.writeFile(file, 'fixture');
    const captured = { ...target(), selection: [await entry(file)] };
    config.customActions = [
      command({
        kind: 'executable',
        executable: process.execPath,
        args: [
          '-e',
          'process.stdout.write(JSON.stringify(process.argv.slice(1)))',
          '{paths}',
          '{directory}',
        ],
        perItem: false,
      }),
    ];
    const executions = new Executions(
      () => config,
      () => {},
      undefined,
      async () => {},
    );
    cleanup.push(() => executions.close());
    const id = await executions.start('fixture', captured);
    await vi.waitFor(() =>
      expect(executions.list().find((task) => task.id === id)?.status).toBe('completed'),
    );
    expect(JSON.parse(executions.list()[0].output)).toEqual([file, root]);
    expect(await fs.stat(path.join(root, 'injected')).catch(() => undefined)).toBeUndefined();
    expect(
      actionArguments(['{paths}'], {
        ...captured,
        selection: [...captured.selection, await entry(file)],
      }),
    ).toEqual([file, file]);
    expect(() => actionArguments(['{name}'], { ...captured, selection: [] })).toThrow(
      'one selected item',
    );
    expect(terminalDirectory(root, captured.selection)).toBe(root);
  });
  it('bounds subprocess output and supports explicit shell positional arguments and cancellation', async () => {
    config.customActions = [
      command({ kind: 'shell', executable: '/bin/sh', script: 'printf "%s" "$1"', perItem: false }),
    ];
    const executions = new Executions(
      () => config,
      () => {},
      undefined,
      async () => {},
    );
    cleanup.push(() => executions.close());
    await executions.start('fixture', target());
    await vi.waitFor(() => expect(executions.list()[0].status).toBe('completed'));
    expect(executions.list()[0].output).toBe(root);
    config.customActions = [
      command({
        kind: 'executable',
        executable: process.execPath,
        args: ['-e', 'process.stdout.write("x".repeat(400000)); setInterval(()=>{},1000)'],
        perItem: false,
      }),
    ];
    const id = await executions.start('fixture', target());
    await vi.waitFor(() =>
      expect(executions.list().find((task) => task.id === id)!.output.length).toBe(256 * 1024),
    );
    executions.cancel(id);
    expect(executions.list().find((task) => task.id === id)!.status).toBe('cancelled');
  });
  it('decodes multi-byte UTF-8 across chunk and 256 KiB tail boundaries without replacement characters', async () => {
    // Split a 3-byte UTF-8 character across two stdout writes, then overflow the 256 KiB tail.
    const script = [
      'const bytes = Buffer.from("日本語テスト");',
      'process.stdout.write(bytes.subarray(0, 2));',
      'setTimeout(() => {',
      '  process.stdout.write(bytes.subarray(2));',
      '  process.stdout.write("あ".repeat(100000));',
      '}, 10);',
    ].join('');
    config.customActions = [
      command({
        kind: 'executable',
        executable: process.execPath,
        args: ['-e', script],
        perItem: false,
      }),
    ];
    const executions = new Executions(
      () => config,
      () => {},
      undefined,
      async () => {},
    );
    cleanup.push(() => executions.close());
    const id = await executions.start('fixture', target());
    await vi.waitFor(() =>
      expect(executions.list().find((task) => task.id === id)?.status).toBe('completed'),
    );
    const task = executions.list().find((item) => item.id === id)!;
    expect(task.truncated).toBe(true);
    expect(task.output).not.toContain('\uFFFD');
    expect(task.output.endsWith('ああああ')).toBe(true);

    // Also verify small output split across chunks keeps exact Unicode without truncation.
    const smallScript = [
      'const bytes = Buffer.from("日本語テスト");',
      'process.stdout.write(bytes.subarray(0, 1));',
      'setTimeout(() => process.stdout.write(bytes.subarray(1)), 10);',
    ].join('');
    config.customActions = [
      command({
        kind: 'executable',
        executable: process.execPath,
        args: ['-e', smallScript],
        perItem: false,
      }),
    ];
    const smallID = await executions.start('fixture', target());
    await vi.waitFor(() =>
      expect(executions.list().find((item) => item.id === smallID)?.status).toBe('completed'),
    );
    expect(executions.list().find((item) => item.id === smallID)!.output).toBe('日本語テスト');
  });
  it('completes and lets close() finish when a detached grandchild keeps inherited stdout open', async () => {
    const pidFile = path.join(root, 'grandchild.pid');
    const launcher = [
      'const { spawn } = require("node:child_process");',
      'const fs = require("node:fs");',
      'const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { detached: true, stdio: ["ignore", 1, 2] });',
      'fs.writeFileSync(process.argv[1], String(child.pid));',
      'child.unref();',
      'process.stdout.write("parent-done");',
    ].join('');
    config.customActions = [
      command({
        kind: 'executable',
        executable: process.execPath,
        args: ['-e', launcher, pidFile],
        perItem: false,
      }),
    ];
    const executions = new Executions(
      () => config,
      () => {},
      undefined,
      async () => {},
    );
    try {
      const id = await executions.start('fixture', target());
      await vi.waitFor(
        () => expect(executions.list().find((task) => task.id === id)?.status).toBe('completed'),
        { timeout: 2000 },
      );
      expect(executions.list().find((task) => task.id === id)?.output).toContain('parent-done');
      await executions.close();
    } finally {
      const pidText = await fs.readFile(pidFile, 'utf8').catch(() => '');
      const pid = Number(pidText.trim());
      if (Number.isInteger(pid) && pid > 1) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          /* already exited */
        }
      }
      await executions.close();
    }
  });
  it('runs at most 20 commands, counting those still starting', async () => {
    config.customActions = [
      command({ kind: 'executable', executable: '/bin/sleep', args: ['30'], perItem: false }),
    ];
    const executions = new Executions(
      () => config,
      () => {},
      undefined,
      async () => {},
    );
    cleanup.push(() => executions.close());
    const starts = Array.from({ length: 19 }, () => executions.start('fixture', target()));
    // the twentieth is still starting while the 21st asks
    const twentieth = executions.start('fixture', target());
    const refusal = 'Wait for an action to finish or cancel one before starting another.';
    await expect(executions.start('fixture', target())).rejects.toThrow(refusal);
    await Promise.all([...starts, twentieth]);
    expect(executions.list().filter((task) => task.status === 'running')).toHaveLength(20);
    await expect(executions.start('fixture', target())).rejects.toThrow(refusal);
  });
  it('checks conditions and captured identities before starting', async () => {
    const file = path.join(root, 'book.pdf');
    await fs.writeFile(file, 'first');
    const captured = { ...target(), selection: [await entry(file)] };
    const action = command({
      kind: 'executable',
      executable: '/bin/echo',
      args: ['{paths}'],
      perItem: true,
    });
    action.when = { target: 'files', extensions: ['pdf'], min: 1, max: 2 };
    expect(actionAvailable(action, captured)).toBe(true);
    expect(actionAvailable(action, target())).toBe(false);
    config.customActions = [action];
    await fs.rename(file, file + '.original');
    await fs.writeFile(file, 'replacement data');
    const executions = new Executions(
      () => config,
      () => {},
      undefined,
      async () => {},
    );
    cleanup.push(() => executions.close());
    await expect(executions.start('fixture', captured)).rejects.toThrow('Selection changed');
  });
});

describe('external terminal adapters', () => {
  const apps = [
    { name: 'Terminal', path: '/Applications/Terminal.app', running: false },
    { name: 'iTerm2', path: '/Applications/iTerm.app', running: true },
  ];
  it('selects a running terminal and opens a private, safely quoted script in the requested directory', async () => {
    const cwd = path.join(root, "folder ' & $(uname)");
    await fs.mkdir(cwd);
    const open = vi.fn(async (_app: string, _file: string) => {});
    const terminals = new ExternalTerminals(path.join(root, 'launches'), () => config, '', {
      discover: async () => apps,
      run: vi.fn(),
      open,
    });
    await terminals.open(cwd);
    const [application, script] = open.mock.calls[0];
    expect(application).toBe(apps[1].path);
    const text = await fs.readFile(script, 'utf8');
    expect(text).toContain('cd -- ' + shellQuote(await fs.realpath(cwd)) + ' || exit');
    expect((await fs.stat(script)).mode & 0o777).toBe(0o700);
    expect(
      (await promisify(execFile)('/bin/sh', ['-c', 'printf %s ' + shellQuote(cwd)])).stdout,
    ).toBe(cwd);
  });
  it('uses the verified bundled it2 capability and does not invoke the fallback twice', async () => {
    const run = vi.fn(async (_exe: string, args: string[]) =>
      args.includes('--help') ? '--command <command>' : 'Created new window',
    );
    const open = vi.fn();
    const terminals = new ExternalTerminals(root, () => config, '', {
      discover: async () => apps,
      run,
      open,
      bundledCLI: async () => '/trusted/it2',
    });
    await terminals.open(root);
    expect(run.mock.calls[1][1].slice(0, 3)).toEqual(['window', 'new', '--command']);
    expect(open).not.toHaveBeenCalled();
  });
  it('creates one tmux window per invocation and reuses an existing iTerm control client', async () => {
    config.terminals.tmux.executable = '/bin/echo';
    config.terminals.profiles[0]!.executable = '/missing/profile-shell';
    const profileValue =
      Array.from({ length: 127 }, (_, i) => String.fromCharCode(i + 1)).join('') + ' 日本語';
    config.terminals.profiles[0]!.env = { PROJECT: profileValue };
    const calls: string[][] = [];
    const commands: string[] = [];
    let session = false;
    const adapter: ExternalTerminalAdapter = {
      discover: async () => apps,
      open: vi.fn(),
      run: async (_file, args, input?: string) => {
        calls.push(args);
        if (input) commands.push(input);
        if (args.includes('has-session') && !session)
          throw Object.assign(new Error('no session'), { code: 1 });
        if (input?.startsWith('new-session ')) session = true;
        return args.includes('list-clients') ? '1\n' : '@1\n';
      },
    };
    const terminals = new ExternalTerminals(root, () => config, '', adapter);
    await terminals.open(root, true);
    await terminals.open(root, true);
    expect(commands.map((command) => command.split(' ')[0])).toEqual(['new-session', 'new-window']);
    const decodeArgument = (word: string) =>
      Buffer.from(
        Array.from(word.matchAll(/\\([0-7]{3})/g), (match) => Number.parseInt(match[1]!, 8)),
      ).toString();
    for (const command of commands) {
      const args = command.trimEnd().split(' ').slice(1).map(decodeArgument);
      expect(args[args.indexOf('-e') + 1]).toBe('PROJECT=' + profileValue);
      if (command.startsWith('new-window')) expect(args).toContain('=viewer');
    }
    expect(calls.flat().join(' ')).not.toContain('PROJECT=');
    expect(adapter.open).toHaveBeenCalledTimes(1);
  });
  it('hands a configured profile or tmux program to a terminal only once it is confirmed', async () => {
    const refuse = async () => {
      throw new Error('The action was not confirmed. Nothing was run.');
    };
    const confirm = { profile: vi.fn(refuse), tmux: vi.fn(refuse), application: vi.fn() };
    const run = vi.fn(async () => '@1\n');
    const open = vi.fn(async (_app: string, _file: string) => {});
    const launches = path.join(root, 'launches');
    const terminals = new ExternalTerminals(
      launches,
      () => config,
      '',
      { discover: async () => apps, run, open },
      undefined,
      confirm,
    );
    await expect(terminals.open(root)).rejects.toThrow('not confirmed');
    await expect(terminals.open(root, true)).rejects.toThrow('not confirmed');
    expect(confirm.profile).toHaveBeenCalledWith(config.terminals.profiles[0]);
    expect(confirm.tmux).toHaveBeenCalledWith('tmux', '', {});
    expect(run).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    await expect(fs.readdir(launches)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('confirms a terminal application chosen by path before opening it', async () => {
    const custom = path.join(root, 'Custom Terminal.app');
    await fs.mkdir(custom);
    config.terminals.application = custom;
    const confirm = { profile: vi.fn(), tmux: vi.fn(), application: vi.fn(async () => {}) };
    const open = vi.fn(async (_app: string, _file: string) => {});
    const terminals = new ExternalTerminals(
      path.join(root, 'launches'),
      () => config,
      '',
      { discover: async () => apps, run: vi.fn(), open },
      undefined,
      confirm,
    );
    await terminals.open(root);
    expect(confirm.application).toHaveBeenCalledWith(custom);
    expect(open.mock.calls[0]?.[0]).toBe(custom);
  });
});

describe('terminal launchers left behind (2026-10-20)', () => {
  it('removes a launcher an earlier session wrote and Terminal never ran, and keeps this session’s', async () => {
    // A launcher removes itself when it runs; one that never ran kept the profile's environment.
    // Only launchers go: regular files under the random name Viewer gave them (2026-10-30).
    const directory = path.join(root, 'profile', 'terminal-launches');
    await fs.mkdir(directory, { recursive: true });
    const stale = path.join(directory, crypto.randomUUID() + '.command');
    const current = path.join(directory, crypto.randomUUID() + '.command');
    const other = path.join(directory, 'notes.txt');
    const named = path.join(directory, 'Build.command');
    const folder = path.join(directory, crypto.randomUUID() + '.command');
    for (const file of [stale, current, other, named]) await fs.writeFile(file, 'export TOKEN=x');
    await fs.mkdir(folder);
    const hourAgo = new Date(Date.now() - 3600_000);
    for (const file of [stale, other, named, folder]) await fs.utimes(file, hourAgo, hourAgo);
    const terminals = new ExternalTerminals(directory, () => config, '/Applications');
    await terminals.sweep(path.join(root, 'profile'));
    const retained = removalBlocked('expired terminal launcher cleanup', [stale]);
    const kept = [current, other, named, folder].map((file) => path.basename(file));
    expect((await fs.readdir(directory)).sort()).toEqual(
      (retained ? [...kept, path.basename(stale)] : kept).sort(),
    );
  });
});
describe('embedded terminal planes', () => {
  it('starts a configured profile only once it is confirmed, including on restore', async () => {
    const build = {
      id: 'build',
      name: 'Build',
      executable: '/bin/sh',
      args: ['-c', 'make'],
      env: {},
    };
    config.terminals.profiles.push(build);
    const confirm = vi.fn(async () => {
      throw new Error('The action was not confirmed. Nothing was run.');
    });
    // The worker is never launched, so its path is never used.
    const terminals = new Terminals(
      path.join(root, 'unlaunched-worker.cjs'),
      () => config,
      () => {},
      undefined,
      confirm,
    );
    const start = {
      id: 'terminal-pane',
      workspaceID: 'workspace',
      rootID: 'root-one',
      cwd: root,
      profileID: 'build',
      cols: 80,
      rows: 24,
    };
    await expect(terminals.start(start, 1)).rejects.toThrow('not confirmed');
    expect(confirm).toHaveBeenCalledWith(build);
    expect(() => terminals.agentRead('terminal-pane')).toThrow('no longer available');
    await terminals.close();
  });
});

describe('agent review and execution grants', () => {
  async function setup() {
    const settings = new SettingsService(
      root,
      root,
      () => true,
      () => {},
    );
    await settings.load();
    cleanup.push(() => settings.close());
    await settings.patch(
      [
        {
          path: 'settings.customActions',
          value: [command({ kind: 'builtin', command: 'copy-path' })],
        },
      ],
      0,
    );
    const execute = vi.fn(async (): Promise<void | { taskID: string }> => {});
    const write = vi.fn();
    const requests = new AgentRequests(
      root,
      settings,
      () => {},
      execute,
      { read: () => ({ cwd: root, output: 'fixture screen' }) },
      undefined,
      undefined,
      async () => true,
    );
    return { settings, execute, requests, write };
  }
  it('shows links as links and keeps a name with line breaks on a single review line', async () => {
    const { requests } = await setup();
    const folder = path.join(root, 'Drafts');
    const link = path.join(root, 'Folder link');
    await fs.mkdir(folder);
    await fs.symlink(folder, link);
    await fs.symlink(link, path.join(folder, 'nested link'));
    const name = path.join(root, 'Presentation\nExtra');
    await fs.writeFile(name, 'sample');
    const proposal = await requests.command(
      'trash',
      { ...target(), selection: await Promise.all([folder, link, name].map(entry)) },
      'Move to Trash',
    );
    const detail = requests.get(proposal.id).detail;
    expect(detail).toContain('(folder: 1 item, 1 symbolic link');
    expect(detail).toContain(link + '  (symbolic link only)');
    expect(detail).toContain(JSON.stringify(name));
    expect(detail).not.toContain('Presentation\nExtra');
  });
  it('pins a folder’s contents in an agent Trash request and voids it after a change', async () => {
    const { execute, requests } = await setup();
    const folder = path.join(root, 'Drafts');
    await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, 'one.txt'), 'reviewed');
    const proposal = await requests.command(
      'trash',
      { ...target(), selection: [await entry(folder)] },
      'Move to Trash',
    );
    expect(requests.get(proposal.id).detail).toContain('(folder: 1 item');
    // Editing a file inside leaves the folder entry itself unchanged.
    await fs.appendFile(path.join(folder, 'one.txt'), ' and edited later');
    await expect(requests.review(proposal.id, true)).rejects.toThrow('contents of');
    expect(execute).not.toHaveBeenCalled();
  });
  it('counts a folder from the disk, whatever the selection says it is (2026-10-20)', async () => {
    // The window's `directory: false` was taken at its word: a folder was listed as one path.
    const { requests } = await setup();
    const folder = path.join(root, 'Drafts');
    await fs.mkdir(folder);
    for (const name of ['one.txt', 'two.txt', 'three.txt'])
      await fs.writeFile(path.join(folder, name), name);
    const proposal = await requests.command(
      'trash',
      { ...target(), selection: [{ ...(await entry(folder)), directory: false }] },
      'Move to Trash',
    );
    expect(requests.get(proposal.id).detail).toContain('(folder: 3 items');
  });
  it('hands the approved folder proofs to the Trash move, which checks them again as it runs (2026-10-20)', async () => {
    // Checked at approval only, a nested edit while the move waited in the queue went unnoticed.
    const { execute, requests } = await setup();
    const folder = path.join(root, 'Drafts');
    await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, 'one.txt'), 'reviewed');
    const proposal = await requests.command(
      'trash',
      { ...target(), selection: [await entry(folder)] },
      'Move to Trash',
    );
    await requests.review(proposal.id, true);
    const contents = (execute.mock.calls[0] as unknown[])[2] as ReadonlyMap<string, string>;
    expect([...contents.keys()]).toEqual([folder]);
  });
  it('requires fresh review and refuses grants that could bypass removal approval', async () => {
    const { settings, execute, requests } = await setup();
    const first = await requests.command('custom.fixture', target(), 'Fixture');
    expect(first.requiresUserReview).toBe(true);
    expect(execute).not.toHaveBeenCalled();
    await requests.review(first.id, true);
    expect(execute).toHaveBeenCalledOnce();
    await expect(requests.grant('custom.fixture', root, 'execute', true)).rejects.toThrow(
      'approval each time',
    );
    const again = await requests.command('custom.fixture', target(), 'Fixture');
    expect(again.requiresUserReview).toBe(true);
    expect(requests.get(again.id).status).toBe('review');
    expect(execute).toHaveBeenCalledOnce();
    const action = command({
      kind: 'executable',
      executable: '/bin/echo',
      args: ['changed'],
      perItem: false,
    });
    await settings.patch(
      [{ path: 'settings.customActions', value: [action] }],
      settings.snapshot().revision,
    );
    await expect(requests.command('custom.fixture', target(), 'Fixture')).rejects.toThrow(
      'bypass Trash',
    );
    await expect(requests.review(again.id, true)).rejects.toThrow('bypass Trash');
    expect(execute).toHaveBeenCalledOnce();
  });
  it('separates terminal read/write grants and configuration proposals cannot self-authorize', async () => {
    const { requests, write } = await setup();
    await expect(requests.readTerminal('terminal')).rejects.toThrow('separate read grant');
    await requests.grant('*', root, 'terminal-read', true);
    expect((await requests.readTerminal('terminal')).output).toBe('fixture screen');
    await expect(requests.writeTerminal('terminal', 'pwd\r')).rejects.toThrow('permanently delete');
    await expect(requests.grant('*', root, 'terminal-write', true)).rejects.toThrow(
      'approval each time',
    );
    expect(write).not.toHaveBeenCalled();
    expect(() => requests.configuration([{ path: 'executionApprovals', value: [] }])).toThrow(
      'Agents cannot change',
    );
    for (const path of [
      'settings',
      'settings.browsing',
      'settings.browsing.confirmTrash',
      'settings.customActions',
      'settings.terminals.profiles',
      'settings.terminals.tmux.executable',
      'settings.shortcuts',
      'settings.agents.roots',
      'settings.providers',
      'settings.fileOpening.types',
      'settings.search.contentRoots',
    ])
      expect(() => requests.configuration([{ path, value: null }]), path).toThrow(
        'Agents cannot change',
      );
    const proposal = requests.configuration([{ path: 'settings.appearance', value: 'light' }]);
    await requests.review(proposal.id, false);
    expect(requests.get(proposal.id).status).toBe('rejected');
  });
  it('reports asynchronous action completion and dispatcher failures instead of premature success', async () => {
    const { requests, execute } = await setup();
    execute.mockResolvedValueOnce({ taskID: 'fixture-task' });
    const proposal = await requests.command('custom.fixture', target(), 'Fixture');
    await requests.review(proposal.id, true);
    expect(requests.get(proposal.id)).toMatchObject({ status: 'running', taskID: 'fixture-task' });
    requests.execution({
      id: 'fixture-task',
      title: 'Fixture',
      status: 'failed',
      output: 'fixture output',
      error: 'Command failed.',
    });
    expect(requests.get(proposal.id)).toMatchObject({
      status: 'failed',
      error: 'Command failed.',
      task: { output: 'fixture output' },
    });
    execute.mockRejectedValueOnce(new Error('The originating plane changed.'));
    const stale = await requests.command('copy-path', target(), 'Copy path');
    await expect(requests.review(stale.id, true)).rejects.toThrow('originating plane');
    expect(requests.get(stale.id).status).toBe('failed');
  });
});

it('stops a child command edited while its desktop confirmation was open', async () => {
  const child = command({
    kind: 'executable',
    executable: process.execPath,
    args: ['--version'],
    perItem: false,
  });
  config.customActions = [child];
  const executions = new Executions(
    () => config,
    () => {},
    undefined,
    async () => {
      config.customActions = [{ ...child, executor: { kind: 'builtin', command: 'frame-all' } }];
    },
  );
  cleanup.push(() => executions.close());
  await expect(executions.start(child.id, target())).rejects.toThrow(/command changed/i);
  expect(executions.list()).toEqual([]);
});
