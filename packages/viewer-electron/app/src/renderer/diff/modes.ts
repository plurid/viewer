import { tr } from '@/domain/language/text';
export const textComparisonModes = [
  { value: 'split', label: tr('Side by side') },
  { value: 'unified', label: tr('Unified') },
] as const;

export const imageComparisonModes = [
  { value: 'slider', label: tr('Slider') },
  { value: 'onion', label: tr('Onion skin') },
  { value: 'side', label: tr('Side by side') },
  { value: 'difference', label: tr('Difference') },
] as const;

export type ImageComparisonMode = (typeof imageComparisonModes)[number]['value'];

export function imageComparisonMode(value: string | undefined): ImageComparisonMode {
  return imageComparisonModes.find((mode) => mode.value === value)?.value ?? 'slider';
}
