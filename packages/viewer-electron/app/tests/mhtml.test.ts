import { describe, expect, it } from 'vitest';
import { webArchivePage, webArchiveSummary } from '../src/domain/previews/documents/web-archive';

const archive = (start = 'saved@viewer', layout = 'multipart/related') =>
  new TextEncoder().encode(
    [
      'From: <Saved by Browser>',
      'Snapshot-Content-Location: https://example.invalid/report/',
      'MIME-Version: 1.0',
      'Content-Type: ' + layout + '; type="text/html";',
      '    start="<' + start + '>"; boundary=Capture',
      '',
      '--Capture',
      'Content-Type: image/png',
      'Content-ID: <figure/one@viewer>',
      'Content-Location: figures/one.png',
      'Content-Transfer-Encoding: base64',
      '',
      'iVBORw0KGgo=',
      '--Capture',
      'Content-Type: text/html; charset=utf-8',
      'Content-ID: <saved@viewer>',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      '<title>R=C3=A9sum=C3=A9</title><link rel=3Dstylesheet href=3D"assets/site.css">',
      '<h1>Findings</h1><img src=3D"cid:figure%2Fone@viewer">',
      '<img src=3D"figures/one.png"><img src=3D"https://other.invalid/private">',
      '<iframe src=3D"cid:frame"></iframe><script>hiddenData()</script>',
      '--Capture',
      'Content-Type: text/css',
      'Content-Location: assets/site.css',
      '',
      'body { background-image: url(../figures/one.png) }',
      '--Capture',
      'Content-Type: text/html',
      'Content-ID: <frame>',
      '',
      '<title>Private child frame</title>',
      '--Capture--',
      '',
    ].join('\r\n'),
  );

describe('MIME web archives', () => {
  it('uses the declared start part and the saved address for text and search', () => {
    const summary = webArchiveSummary(archive(), 'mhtml');
    expect(summary).toMatchObject({
      url: 'https://example.invalid/report/',
      title: 'Résumé',
      resources: 2,
      frames: 1,
    });
    expect(summary.text).toContain('Findings');
    expect(summary.text).not.toMatch(/hiddenData|Private child frame/);
  });

  it('resolves content IDs, relative locations and stylesheet paths to a single saved image', () => {
    const page = webArchivePage(archive(), 'mht');
    expect(page.parts).toHaveLength(2);
    const [picture, style] = page.parts;
    expect(picture?.path).toBe('parts/1.png');
    expect(picture?.data).toEqual(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(new TextDecoder().decode(style?.data)).toContain('url(/parts/1.png)');
    expect(page.html.match(/\/parts\/1\.png/g)).toHaveLength(2);
    expect(page.html).not.toMatch(/other\.invalid|<script|<iframe|cid:/);
    expect(page.blocked).toBeGreaterThan(0);
  });

  it('reports a missing root or a different MIME document instead of displaying a random attachment', () => {
    expect(() => webArchivePage(archive('missing'), 'mht')).toThrow(/start/i);
    expect(() => webArchivePage(archive('saved@viewer', 'multipart/mixed'), 'mhtml')).toThrow(
      /web page/i,
    );
  });
});
