import { ReaderRefusal } from '@/domain/previews/reader-problem';
import { coordinate, invalid } from './plot';

export const badFormat = () =>
  new ReaderRefusal(
    'The plot uses an unsupported coordinate format. Export a metric plot with explicit coordinates.',
  );
export const incomplete = () =>
  new ReaderRefusal('The plot file ends before the drawing is complete.');
export const units = (name: string) => (name === 'IN' || name === 'INCH' ? 25.4 : 1);

export class PlotFormat {
  scale = 0;
  integer = 0;
  precision = 0;
  trailing = false;
  number(token: string | undefined, previous: number) {
    if (!token) return previous;
    if (!this.scale) throw badFormat();
    if (token.includes('.')) return coordinate(Number(token) * this.scale);
    if (!this.integer || !this.precision) throw badFormat();
    const digits = token.replace(/^[+-]/u, '');
    if (!digits || digits.length > this.integer + this.precision) throw invalid();
    const raw = this.trailing ? digits.padEnd(this.integer + this.precision, '0') : digits;
    return coordinate(
      ((token.startsWith('-') ? -1 : 1) * Number(raw) * this.scale) / 10 ** this.precision,
    );
  }
}
