/**
 * What Connect to Server mounts as WebDAV, and how it says no (ADR 0023, package 13): only https,
 * with no name or password inside the address, and a reason a person can act on.
 */
import { describe, expect, it } from 'vitest';
import {
  webdavAddress,
  webdavError,
  webdavFailureMessage,
  webdavInsecureMessage,
  webdavStatusFailure,
} from '../src/domain/remote/webdav';
import type { WebDAVFailure } from '../src/domain/remote/webdav';

function refusal(input: string): Error & { code?: string } {
  try {
    webdavAddress(input);
  } catch (error) {
    return error as Error & { code?: string };
  }
  throw new Error('Accepted ' + JSON.stringify(input));
}

describe('a WebDAV address', () => {
  it.each([
    ['https://files.example.com/team', 'https://files.example.com/team', 'files.example.com'],
    ['  https://files.example.com/team  ', 'https://files.example.com/team', 'files.example.com'],
    ['HTTPS://Files.Example.com/Team', 'https://files.example.com/Team', 'files.example.com'],
    ['davs://files.example.com/team', 'https://files.example.com/team', 'files.example.com'],
    ['https://files.example.com', 'https://files.example.com/', 'files.example.com'],
    [
      'https://files.example.com:8443/dav/',
      'https://files.example.com:8443/dav/',
      'files.example.com:8443',
    ],
    ['https://files.example.com:443/team', 'https://files.example.com/team', 'files.example.com'],
    ['https://[2001:db8::1]/team', 'https://[2001:db8::1]/team', '[2001:db8::1]'],
    [
      'https://192.168.1.20:8080/remote.php/dav/files/al/',
      'https://192.168.1.20:8080/remote.php/dav/files/al/',
      '192.168.1.20:8080',
    ],
    [
      'https://files.example.com/My Files/café',
      'https://files.example.com/My%20Files/caf%C3%A9',
      'files.example.com',
    ],
    ['https://files.example.com/a/../b', 'https://files.example.com/b', 'files.example.com'],
    ['https://bücher.example/', 'https://xn--bcher-kva.example/', 'xn--bcher-kva.example'],
  ])('mounts %s as %s', (input, url, host) => {
    expect(webdavAddress(input)).toEqual({ url, host });
  });

  it.each(['http://files.example.com/team', 'HTTP://files.example.com', 'webdav://files/team'])(
    'refuses %s, saying its password and files would cross the network unencrypted',
    (input) => {
      const error = refusal(input);
      expect(error.message).toBe(webdavInsecureMessage);
      expect(error.code).toBe('VIEWER_WEBDAV_INSECURE');
      expect(error.message).toContain('unencrypted');
    },
  );

  it.each([
    ['https://al@files.example.com/team', 'without a user name'],
    ['https://@files.example.com/team', 'without a user name'],
    ['https://al:hunter2@files.example.com/team', 'does not keep passwords'],
    ['https://al:hun%74er2@files.example.com/team', 'does not keep passwords'],
    ['https://:hunter2@files.example.com/team', 'does not keep passwords'],
  ])('refuses a name or password inside %s without repeating it', (input, sentence) => {
    const error = refusal(input);
    expect(error.message).toContain(sentence);
    expect(error.message).not.toMatch(/hunter|hun%74er|al@/);
    expect(error.code).toBe('VIEWER_WEBDAV_INVALID_ADDRESS');
  });

  it.each([
    ['https://files.example.com/team?share=1', '“?” or a “#”'],
    ['https://files.example.com/team?', '“?” or a “#”'],
    ['https://files.example.com/team#top', '“?” or a “#”'],
    ['https://files.example.com:0/team', 'port from 1 to 65535'],
    ['https://files.example.com:65536/team', 'port from 1 to 65535'],
    ['https://files.example.com:/team', 'port from 1 to 65535'],
    ['https://', 'starts with https://'],
    ['https:///team', 'starts with https://'],
    ['https:files.example.com/team', 'starts with https://'],
    ['files.example.com/team', 'starts with https://'],
    ['ftp://files.example.com/team', 'starts with https://'],
    ['smb://files.example.com/team', 'starts with https://'],
    ['viewer-sftp://abc123/srv', 'starts with https://'],
    ['https://[fe80::1%25en0]/team', 'starts with https://'],
    ['https://files..example.com/team', 'without empty parts'],
    ['https://' + 'a'.repeat(60).concat('.').repeat(5) + 'example/', 'at most 253 characters'],
    ['https://files.example.com/%FF', 'valid UTF-8 URL escapes'],
    ['https://files.example.com/%ED%A0%80', 'valid UTF-8 URL escapes'],
    ['https://files.example.com/a%00b', 'path without control or invisible characters'],
    ['https://files.example.com/a%0Ab', 'path without control or invisible characters'],
    ['https://files.example.com/a%E2%80%8Bb', 'path without control or invisible characters'],
    ['https://files.exa\nmple.com/team', 'address without control or invisible characters'],
    ['https://files.example.com/\u200bteam', 'address without control or invisible characters'],
    ['https://files.example.com/\u202eteam', 'address without control or invisible characters'],
    ['https://files.example.com/' + 'a'.repeat(2048), 'too long'],
    ['https://files.example.com/' + '€'.repeat(2000), 'path is too long'],
  ])('refuses %s, saying what to change', (input, sentence) => {
    const error = refusal(input);
    expect(error.message).toContain(sentence);
    expect(error.code).toBe('VIEWER_WEBDAV_INVALID_ADDRESS');
    // one plain sentence or two, never the address back unbounded
    expect(error.message.length).toBeLessThan(200);
    expect(error.message).not.toMatch(/[\n{}[\]]/);
  });
});

describe('what a mount that did not happen says', () => {
  const statuses: [number, WebDAVFailure][] = [
    [-128, 'canceled'],
    [89, 'canceled'],
    [80, 'refused'],
    [13, 'refused'],
    [1, 'refused'],
    [-5045, 'refused'],
    [-5999, 'refused'],
    [2, 'not-found'],
    [19, 'not-found'],
    [20, 'not-found'],
    [61, 'unreachable'],
    [65, 'unreachable'],
    [64, 'unreachable'],
    [51, 'unreachable'],
    [60, 'timed-out'],
    [17, 'mounted-elsewhere'],
    [-9807, 'certificate'],
    [-9813, 'certificate'],
    [-9843, 'certificate'],
    [-1202, 'certificate'],
    [-67843, 'certificate'],
    [5, 'failed'],
    [-6602, 'failed'],
    [123456, 'failed'],
  ];
  it.each(statuses)('reads NetFS status %i as %s', (status, failure) => {
    expect(webdavStatusFailure(status)).toBe(failure);
  });

  it('says each reason in one plain sentence that names the server at most', () => {
    const failures: WebDAVFailure[] = [
      'not-found',
      'unreachable',
      'certificate',
      'canceled',
      'refused',
      'timed-out',
      'mounted-elsewhere',
      'helper-missing',
      'helper-failed',
      'failed',
    ];
    const sentences = failures.map((failure) =>
      webdavFailureMessage(failure, 'files.example.com', 5),
    );
    expect(new Set(sentences).size).toBe(failures.length);
    for (const sentence of sentences) {
      expect(sentence).toMatch(/^[^\n]+\.$/);
      expect(sentence.length).toBeLessThan(160);
      expect(sentence).not.toContain("'");
      expect(sentence).not.toContain('\u2014');
    }
    expect(webdavFailureMessage('unreachable', 'files.example.com')).toBe(
      'Can’t reach files.example.com. Check the address, and that this Mac is on the server’s network.',
    );
    expect(webdavFailureMessage('timed-out', 'files.example.com')).toBe(
      'Connecting to files.example.com took longer than 2 minutes, so Viewer stopped. Nothing was mounted.',
    );
    expect(webdavFailureMessage('failed', 'files.example.com', -6602)).toBe(
      'macOS could not mount files.example.com (error -6602).',
    );
  });

  it('crosses to the window as its sentence and a code for its reason', () => {
    expect(webdavError('certificate', 'files.example.com')).toMatchObject({
      code: 'VIEWER_WEBDAV_CERTIFICATE',
      message:
        'files.example.com did not show a certificate this Mac trusts, so nothing was mounted.',
    });
    expect(webdavError('timed-out', 'files.example.com').code).toBe('VIEWER_WEBDAV_TIMED_OUT');
    expect(webdavError('helper-missing', 'files.example.com').code).toBe(
      'VIEWER_WEBDAV_HELPER_MISSING',
    );
  });
});
