/** The bars of an EAN-13 barcode, 95 modules, 1 for dark: enough to draw one for a reader. */
const left = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
];
/** Which of the two left-hand patterns each of digits 2 to 7 takes, by the first digit. */
const parity = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
];
const right = (digit: number) => [...left[digit]!].map((bit) => (bit === '1' ? '0' : '1')).join('');
const mirrored = (digit: number) => [...right(digit)].reverse().join('');

export function ean13Bars(digits: string): string {
  if (!/^\d{13}$/.test(digits)) throw new Error('An EAN-13 number has 13 digits.');
  const numbers = [...digits].map(Number);
  const pattern = parity[numbers[0]!]!;
  let bars = '101';
  for (let index = 1; index <= 6; index++)
    bars += pattern[index - 1] === 'L' ? left[numbers[index]!]! : mirrored(numbers[index]!);
  bars += '01010';
  for (let index = 7; index <= 12; index++) bars += right(numbers[index]!);
  return bars + '101';
}
