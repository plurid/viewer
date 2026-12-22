import { tr } from '@/domain/language/text';
import type { CSSProperties } from 'react';
import type { Look } from '@/domain/contracts';

/** Space colours that suit each appearance: quiet, so planes and their text stay the focus. */
const spaceSwatches = {
  dark: [
    [tr('Graphite'), '#1e2024'],
    [tr('Midnight'), '#141a24'],
    [tr('Ocean'), '#0f2633'],
    [tr('Forest'), '#12241b'],
    [tr('Plum'), '#221a2c'],
    [tr('Wine'), '#2a161b'],
    [tr('Umber'), '#2a2219'],
    [tr('Slate'), '#262c33'],
  ],
  light: [
    [tr('Paper'), '#f7f5f0'],
    [tr('Mist'), '#eef2f5'],
    [tr('Sky'), '#e6f0f8'],
    [tr('Mint'), '#e8f4ec'],
    [tr('Lavender'), '#f0ecf7'],
    [tr('Rose'), '#f8ecee'],
    [tr('Sand'), '#f5efe4'],
    [tr('Stone'), '#ebebeb'],
  ],
} as const;
/**
 * A space colour: the automatic colour (the appearance's, or a workspace's general one),
 * swatches for the appearance, and a colour of one's own from the system picker.
 */
export function ColorField({
  label,
  value,
  look,
  automatic,
  automaticColor,
  onChange,
  onPick = onChange,
}: {
  label: string;
  /** `#rrggbb`, or empty for the automatic colour. */
  value: string;
  look: Look;
  /** The automatic choice's name: "Automatic", "General color". */
  automatic: string;
  /** What the automatic choice is now, shown on it and offered first by the picker. */
  automaticColor?: string;
  onChange(value: string): void;
  /** The system picker can send several values while the person is choosing. */
  onPick?(value: string): void;
}) {
  const swatches = spaceSwatches[look];
  const own = !!value && !swatches.some(([, color]) => color === value);
  const swatch = (color: string) => ({ '--swatch': color }) as CSSProperties;
  return (
    <div className="color-field" role="group" aria-label={label}>
      <button
        type="button"
        className="color-automatic"
        aria-pressed={!value}
        title={automaticColor ? `${automatic} (${automaticColor})` : automatic}
        onClick={() => onChange('')}
      >
        {automaticColor && <span className="color-dot" style={swatch(automaticColor)} />}
        {automatic}
      </button>
      {swatches.map(([name, color]) => (
        <button
          key={color}
          type="button"
          className="color-swatch"
          aria-label={name}
          aria-pressed={value === color}
          title={`${name} (${color})`}
          style={swatch(color)}
          onClick={() => onChange(color)}
        />
      ))}
      <label
        className="color-swatch color-own"
        data-selected={own}
        title={own ? tr('Your color ({value})', { value }) : tr('A color of your own')}
        style={own ? swatch(value) : undefined}
      >
        <input
          type="color"
          aria-label={tr('Custom color')}
          value={value || automaticColor || '#272a30'}
          onChange={(event) => onPick(event.target.value.toLowerCase())}
        />
      </label>
    </div>
  );
}
