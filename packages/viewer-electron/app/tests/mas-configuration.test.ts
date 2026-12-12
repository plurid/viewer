import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import type { ResolvedForgeConfig } from '@electron-forge/shared-types';
import store from '../mac-app-store.json' with { type: 'json' };
import { speechRuntimeName } from '../src/desktop/speech/runtime-manifest';
import {
  macChannel,
  storeChannel,
  provisioningDeviceID,
  storeConfiguration,
  storeEntitlements,
  storeInputs,
  validateStoreProfile,
  type ProfileSummary,
} from '../tools/mas-configuration';
import { temporaryRoot, trashTemporary } from '../tools/temporary';
import {
  qualificationEnvironment,
  qualificationExitCode,
  qualificationStoreCandidate,
} from '../tools/qualification';

const config = storeConfiguration.parse(store);
const profile: ProfileSummary = {
  teams: [config.teamID],
  platforms: ['OSX'],
  expires: '2030-01-01T00:00:00Z',
  applicationIdentifier: config.teamID + '.' + config.bundleID,
  applicationGroups: [config.applicationGroup],
  getTaskAllow: true,
  allDevices: false,
  devices: ['registered-test-mac'],
  certificateHashes: ['authorized-certificate'],
};
describe('Store release boundaries', () => {
  it('keeps every qualification fixture and distinguishes automated success from blocked checks', () => {
    const env = qualificationEnvironment({
      VIEWER_TEST_PRESERVE: '0',
      VIEWER_TEST_NO_REMOVAL: '0',
      VIEWER_UPDATE_SIGNING_KEY: 'example',
    });
    expect(env.VIEWER_TEST_PRESERVE).toBe('1');
    expect(env.VIEWER_TEST_NO_REMOVAL).toBe('1');
    expect(env.VIEWER_UPDATE_SIGNING_KEY).toBeUndefined();
    expect(qualificationExitCode([])).toBe(2);
    expect(qualificationExitCode([{ result: 'passed' }])).toBe(0);
    expect(qualificationExitCode([{ result: 'passed' }, { result: 'blocked' }])).toBe(2);
    expect(qualificationExitCode([{ result: 'failed' }, { result: 'blocked' }])).toBe(1);
  });
  it('freezes the newly built Store target even when the inherited architecture conflicts', async () => {
    const root = await temporaryRoot('viewer-mas-candidate-');
    const expected = path.join(root, 'out/mac-app-store/mas-dev/arm64/Viewer.app');
    const build = vi.fn(async (env: NodeJS.ProcessEnv) => {
      expect(env.VIEWER_MAS_ARCH).toBe('arm64');
      expect(env.VIEWER_BUILD_ARCH).toBe('arm64');
      await mkdir(expected, { recursive: true });
      return true;
    });
    await expect(
      qualificationStoreCandidate(root, { VIEWER_MAS_ARCH: 'x64' }, build),
    ).resolves.toBe(expected);
    await expect(qualificationStoreCandidate(root, {}, async () => true)).rejects.toThrow(
      /retained/i,
    );
  });
  it.each(['direct', 'mas-dev', 'mas'])('stops a %s build if signing fails', async (channel) => {
    vi.stubEnv('VIEWER_MAC_CHANNEL', channel);
    vi.stubEnv('VIEWER_DIRECT_IDENTITY', undefined);
    vi.stubEnv('VIEWER_NOTARY_PROFILE', undefined);
    vi.stubEnv(
      'VIEWER_MAS_IDENTITY',
      channel === 'mas-dev' ? 'Apple Development: Team' : 'Apple Distribution: Team',
    );
    vi.stubEnv('VIEWER_MAS_PROFILE', '/private/tmp/viewer.provisionprofile');
    vi.stubEnv('VIEWER_MAS_BUILD', '42');
    vi.resetModules();
    try {
      const { default: forge } = await import('../forge.config');
      expect(forge.packagerConfig?.osxSign).toMatchObject({ continueOnError: false });
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it.each(['direct', 'mas-dev', 'mas'])(
    'describes local network uses available in %s',
    async (channel) => {
      vi.stubEnv('VIEWER_MAC_CHANNEL', channel);
      vi.stubEnv('VIEWER_DIRECT_IDENTITY', undefined);
      vi.stubEnv('VIEWER_NOTARY_PROFILE', undefined);
      vi.stubEnv(
        'VIEWER_MAS_IDENTITY',
        channel === 'mas-dev' ? 'Apple Development: Team' : 'Apple Distribution: Team',
      );
      vi.stubEnv('VIEWER_MAS_PROFILE', '/private/tmp/viewer.provisionprofile');
      vi.stubEnv('VIEWER_MAS_BUILD', '42');
      vi.resetModules();
      try {
        const { default: forge } = await import('../forge.config');
        const extendInfo = forge.packagerConfig?.extendInfo;
        const purpose =
          typeof extendInfo === 'object' ? extendInfo.NSLocalNetworkUsageDescription : undefined;
        expect(purpose).toContain('model endpoints');
        if (channel === 'direct') expect(purpose).toContain('SSH servers');
        else expect(purpose).not.toMatch(/SSH|terminals/);
      } finally {
        vi.unstubAllEnvs();
        vi.resetModules();
      }
    },
  );

  it('refuses a Forge architecture that disagrees with the native resources', async () => {
    vi.stubEnv('VIEWER_MAC_CHANNEL', 'direct');
    vi.stubEnv('VIEWER_BUILD_ARCH', 'arm64');
    vi.stubEnv('VIEWER_NOTARY_PROFILE', undefined);
    vi.resetModules();
    try {
      const { default: forge } = await import('../forge.config');
      await expect(
        forge.hooks?.prePackage?.(forge as ResolvedForgeConfig, 'darwin', 'x64'),
      ).rejects.toThrow('does not match');
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('routes notarization through the retained direct release', async () => {
    vi.stubEnv('VIEWER_MAC_CHANNEL', 'direct');
    vi.stubEnv('VIEWER_DIRECT_IDENTITY', 'Developer ID Application: Sample Team');
    vi.stubEnv('VIEWER_NOTARY_PROFILE', 'sample-notary-profile');
    vi.resetModules();
    try {
      const { default: forge } = await import('../forge.config');
      expect(forge.packagerConfig?.osxNotarize).toBeUndefined();
      await expect(
        forge.hooks?.prePackage?.(forge as ResolvedForgeConfig, 'darwin', 'arm64'),
      ).rejects.toThrow('pnpm direct:release');
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('uses the Apple Silicon Provisioning UDID rather than the Hardware UUID', () => {
    const hardware = {
      platform_UUID: '11111111-2222-3333-4444-555555555555',
      provisioning_UDID: '00006020-0011223344556677',
    };
    expect(provisioningDeviceID(hardware)).toBe(hardware.provisioning_UDID);
    expect(provisioningDeviceID({ platform_UUID: hardware.platform_UUID })).toBe(
      hardware.platform_UUID,
    );
    expect(() => provisioningDeviceID({ ...hardware, provisioning_UDID: 'invalid' })).toThrow();
    expect(() => provisioningDeviceID({})).toThrow();
  });
  it('keeps direct-download and Store channels explicit and rejects inappropriate signing inputs', () => {
    expect(macChannel()).toBe('direct');
    expect(macChannel('mas-dev')).toBe('mas-dev');
    expect(macChannel('mas')).toBe('mas');
    expect(() => macChannel('ad-hoc-store')).toThrow();
    for (const identity of ['-', 'Developer ID Application: Team'])
      expect(() => storeInputs({ VIEWER_MAS_IDENTITY: identity }, 'mas-dev')).toThrow();
    expect(() =>
      storeInputs(
        {
          VIEWER_MAS_IDENTITY: 'Apple Development: Team',
          VIEWER_MAS_PROFILE: 'relative.provisionprofile',
          VIEWER_MAS_BUILD: '1',
        },
        'mas-dev',
      ),
    ).toThrow('absolute');
    expect(() =>
      storeInputs(
        {
          VIEWER_MAS_IDENTITY: 'Apple Development: Team',
          VIEWER_MAS_PROFILE: '/private/profile',
          VIEWER_MAS_BUILD: 'latest',
        },
        'mas-dev',
      ),
    ).toThrow('numeric');
  });
  it('builds the channel its command names, and refuses a conflicting VIEWER_MAC_CHANNEL (2026-10-20)', () => {
    // A VIEWER_MAC_CHANNEL=mas left exported made mas:dev a distribution build.
    expect(storeChannel('dev', {})).toBe('mas-dev');
    expect(storeChannel('distribution', {})).toBe('mas');
    expect(storeChannel('preflight', {})).toBe('mas-dev');
    expect(storeChannel('preflight', { VIEWER_MAC_CHANNEL: 'mas' })).toBe('mas');
    expect(storeChannel('dev', { VIEWER_MAC_CHANNEL: 'mas-dev' })).toBe('mas-dev');
    for (const [command, value] of [
      ['dev', 'mas'],
      ['distribution', 'mas-dev'],
      ['dev', 'direct'],
    ])
      expect(() => storeChannel(command!, { VIEWER_MAC_CHANNEL: value })).toThrow('conflicts');
  });
  it('requires a current, explicit macOS profile from the right team and channel', () => {
    expect(validateStoreProfile(profile, config, 'mas-dev')).toBe(profile.applicationIdentifier);
    const invalid: Partial<ProfileSummary>[] = [
      { teams: ['OTHERTEAM1'] },
      { platforms: ['iOS'] },
      { expires: '2020-01-01' },
      { applicationIdentifier: config.teamID + '.*' },
      { getTaskAllow: false },
      { allDevices: true },
      { devices: [] },
      { certificateHashes: [] },
    ];
    for (const value of invalid)
      expect(() => validateStoreProfile({ ...profile, ...value }, config, 'mas-dev')).toThrow();
    expect(() => validateStoreProfile(profile, config, 'mas')).toThrow('distribution');
    expect(
      validateStoreProfile({ ...profile, getTaskAllow: false, devices: [] }, config, 'mas'),
    ).toBe(profile.applicationIdentifier);
  });
  it('accepts team-prefixed macOS app groups without provisioning-profile group entries', () => {
    const unprovisionedGroup = { ...profile, applicationGroups: [] };
    expect(validateStoreProfile(unprovisionedGroup, config, 'mas-dev')).toBe(
      profile.applicationIdentifier,
    );
    expect(
      validateStoreProfile(
        { ...unprovisionedGroup, getTaskAllow: false, devices: [] },
        config,
        'mas',
      ),
    ).toBe(profile.applicationIdentifier);
    expect(() =>
      storeConfiguration.parse({ ...config, applicationGroup: 'group.' + config.bundleID }),
    ).toThrow();
  });
  it('accepts macOS profiles without the optional debug entitlement while rejecting unrestricted or device-bound distribution profiles', () => {
    const macDevelopment = { ...profile, getTaskAllow: null };
    expect(validateStoreProfile(macDevelopment, config, 'mas-dev')).toBe(
      profile.applicationIdentifier,
    );
    const macDistribution = { ...macDevelopment, devices: [] };
    expect(validateStoreProfile(macDistribution, config, 'mas')).toBe(
      profile.applicationIdentifier,
    );
    expect(() => validateStoreProfile(macDevelopment, config, 'mas')).toThrow('distribution');
    expect(() => validateStoreProfile({ ...profile, allDevices: true }, config, 'mas-dev')).toThrow(
      'Developer ID',
    );
    expect(() =>
      validateStoreProfile({ ...macDistribution, allDevices: true }, config, 'mas'),
    ).toThrow('Developer ID');
  });
  it('uses the profile’s App ID prefix while retaining the actual team and separates inheriting helper rights', () => {
    const application = 'OTHERPRE01.' + config.bundleID;
    const value = validateStoreProfile(
      { ...profile, applicationIdentifier: application },
      config,
      'mas-dev',
    );
    const development = storeEntitlements(config, 'mas-dev', value);
    expect(development.main).toContain('<string>' + application + '</string>');
    expect(development.main).toContain(
      '<key>com.apple.developer.team-identifier</key><string>' + config.teamID + '</string>',
    );
    expect(development.main).toContain('com.apple.security.files.bookmarks.app-scope');
    expect(development.main).toContain('com.apple.security.get-task-allow');
    expect(storeEntitlements(config, 'mas', application).main).not.toContain('get-task-allow');
    expect(
      [...development.inherit.matchAll(/<key>([^<]+)<\/key>/g)].map((match) => match[1]),
    ).toEqual(['com.apple.security.app-sandbox', 'com.apple.security.inherit']);
    expect(() =>
      storeConfiguration.parse({ ...config, applicationGroup: 'OTHERTEAM1.' + config.bundleID }),
    ).toThrow();
  });
  it('grants Store dictation audio input and network rights while keeping inheriting helper rights minimal', async () => {
    const execute = promisify(execFile);
    for (const channel of ['mas-dev', 'mas'] as const) {
      const entitlements = storeEntitlements(config, channel, profile.applicationIdentifier);
      expect(entitlements.main).toContain(
        '<key>com.apple.security.device.audio-input</key><true/>',
      );
      expect(entitlements.main).toContain('<key>com.apple.security.network.client</key><true/>');
      expect(
        [...entitlements.inherit.matchAll(/<key>([^<]+)<\/key>/g)].map((match) => match[1]),
      ).toEqual(['com.apple.security.app-sandbox', 'com.apple.security.inherit']);
      if (process.platform === 'darwin') {
        const root = await temporaryRoot('viewer-mas-plist-');
        try {
          for (const [name, content] of Object.entries(entitlements)) {
            const file = path.join(root, `${channel}-${name}.plist`);
            await writeFile(file, content, 'utf8');
            await expect(execute('/usr/bin/plutil', ['-lint', file])).resolves.toBeDefined();
          }
        } finally {
          await trashTemporary(root);
        }
      }
    }
  });
  it('ships the speech helper with sandbox-inheriting signing and microphone purpose text in Store builds', async () => {
    const runtime = speechRuntimeName(process.env.VIEWER_BUILD_ARCH ?? process.arch);
    for (const channel of ['mas-dev', 'mas'] as const) {
      vi.resetModules();
      vi.stubEnv('VIEWER_MAC_CHANNEL', channel);
      vi.stubEnv(
        'VIEWER_MAS_IDENTITY',
        channel === 'mas-dev' ? 'Apple Development: Team' : 'Apple Distribution: Team',
      );
      vi.stubEnv('VIEWER_MAS_PROFILE', '/private/tmp/viewer.provisionprofile');
      vi.stubEnv('VIEWER_MAS_BUILD', '42');
      try {
        const { default: forge } = await import('../forge.config');
        const packager = forge.packagerConfig;
        expect(packager).toBeDefined();
        const extendInfo = packager?.extendInfo as Record<string, unknown> | undefined;
        expect(typeof extendInfo?.NSMicrophoneUsageDescription).toBe('string');
        expect(String(extendInfo?.NSMicrophoneUsageDescription)).toContain('dictation');
        if (process.platform === 'darwin') {
          expect(packager?.extraResource).toContain(`assets/${runtime}`);
        }
        const osxSign = packager?.osxSign as
          | {
              optionsForFile?: (file: string) => {
                hardenedRuntime?: boolean;
                entitlements?: string;
              };
            }
          | undefined;
        expect(osxSign?.optionsForFile).toBeTypeOf('function');
        expect(osxSign?.optionsForFile?.('/tmp/Viewer.app')).toEqual({
          hardenedRuntime: false,
          entitlements: path.resolve('out/mac-app-store/entitlements', channel, 'main.plist'),
        });
        for (const binary of ['viewer-speech-recognizer', 'libwhisper.dylib']) {
          expect(
            osxSign?.optionsForFile?.(`/tmp/Viewer.app/Contents/Resources/${runtime}/${binary}`),
          ).toEqual({
            hardenedRuntime: false,
            entitlements: path.resolve('out/mac-app-store/entitlements', channel, 'inherit.plist'),
          });
        }
      } finally {
        vi.unstubAllEnvs();
        vi.resetModules();
      }
    }
  });
});
