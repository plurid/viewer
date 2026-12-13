/** Exact decimal sums for displayed records. A comma by itself can be a decimal separator. */
export function decimalSum(values: readonly string[], grouping = false) {
  if (!values.length) return;
  let total = 0n,
    scale = 0;
  for (let value of values) {
    if (value.length > 80) return;
    if (grouping && /^[+-]?\d{1,3}(?:,\d{3})+\.\d+$/.test(value)) value = value.replaceAll(',', '');
    const parts = /^([+-]?)(\d+)(?:\.(\d{1,18}))?$/.exec(value);
    if (!parts) return;
    const fraction = parts[3] ?? '';
    const amount = BigInt(parts[2]! + fraction) * (parts[1] === '-' ? -1n : 1n);
    if (fraction.length > scale) {
      total *= 10n ** BigInt(fraction.length - scale);
      scale = fraction.length;
    }
    total += amount * 10n ** BigInt(scale - fraction.length);
  }
  const digits = String(total < 0n ? -total : total).padStart(scale + 1, '0');
  return (
    (total < 0n ? '-' : '') +
    (scale ? digits.slice(0, -scale) + '.' + digits.slice(-scale) : digits)
  );
}
export function equalDecimal(a: string, b: string) {
  const key = (value: string) =>
    decimalSum([value])
      ?.replace(/(\.\d*?)0+$/, '$1')
      .replace(/\.$/, '');
  return key(a) !== undefined && key(a) === key(b);
}
