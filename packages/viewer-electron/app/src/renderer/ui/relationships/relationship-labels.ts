import { tr } from '@/domain/language/text';
import type { FileRelation } from '@/domain/files/relationships';
export const relationshipBasis: Record<FileRelation['basis'], string> = {
  observed: tr('Recorded operation'),
  declared: tr('Declared link'),
  reported: tr('User note'),
  inferred: tr('Suggested link'),
};
