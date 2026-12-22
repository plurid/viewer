import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { plural } from '@/domain/plural';
import { useEffect, useEffectEvent, useState } from 'react';
import type { FileEntry } from '@/domain/contracts';
import {
  formatOptimizationSize,
  optimizationOptionsSchema,
} from '@/domain/operations/optimization';
import type {
  OptimizationOptions,
  OptimizationPreset,
  OptimizationRecipe,
} from '@/domain/operations/optimization';
import { pdfEmailPreset } from '@/domain/operations/export-presets';
import type { PDFExportPreset } from '@/domain/operations/export-presets';
import { optimizationTargetBytes } from '@/domain/operations/optimization-target';
import { pathContains } from '@/domain/files/paths';
import { baseName } from '@/domain/workspaces/planes';
import { formatBytes } from '@/domain/files/entries';
import { Button, Dialog, Loading, Row, tryAgainLabel } from '@/renderer/ui/primitives';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { DestinationField } from '@/renderer/ui/DestinationField';
import { NumberField } from '@/renderer/ui/NumberField';
import { useHomeText } from '@/renderer/ui/PathLabel';
import { useExportJobs } from '@/renderer/operations/useExportJobs';
import { report } from '@/renderer/state/store';
import { useWorkspace } from '@/renderer/workspace/context';
import { useOptimizationSession } from './useOptimizationSession';
import { LimitChoice } from './LimitChoice';
import { OptimizationComparison } from './OptimizationComparison';
import { OneOptimizationResult, OptimizationResults } from './OptimizationResults';
import { RecipeMenu } from './RecipeMenu';
import './optimization.css';

const presets: { value: OptimizationPreset; label: string; detail: string }[] = [
  { value: 'balanced', label: tr('Balanced'), detail: tr('Looks the same, and takes less space.') },
  {
    value: 'small',
    label: tr('Smaller'),
    detail: tr('Takes the least space. Fine detail may soften.'),
  },
  {
    value: 'lossless',
    label: tr('Lossless'),
    detail: tr('Keeps every pixel, so it saves the least.'),
  },
];
const pixels = (value: number) => `${value.toLocaleString(currentLanguage())} px`;
/** The quality a size limit may go down to, until the person says another. */
const lowestQuality = 60;
/** A pause in typing or choosing before the copies are made again. */
const settleTime = 350;

/** What a size limit does, or what having none does. */
function limitDetail({ preset, targetSize }: OptimizationOptions, one: boolean): string {
  if (!targetSize) return one ? tr('The copy may be any size.') : tr('The copies may be any size.');
  if (preset === 'lossless') return tr('Lossless keeps every pixel, so a copy may stay larger.');
  return one ? tr('The copy takes no more than this.') : tr('Each copy takes no more than this.');
}

/** Common ancestry is displayed and explicitly selected, never stored in a recipe. */
export function optimizationRoot(files: readonly FileEntry[]): string | undefined {
  let root = files[0]?.parent;
  while (root && files.some((file) => !pathContains(root!, file.parent))) {
    root = root.slice(0, root.lastIndexOf('/'));
  }
  return root && root !== '/' ? root : undefined;
}
/** The options as they apply: Lossless leaves the pixel limits out, the others keep them. */
function applicableOptions({
  maximum,
  pdfImages,
  ...options
}: OptimizationOptions): OptimizationOptions {
  if (options.preset === 'lossless') return options;
  return {
    ...options,
    ...(maximum !== undefined ? { maximum } : {}),
    ...(pdfImages ? { pdfImages } : {}),
  };
}

/**
 * OPTIMIZE: smaller copies of pictures and PDFs, the originals kept. It works the copies out as it
 * opens and again as an option changes, so the person sees what they get before Save. Each option
 * is one row with its control at one edge; what does not apply is not there.
 */
export function OptimizeDialog({
  files,
  paneID,
  onClose,
  initial,
}: {
  files: FileEntry[];
  paneID?: string;
  onClose(): void;
  initial?: PDFExportPreset;
}) {
  const workspace = useWorkspace();
  const session = useOptimizationSession(files);
  const [options, setOptions] = useState<OptimizationOptions>(() =>
    initial
      ? { preset: pdfEmailPreset.preset, pdfImages: { maximum: pdfEmailPreset.maximum } }
      : { preset: 'balanced' },
  );
  // counts the changes: the same options chosen again are worked out again too
  const [change, setChange] = useState(0);
  const root = optimizationRoot(files);
  const nested = !!root && files.some((file) => file.parent !== root);
  const [preserveFolders, setPreserveFolders] = useState(nested);
  const [folder, setFolder] = useState(root ?? files[0]!.parent);
  const tracking = useExportJobs(session.jobs);
  const jobs = tracking.jobs;
  const saving = session.saving || tracking.working;
  const one = files.length === 1;
  const lossless = options.preset === 'lossless';
  const pdfs = files.some((file) => file.extension.toLowerCase() === 'pdf');
  const images = files.some((file) => file.extension.toLowerCase() !== 'pdf');
  const validation = optimizationOptionsSchema.safeParse(applicableOptions(options));
  const valid = validation.success ? validation.data : undefined;

  const prepare = useEffectEvent(() => {
    if (valid) void session.prepare(valid);
  });
  useEffect(() => {
    const timer = setTimeout(prepare, change ? settleTime : 0);
    return () => clearTimeout(timer);
  }, [change]);
  const replace = (next: OptimizationOptions) => {
    // A field that turns off as saving starts applies its draft then: what was seen is saved.
    if (saving) return;
    session.reset();
    setOptions(next);
    setChange((value) => value + 1);
  };
  const update = (patch: Partial<OptimizationOptions>) => replace({ ...options, ...patch });
  const chooseRecipe = (recipe: OptimizationRecipe) => {
    setPreserveFolders(recipe.preserveFolders && !!root);
    replace(recipe.options);
  };

  const selected = session.rows.filter((row) => row.selected && !row.exported);
  const ready = session.rows.filter((row) => row.candidate).length;
  const stopped = !session.preparing && session.rows.some((row) => row.stopped);
  const finished = !saving && session.rows.every((row) => row.exported);
  const saved = selected.reduce(
    (sum, { candidate }) =>
      sum + (candidate ? Math.max(0, candidate.inputBytes - candidate.outputBytes) : 0),
    0,
  );
  const status = one
    ? ''
    : session.preparing
      ? tr('{ready} of {total} ready', { ready, total: files.length })
      : saved
        ? tr('{formatOptimizationSize} smaller in all', {
            formatOptimizationSize: formatOptimizationSize(saved),
          })
        : '';
  let saveLabel = tr('Save Smaller Copies');
  if (one || selected.length === 1) saveLabel = tr('Save Smaller Copy');
  else if (selected.length)
    saveLabel = tr('Save {count} Smaller Copies', { count: selected.length });
  const compared =
    session.comparison &&
    session.rows.find((row) => row.candidate?.id === session.comparison?.id)?.candidate;
  const error =
    session.error ||
    tracking.problem ||
    (valid ? '' : tr('One of these numbers is out of range. Change it to go on.'));
  const shownError = useHomeText(error);
  const results = {
    session,
    jobs,
    options: valid,
    saving,
    onOpen: (file: string) => {
      void workspace
        .openPath(file, { paneID, linked: !!paneID, activate: true })
        .then(onClose)
        .catch(report);
    },
  };
  return (
    <Dialog
      wide
      title={
        one
          ? tr('Optimize “{name}”', { name: files[0]!.name })
          : tr('Optimize {files}', { files: plural(files.length, 'file') })
      }
      onClose={onClose}
      className={`optimize-dialog${one ? ' is-one' : ''}${compared ? ' is-comparing' : ''}`}
    >
      <div className="optimize-content">
        <div className="optimize-options">
          <Row
            as="div"
            label={tr('Compression')}
            detail={presets.find((preset) => preset.value === options.preset)?.detail}
            control={
              <ChoiceButton
                label={tr('Compression')}
                value={options.preset}
                choices={presets.map(({ value, label }) => ({ value, label }))}
                disabled={saving}
                onChoose={(value) => update({ preset: value as OptimizationPreset })}
              />
            }
          />
          {images && !lossless && (
            <Row
              as="div"
              label={tr('Longest side')}
              detail={
                options.maximum === undefined
                  ? tr('Keeps the picture’s size in pixels.')
                  : tr('A larger picture is scaled down to this.')
              }
              control={
                <LimitChoice
                  label={tr('Longest side')}
                  noneLabel={tr('As it is')}
                  common={[4096, 2048, 1600, 1080]}
                  format={pixels}
                  value={options.maximum}
                  onValue={(maximum) => update({ maximum })}
                  otherLabel={tr('Longest side in pixels')}
                  unit="px"
                  min={64}
                  max={32768}
                  disabled={saving}
                />
              }
            />
          )}
          {pdfs && !lossless && (
            <Row
              as="div"
              label={tr('Scanned pages')}
              detail={
                options.pdfImages
                  ? tr(
                      'Scans shrink to this many pixels. Text, drawings and signed PDFs don’t change.',
                    )
                  : tr('Keeps the scans in a PDF as sharp as they are.')
              }
              control={
                <LimitChoice
                  label={tr('Scanned pages')}
                  noneLabel={tr('As they are')}
                  common={[3200, 2400, 1600]}
                  format={pixels}
                  value={options.pdfImages?.maximum}
                  onValue={(maximum) =>
                    update({ pdfImages: maximum === undefined ? undefined : { maximum } })
                  }
                  otherLabel={tr('Longest side of a scan in pixels')}
                  unit="px"
                  min={256}
                  max={8192}
                  disabled={saving}
                />
              }
            />
          )}
          <Row
            as="div"
            label={tr('Size limit')}
            detail={limitDetail(options, one)}
            control={
              <LimitChoice
                label={tr('Size limit')}
                noneLabel={tr('None')}
                common={[200_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000]}
                format={(bytes) => formatBytes(bytes)}
                value={options.targetSize?.bytes}
                onValue={(bytes) =>
                  update({
                    targetSize:
                      bytes === undefined
                        ? undefined
                        : {
                            bytes,
                            minimumQuality: options.targetSize?.minimumQuality ?? lowestQuality,
                          },
                  })
                }
                otherLabel={tr('Size limit in megabytes')}
                unit="MB"
                kind="decimal"
                scale={1_000_000}
                min={optimizationTargetBytes.minimum}
                max={optimizationTargetBytes.maximum}
                disabled={saving}
              />
            }
          />
          {options.targetSize && !lossless && (
            <Row
              as="div"
              label={tr('Lowest quality')}
              detail={tr('Quality drops no further than this to meet the limit: 20 to 95.')}
              control={
                <NumberField
                  aria-label={tr('Lowest quality')}
                  min={20}
                  max={95}
                  disabled={saving}
                  value={options.targetSize.minimumQuality}
                  onCommit={(minimumQuality) =>
                    update({ targetSize: { ...options.targetSize!, minimumQuality } })
                  }
                />
              }
            />
          )}
          <DestinationField
            layout="row"
            label={tr('Save in')}
            path={folder}
            onChange={setFolder}
            disabled={saving}
          />
          {nested && root && (
            <Row
              className="optimize-preserve"
              label={tr('Keep the folders')}
              detail={tr('Copies go into the same folders as in {baseName}.', {
                baseName: baseName(root),
              })}
              control={
                <input
                  type="checkbox"
                  disabled={saving}
                  checked={preserveFolders}
                  onChange={(event) => setPreserveFolders(event.target.checked)}
                />
              }
            />
          )}
          {error && (
            <p className="dialog-error" role="alert">
              {trMessage(shownError)}
              {session.error && valid && !!selected.length && (
                <button
                  type="button"
                  onClick={() =>
                    void session.prepare(
                      valid,
                      selected.map((row) => row.file.path),
                    )
                  }
                >
                  {tryAgainLabel}
                </button>
              )}
            </p>
          )}
        </div>
        {one ? (
          <OneOptimizationResult {...results} />
        ) : (
          <OptimizationResults {...results} sourceRoot={preserveFolders ? root : undefined} />
        )}
        {!!session.reviewing && <Loading label={tr('Opening both…')} />}
        {session.comparison && compared && (
          <OptimizationComparison
            key={session.comparison.id}
            review={session.comparison}
            candidate={compared}
            onClose={session.clearReview}
          />
        )}
      </div>
      <footer>
        <RecipeMenu
          options={valid}
          preserveFolders={preserveFolders}
          disabled={saving}
          onChoose={chooseRecipe}
        />
        <span className="muted" role="status">
          {status}
        </span>
        <span className="toolbar-spacer" />
        {finished ? (
          <Button variant="primary" onClick={onClose}>
            {tr('Done')}
          </Button>
        ) : (
          <>
            {saving || (session.preparing && !one) ? (
              <button onClick={() => void session.cancel().catch(report)}>{tr('Stop')}</button>
            ) : (
              <button onClick={onClose}>{tr('Cancel')}</button>
            )}
            {stopped && !one && valid && (
              <button onClick={() => void session.prepare(valid)}>{tr('Continue')}</button>
            )}
            <Button
              variant="primary"
              disabled={session.preparing || saving || !selected.length || !folder.trim()}
              onClick={() => void session.save(folder, preserveFolders ? root : undefined)}
            >
              {saveLabel}
            </Button>
          </>
        )}
      </footer>
    </Dialog>
  );
}
