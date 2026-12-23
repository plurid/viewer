/** Resource grants: ranged reads, confinement to the granted file and no network. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { pageCall } from '@tests/native/runtime/page-function';
import type { Smoke } from '@tests/native/smoke/session';

const openResource = (file: string) => window.viewer.resource(file);

const releaseResource = (id: string) => window.viewer.release(id);

/** A ranged read of a granted resource, a traversal out of it and an outside request. */
async function resourceScope(url: string, escape: string) {
  const response = await fetch(url, { headers: { Range: 'bytes=0-3' } });
  const escaped = await fetch(escape);
  const network = await fetch('https://example.com').then(
    () => true,
    () => false,
  );
  return {
    range: response.status,
    csp: response.headers.get('content-security-policy')!,
    escaped: escaped.status,
    network,
  };
}

export async function verifyResourceBoundaries(smoke: Smoke, source: string): Promise<void> {
  const { fixture, evaluate } = smoke;

  const grant = await evaluate(pageCall(openResource, source));
  const scopeResult = await evaluate(
    pageCall(resourceScope, grant.url, `viewer-resource://${grant.id}/asset/%2e%2e%2foutside`),
  );
  assert.equal(scopeResult.range, 206);
  // A single-file grant exposes only its exact name, including for traversal requests.
  assert.equal(scopeResult.escaped, 404);
  assert.equal(scopeResult.network, false);
  assert.match(scopeResult.csp, /sandbox/);
  await evaluate(pageCall(releaseResource, grant.id));
  // Model grants can resolve companions, so their directory boundary rejects escape explicitly.
  const model = await evaluate(
    pageCall(openResource, path.join(fixture.files, 'Models', 'Triangle.gltf')),
  );
  try {
    assert.equal(
      await evaluate(
        pageCall(
          (url: string) => fetch(url).then((response) => response.status),
          `viewer-resource://${model.id}/asset/%2e%2e%2foutside`,
        ),
      ),
      403,
    );
  } finally {
    await evaluate(pageCall(releaseResource, model.id));
  }
  const validation = await evaluate(
    pageCall(() =>
      window.viewer.stat('relative-path').then(
        () => false,
        () => true,
      ),
    ),
  );
  assert.equal(validation, true);
}
