import { tr } from '@/domain/language/text';
import { useState } from 'react';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { NumberField } from '@/renderer/ui/NumberField';
import type { NumberKind } from '@/renderer/ui/NumberField';

const none = 'none';
const other = 'other';

/**
 * A limit in one control: none, a common value, or Other… with its number under it, at the same
 * edge. The value is in the option's own unit; `scale` is what one of the typed number's unit is.
 */
export function LimitChoice({
  label,
  noneLabel,
  common,
  format,
  value,
  onValue,
  otherLabel,
  unit,
  kind = 'integer',
  scale = 1,
  min,
  max,
  disabled,
}: {
  label: string;
  /** What the control says without a limit. */
  noneLabel: string;
  common: readonly number[];
  format(value: number): string;
  value: number | undefined;
  onValue(value: number | undefined): void;
  /** The accessible name of Other…'s number. */
  otherLabel: string;
  unit: string;
  kind?: NumberKind;
  scale?: number;
  min: number;
  max: number;
  disabled?: boolean;
}) {
  const [typing, setTyping] = useState(false);
  const typed = value !== undefined && (typing || !common.includes(value));
  const choose = (choice: string) => {
    setTyping(choice === other);
    if (choice === none) onValue(undefined);
    else if (choice === other) onValue(value ?? common[Math.floor(common.length / 2)]!);
    else onValue(Number(choice));
  };
  return (
    <div className="optimize-limit">
      <ChoiceButton
        label={label}
        value={value === undefined ? none : typed ? other : String(value)}
        choices={[
          { value: none, label: noneLabel },
          ...common.map((item) => ({ value: String(item), label: format(item) })),
          { value: other, label: tr('Other…') },
        ]}
        disabled={disabled}
        onChoose={choose}
      />
      {typed && (
        <span className="unit-field">
          <NumberField
            aria-label={otherLabel}
            value={value / scale}
            onCommit={(number) => onValue(Math.round(number * scale))}
            min={min / scale}
            max={max / scale}
            kind={kind}
            disabled={disabled}
          />
          <span>{unit}</span>
        </span>
      )}
    </div>
  );
}
