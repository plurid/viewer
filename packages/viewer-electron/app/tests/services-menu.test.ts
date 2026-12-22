import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { serviceLaunch } from '@/desktop/native/services';
import { services } from '@tools/services';
import { addShortcutsExtension } from '@tools/shortcuts-extension';
import { temporaryRoot, trashTemporary } from '@tools/temporary';

describe('the Shortcuts extension', () => {
  it('may be missing from a build without Xcode, but not from a release', async () => {
    const root = await temporaryRoot('viewer-shortcuts-');
    const options = { arch: 'arm64', version: '0.1.0-1', build: '1', minimum: '14.0' };
    const add = (release: boolean) =>
      addShortcutsExtension(root, path.join(root, 'Viewer.app'), { ...options, release });
    expect(() => add(true)).toThrow('Xcode');
    add(false);
    expect(existsSync(path.join(root, 'Viewer.app'))).toBe(false);
    await trashTemporary(root);
  });

  it('is sandboxed and may only read the files it is given', () => {
    const allowed = readFileSync('assets/entitlements.actions.plist', 'utf8');
    expect([...allowed.matchAll(/<key>([^<]+)</g)].map((match) => match[1])).toEqual([
      'com.apple.security.app-sandbox',
      'com.apple.security.files.user-selected.read-only',
    ]);
  });
});

describe('the Services menu', () => {
  it('declares only items the native helper answers', () => {
    const native = readFileSync('tools/services.h', 'utf8');
    for (const { NSMessage: message } of services)
      expect(native).toMatch(new RegExp(`\\(void\\)${message}:\\(NSPasteboard \\*\\)pasteboard`));
  });

  it('takes files or text and gives nothing back to the other app', () => {
    for (const service of services) {
      expect(!!service.NSSendFileTypes !== !!service.NSSendTypes).toBe(true);
      expect(service).not.toHaveProperty('NSReturnTypes');
    }
  });

  it('is what the Shortcuts action for a new text asks for, by its title', () => {
    const actions = readFileSync('tools/shortcuts-actions.swift', 'utf8');
    const asked = [...actions.matchAll(/NSPerformService\("([^"]+)"/g)].map((match) => match[1]);
    expect(asked).toEqual(['New Text in Viewer']);
    expect(services.map((service) => service.NSMenuItem.default)).toContain(asked[0]);
  });

  it('opens files, or a text up to the length the helper sends', () => {
    const request = { newWindow: false, terminal: false };
    expect(serviceLaunch(['/a b', '/c'], null)).toEqual({ ...request, paths: ['/a b', '/c'] });
    expect(serviceLaunch([], 'a'.repeat(1_000_000))).toMatchObject({ paths: [] });
    expect(serviceLaunch([], 'a'.repeat(1_000_001))).toBeUndefined();
    expect(serviceLaunch([], '')).toBeUndefined();
  });
});
