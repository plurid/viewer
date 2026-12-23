/** The space toolbar and its tools. */
import assert from 'node:assert/strict';
import { exists } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { transformMode } from '@tests/native/smoke/engine';
import type { Smoke } from '@tests/native/smoke/session';

export async function verifySpatialTools(smoke: Smoke): Promise<void> {
  const { evaluate, until, click, key, paletteCommand } = smoke;

  // a first run has no space toolbar
  if (!(await evaluate(exists('[data-plurid-entity="PluridToolbar"]'))))
    await paletteCommand('Show Space Toolbar');
  await until(() => evaluate(exists('[aria-label="Rotate mode"]')), Boolean, 'the space toolbar');
  await click('[aria-label="Rotate mode"]');
  assert.equal(await evaluate(pageCall(transformMode)), 'ROTATION');
  await paletteCommand('Finish Spatial Tool');
  assert.equal(await evaluate(pageCall(transformMode)), 'ALL');
  await paletteCommand('Translate Space');
  assert.equal(await evaluate(pageCall(transformMode)), 'TRANSLATION');
  await key('Escape', 'Escape');
  assert.equal(await evaluate(pageCall(transformMode)), 'ALL');
}
