import type { PreviewBytes } from '@/domain/previews/data/bytes';
import { scoreDocument } from './container';
import { readMusicXML } from './musicxml';
import { readMidi } from './midi';
import { scoreLimit } from './timeline';

export async function readScore(source: PreviewBytes, extension: string) {
  if (source.size > 16 * 1024 * 1024) scoreLimit();
  if (extension === 'musicxml' || extension === 'mxl') {
    if (extension === 'musicxml' && source.size > 4000000) scoreLimit();
    return readMusicXML(scoreDocument(await source.read(0, source.size), extension === 'mxl'));
  }
  if (extension !== 'mid' && extension !== 'midi')
    throw new Error('Viewer does not support this file format.');
  return readMidi(await source.read(0, source.size));
}
