/**
 * The files of an archive that was split into several, found by their names. Four namings are in
 * use: `photos.7z.001`, `photos.7z.002` (7-Zip, and any file cut by size); `photos.z01`,
 * `photos.z02`, `photos.zip` (ZIP); `photos.part1.rar`, `photos.part2.rar` (RAR); and the older
 * `photos.rar`, `photos.r00`, `photos.r01`.
 */
import { numberedPart } from './archive-limits';

interface PartName {
  /** The archive's own name: `photos.7z`. */
  archive: string;
  naming: 'numbered' | 'zip' | 'rar' | 'old-rar';
  /** Its place among the parts, from 1. */
  place: number;
}

/** The namings a part's own name allows; `photos.zip` and `photos.rar` may be whole archives. */
function partName(name: string): PartName | undefined {
  const numbered = numberedPart.exec(name);
  if (numbered)
    return {
      archive: name.slice(0, -(numbered[2]!.length + 1)),
      naming: 'numbered',
      place: Number(numbered[2]),
    };
  const volume = /^(.+)\.part(\d{1,4})\.rar$/i.exec(name);
  if (volume) return { archive: volume[1] + '.rar', naming: 'rar', place: Number(volume[2]) };
  const zip = /^(.+)\.z(\d{2,3})$/i.exec(name);
  if (zip) return { archive: zip[1] + '.zip', naming: 'zip', place: Number(zip[2]) };
  const older = /^(.+)\.r(\d{2})$/i.exec(name);
  if (older) return { archive: older[1] + '.rar', naming: 'old-rar', place: Number(older[2]) + 2 };
  if (/.\.zip$/i.test(name)) return { archive: name, naming: 'zip', place: Number.MAX_VALUE };
  if (/.\.rar$/i.test(name)) return { archive: name, naming: 'old-rar', place: 1 };
  return undefined;
}

/** Whether a name can only be a part's: `photos.zip` can be a whole archive, `photos.z01` not. */
export const splitPartName = (name: string): boolean => {
  const part = partName(name);
  return !!part && part.archive !== name;
};

/** The archive a part belongs to: `photos.7z` for `photos.7z.002`, and any other name as it is. */
export const wholeArchiveName = (name: string): string => partName(name)?.archive ?? name;

export interface SplitArchive {
  /** The part a reader opens. */
  first: string;
  /** Every part, in order. */
  parts: string[];
  /** A part that is not there. The last ones can be missing without a name to tell. */
  missing?: string;
}

/** The parts of the split archive that `name` is one of, among the names of its folder. */
export function splitArchive(name: string, names: readonly string[]): SplitArchive | undefined {
  const own = partName(name);
  if (!own) return undefined;
  const key = own.archive.toLowerCase();
  const found = new Map<number, string>();
  for (const candidate of new Set([name, ...names])) {
    const part = partName(candidate);
    if (part?.naming === own.naming && part.archive.toLowerCase() === key)
      found.set(part.place, candidate);
  }
  const places = [...found.keys()].sort((a, b) => a - b);
  const parts = places.map((place) => found.get(place)!);
  const whole = own.naming === 'zip' ? Number.MAX_VALUE : undefined;
  const counted = places.filter((place) => place !== whole);
  // a ZIP's last part has the archive's own name, and is where its list of files is
  const gap = counted.findIndex((place, index) => place !== index + 1);
  const absent =
    gap >= 0 ? gap + 1 : whole !== undefined && (!found.has(whole) || !counted.length) ? 1 : 0;
  const missing = !absent
    ? undefined
    : whole !== undefined && gap < 0 && counted.length
      ? own.archive
      : nameAt(own, absent, name);
  const first = found.get(whole ?? 1) ?? parts[0]!;
  return { first, parts, ...(missing ? { missing } : {}) };
}

/** The name the part at `place` has, written like the part `like`. */
function nameAt({ archive, naming }: PartName, place: number, like: string): string {
  const stem = archive.replace(/\.[^.]+$/, '');
  const digits = (length: number, value = place) => String(value).padStart(length, '0');
  if (naming === 'numbered') return `${archive}.${digits(/\d+$/.exec(like)?.[0].length ?? 3)}`;
  if (naming === 'zip') return `${stem}.z${digits(2)}`;
  if (naming === 'rar')
    return `${stem}.part${digits(/(\d+)\.rar$/i.exec(like)?.[1]?.length ?? 1)}.rar`;
  return place === 1 ? archive : `${stem}.r${digits(2, place - 2)}`;
}
