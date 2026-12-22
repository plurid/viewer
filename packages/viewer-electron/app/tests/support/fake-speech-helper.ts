/**
 * A stand-in for `viewer-speech-recognizer` in its session mode, so the desktop side is tested
 * without a model. Its behavior is chosen by the model's file name, since the helper is started
 * with no environment of the test's.
 */
import { chmod, writeFile } from 'node:fs/promises';
import path from 'node:path';

const script = String.raw`
const mode = require('node:path').basename(process.argv[3] ?? '', '.bin');
const timed = process.argv[5] === 'timed';
if (!timed && process.argv[5] !== 'session') process.exit(2);
if (mode === 'dies-loading') process.exit(4);
if (mode === 'chatty') process.stderr.write('note\n'.repeat(200000));
if (mode !== 'never-ready') process.stdout.write('{"ready":true}\n');
let held = Buffer.alloc(0);
let count = 0;
const answer = (bytes) => {
  count += 1;
  if (mode === 'dies-on-second' && count === 2) process.exit(5);
  if (mode === 'garbage') return process.stdout.write('not json\n');
  if (mode === 'long-line') return process.stdout.write('x'.repeat(300000));
  if (mode === 'silent') return;
  const text = ' utterance ' + count + ' of ' + bytes + ' bytes ';
  // a timed answer: one phrase, from half a second in to a second later
  const phrases = timed ? { phrases: [{ start: 500, end: 1500, text }] } : {};
  const line = JSON.stringify({ text, language: 'en', ...phrases });
  if (mode === 'slow') setTimeout(() => process.stdout.write(line + '\n'), 150);
  else process.stdout.write(line + '\n');
};
process.stdin.on('data', (chunk) => {
  held = Buffer.concat([held, chunk]);
  for (;;) {
    if (held.length < 4) return;
    const length = held.readUInt32LE(0);
    if (length === 0) process.exit(0);
    if (held.length < 4 + length) return;
    held = held.subarray(4 + length);
    answer(length);
  }
});
process.stdin.on('end', () => process.exit(0));
`;

const quoted = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";

/** Writes the stand-in into a folder and answers with what `startRecognizerSession` runs. */
export async function fakeSpeechHelper(
  folder: string,
): Promise<{ helper: string; library: string }> {
  const source = path.join(folder, 'helper.cjs');
  const helper = path.join(folder, 'viewer-speech-recognizer');
  await writeFile(source, script);
  await writeFile(
    helper,
    ['#!/bin/sh', 'exec ' + quoted(process.execPath) + ' ' + quoted(source) + ' "$@"', ''].join(
      '\n',
    ),
    { mode: 0o700 },
  );
  await chmod(helper, 0o700);
  return { helper, library: path.join(folder, 'libwhisper.dylib') };
}
