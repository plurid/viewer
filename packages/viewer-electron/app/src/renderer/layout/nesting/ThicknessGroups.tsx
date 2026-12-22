import { tr } from '@/domain/language/text';
import type { GroupFigures } from '@/domain/fabrication/jobs';
import { combinedFigures } from '@/domain/fabrication/jobs';
import { countText, durationText, moneyText } from '@/domain/layout/nesting/format';

export interface ThicknessTab {
  key: string;
  label: string;
  files: number;
  /** Absent while its drawings are read, or when none has a quantity. */
  figures?: GroupFigures;
  reading: boolean;
  /** No sheet format is chosen for it. */
  unsheeted?: boolean;
  currency: string;
}

const sheetsText = (figures: GroupFigures) =>
  `${figures.estimated ? tr('About ') : ''}${countText(figures.sheets, 'sheet')}`;

/** One nesting per thickness: a tab for each, and their sheets, time and cost together. */
export function ThicknessGroups({
  groups,
  selected,
  choose,
}: {
  groups: readonly ThicknessTab[];
  selected: string;
  choose(key: string): void;
}) {
  const known = groups.flatMap((group) => (group.figures ? [group.figures] : []));
  const total = combinedFigures(known);
  const currencies = new Set(groups.map((group) => group.currency));
  const [currency] = currencies;
  return (
    <section className="nesting-thickness" aria-label={tr('By thickness')}>
      <div className="nesting-thickness-tabs" role="group" aria-label={tr('Thickness')}>
        {groups.map((group) => (
          <button
            type="button"
            key={group.key}
            aria-pressed={group.key === selected}
            aria-label={`${group.label}, ${countText(group.files, 'file')}`}
            onClick={() => choose(group.key)}
          >
            {group.label}
            <span className="muted"> · {countText(group.files, 'file')}</span>
          </button>
        ))}
      </div>
      <table className="nesting-thickness-table">
        <thead>
          <tr>
            <th scope="col">{tr('Thickness')}</th>
            <th scope="col">{tr('Sheets')}</th>
            <th scope="col">{tr('Pieces')}</th>
            <th scope="col">{tr('Time')}</th>
            <th scope="col">{tr('Cost')}</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <tr key={group.key} aria-current={group.key === selected ? 'true' : undefined}>
              <th scope="row">{group.label}</th>
              {group.figures ? (
                <>
                  <td>{sheetsText(group.figures)}</td>
                  <td>
                    {group.figures.placed < group.figures.pieces
                      ? tr('{placed} of {pieces}', {
                          placed: group.figures.placed,
                          pieces: group.figures.pieces,
                        })
                      : group.figures.pieces}
                  </td>
                  <td>{durationText(group.figures.minutes)}</td>
                  <td>{moneyText(group.figures.total, group.currency)}</td>
                </>
              ) : (
                <td colSpan={4} className="muted">
                  {group.reading
                    ? tr('Reading…')
                    : group.unsheeted
                      ? tr('No sheet format')
                      : tr('Nothing to nest')}
                </td>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">{tr('All')}</th>
            <td>{sheetsText(total)}</td>
            <td>{total.pieces}</td>
            <td>{durationText(total.minutes)}</td>
            <td>
              {currencies.size === 1
                ? moneyText(total.total, currency ?? '')
                : tr('Mixed currencies')}
            </td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}
