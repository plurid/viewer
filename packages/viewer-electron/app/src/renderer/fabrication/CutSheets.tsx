import { tr, trMessage } from '@/domain/language/text';
import { useState } from 'react';
import { errorText } from '@/renderer/ui/error-text';
import type { OperationJob } from '@/domain/contracts';
import type { PartPlan } from '@/domain/fabrication/reconcile';
import { toCut, type CutChoice } from '@/domain/fabrication/cut-choices';
import { partValuesText, quantityText } from '@/domain/fabrication/part-values';
import { nestingLimits } from '@/domain/layout/nesting/plan';
import { PanelSection } from '@/renderer/ui/Panel';
import { Button } from '@/renderer/ui/primitives';
import { useWorkspace } from '@/renderer/workspace/context';
import { cutSheets, prepareCutSheets, type CheckSession } from './check';

type TextValues = { sets?: string; thickness?: string };

function inputs(part: PartPlan, draft: TextValues = {}) {
  const count = part.quantity;
  const gauge = part.thickness;
  const sets =
    count && count.source !== 'choice' ? undefined : (draft.sets ?? String(count?.sets ?? ''));
  const thickness =
    gauge && gauge.source !== 'choice'
      ? undefined
      : (draft.thickness ?? String(gauge?.value ?? ''));
  const choice: CutChoice = { ref: part.ref };
  const problems: string[] = [];
  if (sets !== undefined) {
    const limit = Math.floor(nestingLimits.pieces / part.pieces);
    const value = Number(sets);
    if (/^\d+$/.test(sets.trim()) && value >= 1 && value <= limit) choice.sets = value;
    else problems.push(tr('Enter 1 to {limit} whole sets.', { limit }));
  }
  if (thickness !== undefined) {
    const value = Number(thickness.trim().replace(',', '.'));
    if (/^\d+(?:[.,]\d+)?$/.test(thickness.trim()) && value > 0 && value <= nestingLimits.thickness)
      choice.thickness = value;
    else
      problems.push(
        tr('Enter a thickness above 0 and up to {thickness} mm.', {
          thickness: nestingLimits.thickness,
        }),
      );
  }
  const editable = sets !== undefined || thickness !== undefined;
  const changed =
    editable &&
    (problems.length > 0 ||
      (sets !== undefined && choice.sets !== count?.sets) ||
      (thickness !== undefined && choice.thickness !== gauge?.value));
  return { sets, thickness, choice, problems, editable, changed };
}

/** A decision is a whole number of sets and an explicit thickness. Never round a draft. */
export function useCutChoices(current: CheckSession, jobs: readonly OperationJob[]) {
  const workspace = useWorkspace();
  const [drafts, setDrafts] = useState<Record<string, TextValues>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { all, parts, copies } = cutSheets(current, jobs);
  const rows = all.map((part) => ({
    part,
    corrected: copies.has(part.path),
    values: toCut(part) ? inputs(part, drafts[part.ref]) : undefined,
  }));
  const choices = rows.flatMap(({ values }) => (values?.editable ? [values.choice] : []));
  const changed = rows.some(({ values }) => values?.changed);
  const disabled = !!current.stale || busy;
  const invalid = rows.some(({ values }) => !!values?.problems.length);
  const edit = (ref: string, value: TextValues) => {
    setError('');
    setDrafts((previous) => ({ ...previous, [ref]: { ...previous[ref], ...value } }));
  };
  const prepare = async () => {
    if (busy || disabled || invalid || !parts.length) return;
    setBusy(true);
    setError('');
    try {
      await prepareCutSheets(workspace, current, changed ? choices : []);
      setDrafts({});
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };
  return {
    rows,
    edit,
    changed,
    busy,
    error,
    disabled,
    invalid,
    prepare,
    hasParts: !!parts.length,
    editable: !!choices.length,
    touched: !!Object.keys(drafts).length,
  };
}

export function CutSheets({ cuts }: { cuts: ReturnType<typeof useCutChoices> }) {
  const { rows, edit, busy, disabled, invalid, hasParts, editable, touched, error, prepare } = cuts;
  return (
    <PanelSection title={tr('Cut sheets')}>
      {editable && (
        <p className="check-note">
          {tr(
            'Enter the missing values. Viewer records your choices separately from the source when you prepare the sheets.',
          )}
        </p>
      )}
      <ul className="check-parts">
        {rows.map(({ part, corrected, values }) => (
          <li key={part.ref} data-question={part.question ? true : undefined}>
            <span className="check-file">
              {corrected ? tr('{name}, corrected copy', { name: part.name }) : part.name}
            </span>
            <span className="muted">
              {part.question ??
                partValuesText(part) ??
                tr('The job gives no quantity or thickness.')}
            </span>
            {!values && <span className="muted">{tr('Left out of the cut sheets.')}</span>}
            {values?.editable && (
              <>
                <div className="check-cut-values">
                  {values.sets !== undefined && (
                    <label className="check-requirement-value">
                      <span>{tr('Sets')}</span>
                      <input
                        className="number-field"
                        inputMode="numeric"
                        value={values.sets}
                        disabled={disabled}
                        aria-label={tr('Sets for {name}', { name: part.name })}
                        autoComplete="off"
                        onChange={(event) => edit(part.ref, { sets: event.target.value })}
                      />
                    </label>
                  )}
                  {values.thickness !== undefined && (
                    <label className="check-requirement-value">
                      <span>{tr('Thickness (mm)')}</span>
                      <input
                        className="number-field"
                        inputMode="decimal"
                        value={values.thickness}
                        disabled={disabled}
                        aria-label={tr('Thickness (mm) for {name}', { name: part.name })}
                        autoComplete="off"
                        onChange={(event) => edit(part.ref, { thickness: event.target.value })}
                      />
                    </label>
                  )}
                </div>
                {values.choice.sets !== undefined && (
                  <span className="muted" role="status">
                    {quantityText({
                      sets: values.choice.sets,
                      pieces: values.choice.sets * part.pieces,
                    })}
                  </span>
                )}
                {touched && values.problems.length > 0 && (
                  <span className="error">{values.problems.join(' ')}</span>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      <Button
        variant="secondary"
        disabled={disabled || invalid || !hasParts}
        onClick={() => void prepare()}
      >
        {busy ? tr('Preparing…') : tr('Prepare Cut Sheets')}
      </Button>
      {error && (
        <p className="error check-note" role="alert">
          {trMessage(error)}
        </p>
      )}
    </PanelSection>
  );
}
