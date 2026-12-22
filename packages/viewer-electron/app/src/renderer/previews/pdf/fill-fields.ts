import type { PDFFieldValue } from '@/domain/previews/documents/pdf-fill';

/** What PDF.js says of a form's field, as far as filling it in needs. */
export interface FormField {
  id: string;
  subtype: string;
  fieldType?: string;
  fieldName?: string;
  alternativeText?: string;
  fieldValue?: unknown;
  rect: number[];
  hidden?: boolean;
  noView?: boolean;
  readOnly?: boolean;
  required?: boolean;
  multiLine?: boolean;
  password?: boolean;
  comb?: boolean;
  maxLen?: number | null;
  textAlignment?: number | null;
  checkBox?: boolean;
  radioButton?: boolean;
  pushButton?: boolean;
  exportValue?: string;
  buttonValue?: string | null;
  combo?: boolean;
  multiSelect?: boolean;
  options?: { exportValue: string | null; displayValue: string | null }[];
  defaultAppearanceData?: { fontSize?: number; fontColor?: ArrayLike<number> | null };
}
/** Annotation flags a page hides a field by: Hidden and NoView. */
export const isFormField = (item: { subtype?: string }): item is FormField =>
  item.subtype === 'Widget' &&
  !(item as FormField).hidden &&
  !(item as FormField).noView &&
  !(item as FormField).pushButton;

/** Fields of one name have one answer. A field without a name is itself. */
export const fieldKey = (field: FormField) => field.fieldName || field.id;
/** What a field is called to a person: its description, else its own name's last part. */
export function fieldLabel(field: FormField): string {
  const name =
    field.alternativeText ||
    field.fieldName
      ?.split('.')
      .at(-1)
      ?.replace(/\[\d+\]$/, '');
  return name?.replaceAll('_', ' ').trim() || 'Field';
}
const texts = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === 'string' && item !== '',
  );
export function textValue(field: FormField, answer: PDFFieldValue | undefined): string {
  if (answer?.kind === 'text') return answer.value;
  return texts(field.fieldValue).join('\n').replace(/\r\n?/g, '\n');
}
export function choiceValues(field: FormField, answer: PDFFieldValue | undefined): string[] {
  return answer?.kind === 'choice' ? answer.values : texts(field.fieldValue);
}
export function isOn(
  field: FormField,
  answer: PDFFieldValue | undefined,
  among: readonly FormField[],
): boolean {
  if (answer?.kind === 'button') {
    if (!answer.on) return false;
    if (answer.widget === field.id) return true;
    // the same checkbox shown twice is on in both places; two radio buttons never are
    const chosen = among.find((item) => item.id === answer.widget);
    return !!field.checkBox && !!field.exportValue && chosen?.exportValue === field.exportValue;
  }
  const own = field.radioButton ? field.buttonValue : field.exportValue;
  return !!own && own !== 'Off' && field.fieldValue === own;
}
/** The size a field's text is shown in, in the page's own units. */
export function fieldTextSize(field: FormField, height: number): number {
  const size = field.defaultAppearanceData?.fontSize ?? 0;
  if (size > 0) return size;
  return field.multiLine ? 12 : Math.min(24, Math.max(4, (height - 4) / 1.2));
}
export function fieldColor(field: FormField): string {
  const color = field.defaultAppearanceData?.fontColor;
  return color?.length === 3 ? `rgb(${color[0]} ${color[1]} ${color[2]})` : 'rgb(0 0 0)';
}

/** Whether a PDF's bytes hold a real signature, which always says what it covers in plain text. */
export async function isSigned(url: string, signal: AbortSignal): Promise<boolean> {
  const { body } = await fetch(url, { signal });
  if (!body) return false;
  const reader = body.getReader();
  const decoder = new TextDecoder('latin1');
  let tail = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return false;
    const text = tail + decoder.decode(value, { stream: true });
    if (text.includes('/ByteRange')) {
      await reader.cancel();
      return true;
    }
    tail = text.slice(-16);
  }
}
