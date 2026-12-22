import { tr } from '@/domain/language/text';
import type { MediaDraft, MediaInfo } from './documents';
import type { MediaTransform } from '@/domain/operations/transforms';

export function canCopyVideo(info: MediaInfo) {
  return info.video && info.videoCodec === 'h264' && (!info.audio || info.audioCodec === 'aac');
}

export function canCutFast(plan: MediaTransform, sources: MediaDraft['sources']) {
  const clip = sources[plan.segments[0]!.source];
  return (
    plan.segments.length === 1 &&
    !!clip &&
    canCopyVideo(clip.info) &&
    ['mp4', 'mov'].includes(plan.format) &&
    ['keep', 'mute'].includes(plan.audio.mode)
  );
}

export function sequenceFormats(plan: MediaTransform, sources: MediaDraft['sources']) {
  const clips = plan.segments.map((segment) => sources[segment.source]?.info);
  const formats: MediaTransform['format'][] = [];
  if (clips.every((info) => info?.video)) formats.push('mp4', 'mov');
  if (clips.some((info) => info?.audio) || ['mix', 'replace'].includes(plan.audio.mode))
    formats.push('m4a', 'wav', 'flac');
  return formats;
}

export function separateAudioProblem(plan: MediaTransform, sources: MediaDraft['sources']) {
  if (!['m4a', 'wav', 'flac'].includes(plan.format) || ['mix', 'replace'].includes(plan.audio.mode))
    return;
  const index = plan.segments.findIndex((segment) => !sources[segment.source]?.info.audio);
  if (index !== -1)
    return tr('Segment {value} has no audio. Export the whole sequence or add an audio track.', {
      value: index + 1,
    });
}

/** Keep an editable sequence exportable after an edit or a change to the audio track. */
export function editedSequence(
  plan: MediaTransform,
  sources: MediaDraft['sources'],
): MediaTransform {
  const formats = sequenceFormats(plan, sources);
  const format = formats.includes(plan.format) ? plan.format : (formats[0] ?? plan.format);
  const audio =
    plan.audio.mode === 'mute' && !['mp4', 'mov'].includes(format)
      ? { ...plan.audio, mode: 'keep' as const }
      : plan.audio;
  const cut = canCutFast(plan, sources) ? plan.cut : 'exact';
  return format === plan.format && audio === plan.audio && cut === plan.cut
    ? plan
    : { ...plan, format, cut, audio };
}
