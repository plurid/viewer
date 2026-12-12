import { formatAll } from '@citestyle/registry';
import * as APA from '@citestyle/styles/apa';
import * as MLA from '@citestyle/styles/mla';
import * as Chicago from '@citestyle/styles/chicago-author-date';
import * as IEEE from '@citestyle/styles/ieee';
import * as Vancouver from '@citestyle/styles/vancouver';
import { toCSL } from './convert';
import type { Reference } from './reference';

const styles = new Map(Object.entries({ APA, MLA, Chicago, IEEE, Vancouver }));

export function citations(entries: Reference[], style: string) {
  const selected = styles.get(style);
  if (!selected) throw new Error('Choose a citation style.');
  return formatAll(selected, entries.map(toCSL))
    .map((value) => value.text)
    .join('\n');
}
