import type { FileEntry } from '../../domain/contracts';
import { sourceVersion, type InspectionResult } from '../../domain/files/inspection';
import type { MediaInfo } from '../../domain/media/documents';

export function fileFacts(file: FileEntry): InspectionResult {
  return {
    path: file.path,
    version: sourceVersion(file),
    availability: 'available',
    facts: {
      bytes: { value: file.size, unit: 'bytes', source: 'filesystem' },
      kind: { value: file.directory ? 'folder' : file.extension, source: 'filesystem' },
    },
    evidence: [],
    coverage: { content: 'not-requested' },
  };
}

export function mediaFacts(file: FileEntry, info: MediaInfo): InspectionResult {
  const result = fileFacts(file);
  const add = (name: string, value: string | number | boolean | undefined, unit?: string) => {
    if (value !== undefined)
      result.facts[name] = { value, source: 'Media stream information', ...(unit ? { unit } : {}) };
  };
  add('duration', info.duration, 's');
  add('video', info.video);
  add('audio', info.audio);
  if (info.video) {
    add('videoCodec', info.videoCodec);
    if (info.width && info.height) {
      add('width', info.width, 'px');
      add('height', info.height, 'px');
    }
  }
  if (info.audio) {
    add('audioCodec', info.audioCodec);
    add('sampleRate', info.sampleRate, 'Hz');
    add('channels', info.channels);
  }
  result.coverage = {
    content: 'partial',
    reason: 'Stream information only. Frames and audio were not analyzed.',
  };
  return result;
}
