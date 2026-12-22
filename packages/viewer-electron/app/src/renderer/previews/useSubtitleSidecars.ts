import { tr } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { PreviewContext } from './contracts';
import { usePreviewState } from './state';
import { previewProblem } from './preview-problem';
import type { FileEntry } from '@/domain/contracts';
import { formatBytes, sameCapturedItem } from '@/domain/files/entries';
import { baseName, parentPath } from '@/domain/workspaces/planes';
import {
  sidecarLimits,
  subtitleSidecars,
  type SubtitleSidecar,
} from '@/domain/previews/data/subtitle-sidecars';
import { subtitleFormat, timedTrack } from '@/domain/previews/data/subtitles';
import type { SubtitleCue, SubtitleFormat } from '@/domain/previews/data/subtitles';

export interface SubtitleTrackSource {
  name: string;
  /** A WebVTT blob this view owns. */
  url: string;
  language?: string;
  cues: number;
  transcript: SubtitleCue[];
  format: SubtitleFormat;
  /** The file's own text, to edit its lines. */
  text: string;
  truncated: boolean;
}

export interface VideoSubtitles {
  files: readonly SubtitleSidecar[];
  /** The shown file's name, or `''` when subtitles are off. */
  chosen: string;
  choose(name: string): void;
  /** Looks beside the file again, and shows a file just saved there. */
  added(name: string): void;
  track?: SubtitleTrackSource;
  problem?: string;
}

interface ListedTrack extends SubtitleSidecar {
  source: FileEntry;
}

interface TrackLoad {
  file: ListedTrack;
  value?: SubtitleTrackSource;
  problem?: string;
}

/**
 * Timed text beside a video or audio file. Each is read through its own authorized
 * resource, bounded and converted to WebVTT, and the choice is remembered with the file's view. A
 * file inside an archive or a comparison has no folder of its own and offers none.
 */
export function useSubtitleSidecars(context: PreviewContext): VideoSubtitles {
  const { resource, services, active } = context;
  const entry = resource.entry;
  const [listed, setListed] = useState<{ source: FileEntry; files: ListedTrack[] }>();
  const [saved, setSaved] = usePreviewState<string | undefined>(
    context,
    'media.subtitles',
    undefined,
  );
  const [load, setLoad] = useState<TrackLoad>();
  const [looked, look] = useState(0);
  const local =
    entry.path.startsWith('/') &&
    !entry.linkTarget &&
    !entry.hidden &&
    parentPath(entry.path) === entry.parent &&
    baseName(entry.path) === entry.name;
  const { list, resource: grant, read, release } = services;
  useEffect(() => {
    if (!active || !local || !list) return;
    let live = true;
    void list(entry.parent).then(
      (listing) => {
        if (!live) return;
        const files = subtitleSidecars(entry, listing.entries).map((file) => ({
          ...file,
          source: listing.entries.find((item) => item.path === file.path)!,
        }));
        setListed({ source: entry, files });
      },
      // a folder that cannot be listed offers no subtitles
      () => {},
    );
    return () => {
      live = false;
    };
  }, [active, local, list, entry, looked]);
  const files = listed?.source === entry && active ? listed.files : [];
  const chosen = saved === '' ? undefined : (files.find((file) => file.name === saved) ?? files[0]);
  const path = chosen?.path,
    name = chosen?.name,
    language = chosen?.language;
  useEffect(() => {
    if (!active || !chosen || !path || !name || !grant) return;
    let live = true,
      url: string | undefined;
    void (async () => {
      const sidecar = await grant(path);
      try {
        if (!live) return;
        const actual = sidecar.entry;
        if (
          actual.path !== path ||
          actual.linkTarget ||
          actual.hidden ||
          !sameCapturedItem(actual, chosen.source) ||
          actual.modified !== chosen.source.modified ||
          actual.size !== chosen.source.size
        ) {
          setLoad({
            file: chosen,
            problem: name + ' changed. Reopen the preview to reload the track.',
          });
          return;
        }
        const text = await read(sidecar.id, sidecarLimits.bytes);
        if (!live) return;
        const format = text.binary ? undefined : subtitleFormat(sidecar.entry.extension, text.text);
        const track = format && !text.truncated && timedTrack(text.text, format, sidecarLimits);
        if (!track || !track.cues) {
          const limit = formatBytes(sidecarLimits.bytes);
          setLoad({
            file: chosen,
            problem: text.truncated
              ? tr('{name} is larger than the {limit} subtitle limit.', { name, limit })
              : tr('{name} has no timed subtitles.', { name }),
          });
          return;
        }
        url = URL.createObjectURL(new Blob([track.vtt], { type: 'text/vtt' }));
        setLoad({
          file: chosen,
          value: {
            name,
            url,
            language,
            cues: track.cues,
            truncated: track.truncated,
            transcript: track.transcript,
            format,
            text: text.text,
          },
        });
      } finally {
        void release(sidecar.id).catch(() => {});
      }
    })().catch((error) => {
      if (live)
        setLoad({
          file: chosen,
          problem: previewProblem(
            error,
            tr("Viewer couldn't read the subtitles in {name}.", { name }),
          ),
        });
    });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [active, chosen, path, name, language, grant, read, release]);
  const current = load?.file === chosen ? load : undefined;
  return {
    files,
    chosen: chosen?.name ?? '',
    choose: setSaved,
    added: (name) => {
      setSaved(name);
      look((times) => times + 1);
    },
    track: current?.value,
    problem: current?.problem,
  };
}
