import { currentLanguage } from '@/domain/language/text';
import { useState } from 'react';
import type { InputHTMLAttributes, KeyboardEvent } from 'react';

/** What a number field passes on: whole numbers, or decimals as typed. */
export type NumberKind = 'integer' | 'decimal';

/** The mark a number carries before its decimals: a point, or a comma as in "2,5". */
export type DecimalMark = '.' | ',';

/** A mark that can stand between thousands: a comma, a point, a space of any width or an
 * apostrophe, as in "1,920", "1.920", "1 920" and "1'920". */
const groupMark = /[,.\s'’]/;
const groupMarks = new RegExp(groupMark, 'g');
/** Whole digits in groups of three with one mark between them all. */
const groupedDigits = /^[+-]?\d{1,3}([,.\s'’])\d{3}(?:\1\d{3})*$/;
/** One mark with exactly three digits after it reads both ways: 1920 or 1.92. */
const thousandsOrDecimals = /^[+-]?[1-9]\d{0,2}[,.]\d{3}$/;

/** The decimal mark of this Mac's region. */
function regionDecimalMark(): DecimalMark {
  const mark = new Intl.NumberFormat(currentLanguage())
    .formatToParts(1.5)
    .find((part) => part.type === 'decimal')?.value;
  return mark === ',' ? ',' : '.';
}

/** The mark that starts the decimals of `text`; undefined when every mark in it groups thousands. */
function decimalMarkOf(
  text: string,
  kind: NumberKind,
  regionDecimal: DecimalMark,
): DecimalMark | undefined {
  const lastComma = text.lastIndexOf(',');
  const lastPoint = text.lastIndexOf('.');
  if (lastComma < 0 && lastPoint < 0) return undefined;
  // with both, the later one starts the decimals: "1,920.5" and "1.920,5"
  if (lastComma >= 0 && lastPoint >= 0) return lastComma > lastPoint ? ',' : '.';
  const mark: DecimalMark = lastComma >= 0 ? ',' : '.';
  // a mark written twice groups thousands: "1,920,000"
  if (text.indexOf(mark) !== text.lastIndexOf(mark)) return undefined;
  if (!thousandsOrDecimals.test(text)) return mark;
  // nobody gives a whole-number field three decimals, so "1,920" is 1920 there
  if (kind === 'integer') return undefined;
  // a decimal field shows its own value with a point, so a point stays one
  if (mark === '.') return mark;
  return regionDecimal === ',' ? mark : undefined;
}

/** `text` as plain digits with a point before the decimals, such as "1920.5" for "1,920.5";
 * undefined when its marks fit no way of writing a number. */
function plainNumberText(
  text: string,
  kind: NumberKind,
  regionDecimal: DecimalMark,
): string | undefined {
  const decimal = decimalMarkOf(text, kind, regionDecimal);
  const [whole = '', fraction, ...more] = decimal ? text.split(decimal) : [text];
  if (more.length > 0) return undefined;
  if (fraction !== undefined && groupMark.test(fraction)) return undefined;
  if (groupMark.test(whole) && !groupedDigits.test(whole)) return undefined;
  const digits = whole.replace(groupMarks, '');
  return fraction === undefined ? digits : `${digits}.${fraction}`;
}

/** The value `text` stands for, kept inside `min` and `max` and to whole numbers where asked;
 * undefined when it is not a number at all, so the field goes back to its value. Thousands may be
 * grouped as people write them, and a lone comma is a decimal ("2,5") unless it groups ("1,920").
 * `regionDecimal` is this Mac's own mark unless given. */
export function numberFromText(
  text: string,
  {
    min,
    max,
    kind = 'integer',
    regionDecimal = regionDecimalMark(),
  }: { min?: number; max?: number; kind?: NumberKind; regionDecimal?: DecimalMark },
): number | undefined {
  const plain = plainNumberText(text.trim(), kind, regionDecimal);
  if (!plain) return undefined;
  const parsed = Number(plain);
  if (!Number.isFinite(parsed)) return undefined;
  const whole = kind === 'integer' ? Math.round(parsed) : parsed;
  return Math.min(max ?? Infinity, Math.max(min ?? -Infinity, whole));
}

/** A field that must hold a number, or one where empty means none, such as "Original" size. */
type NumberValue =
  | { value: number; onCommit(value: number): void; empty?: false }
  | { value: number | undefined; onCommit(value: number | undefined): void; empty: true };

/**
 * A NUMBER FIELD as a Mac's: a text field with no spin arrows that takes what is typed as a draft,
 * applies it on Return or when it loses focus, clamped once to its limits, and goes back to its
 * value on Escape or when the text is not a number. ↑ and ↓ step it. Typing "50" into a field
 * whose minimum is 10 is never cut to 10 at the "5".
 */
export function NumberField({
  value,
  onCommit,
  empty = false,
  min,
  max,
  step = 1,
  kind = 'integer',
  className = '',
  onKeyDown,
  onBlur,
  ...props
}: Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type' | 'min' | 'max' | 'step'
> &
  NumberValue & {
    min?: number;
    max?: number;
    step?: number;
    kind?: NumberKind;
  }) {
  const [draft, setDraft] = useState<string>();
  const shown = draft ?? (value === undefined ? '' : String(value));
  const apply = onCommit as (value: number | undefined) => void;
  const commit = (text: string) => {
    setDraft(undefined);
    if (empty && !text.trim()) {
      if (value !== undefined) apply(undefined);
      return;
    }
    const next = numberFromText(text, { min, max, kind });
    if (next !== undefined && next !== value) apply(next);
  };
  // a step of 0.1 adds no binary noise: 0.30000000000000004 reads 0.3
  const places = (String(step).split('.')[1] ?? '').length;
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (event.key === 'Enter' && draft !== undefined) {
      // the first Return applies the draft; a form's own Return acts on the value once it shows
      event.preventDefault();
      commit(draft);
    } else if (event.key === 'Escape' && draft !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      setDraft(undefined);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const base = numberFromText(shown, { min, max, kind }) ?? value ?? min ?? 0;
      const next = base + (event.key === 'ArrowUp' ? step : -step) * (event.shiftKey ? 10 : 1);
      commit(next.toFixed(places));
    }
  };
  return (
    <input
      {...props}
      type="text"
      inputMode={kind === 'integer' ? 'numeric' : 'decimal'}
      className={`number-field ${className}`}
      value={shown}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={keyDown}
      onBlur={(event) => {
        if (draft !== undefined) commit(draft);
        onBlur?.(event);
      }}
    />
  );
}
