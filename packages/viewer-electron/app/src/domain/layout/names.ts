/** Names for a layout's output; the operations service makes a taken name free. */
import { tr } from '@/domain/language/text';
import { transformExtension } from '@/domain/operations/transforms';
import type { LayoutFormat, LayoutTransform } from './plan';
import type { LayoutSettings, PlannedMode } from './settings';
import type { LayoutSource } from './sources';

const stem = (name: string) => name.replace(/\.[^.]+$/, '') || name;
/** One file's name, or a count of them: "Report", "3 PDFs". */
function subject(sources: readonly LayoutSource[]): string {
  if (sources.length === 1) return stem(sources[0]!.name);
  const photos = sources.every((source) => source.kind === 'image');
  const documents = sources.every((source) => source.kind === 'pdf');
  return `${sources.length} ${photos ? 'photos' : documents ? 'PDFs' : 'files'}`;
}

export function layoutName(
  settings: LayoutSettings,
  mode: PlannedMode,
  sources: readonly LayoutSource[],
  perSheet?: number,
): string {
  const photos = sources.filter((source) => source.kind === 'image');
  const up = perSheet ? ` ${perSheet} up` : '';
  const name = (() => {
    switch (mode) {
      case 'collage':
        return photos.length === 1
          ? tr('Collage of {stem}', { stem: stem(photos[0]!.name) })
          : tr('Collage of {count} photos', { count: photos.length });
      case 'contact-sheet':
        return tr('Contact sheet of {subject}', { subject: subject(sources) });
      case 'n-up':
        return `${subject(sources)}${up}`;
      case 'booklet':
        return tr('Booklet of {subject}', { subject: subject(sources) });
      case 'poster':
        return tr('Poster of {subject}', { subject: subject(sources) });
      case 'step-repeat': {
        const item = settings['step-repeat'].item;
        if (item.startsWith('business-card')) return `Cards${up}`;
        if (item.startsWith('passport')) return tr('Passport photos{up}', { up });
        if (item.startsWith('label')) return `Labels${up}`;
        if (item.startsWith('photo'))
          return tr('Prints of {subject}', { subject: subject(sources) });
        return `${subject(sources)}${up}`;
      }
    }
  })();
  // a name is one path component
  return name
    .replace(/[/\\:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}
/** The output name without the extension a person may have typed. */
export const outputStem = (name: string) =>
  name
    .trimEnd()
    .replace(/(?:\.(?:pdf|png|jpe?g))+$/i, '')
    .trimEnd();
export const layoutFileName = (name: string, format: LayoutFormat) =>
  outputStem(name) + '.' + transformExtension(format);
/** The plan as saved under `name`: a PDF is titled with the name the person chose, which a PDF
 * reader shows in place of its file name. */
export function titledPlan(plan: LayoutTransform, name: string): LayoutTransform {
  const title = outputStem(name).slice(0, 200);
  return plan.format === 'pdf' && title ? { ...plan, title } : plan;
}
