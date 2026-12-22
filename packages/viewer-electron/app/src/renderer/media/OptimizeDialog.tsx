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
  { value: 'balanced', label: 'Balanced', detail: 'Looks the same, and takes less space.' },
  { value: 'small', label: 'Smaller', detail: 'Takes the least space. Fine detail may soften.' },
  { value: 'lossless', label: 'Lossless', detail: 'Keeps every pixel, so it saves the least.' },
];
const pixels = (value: number) => `${value.toLocaleString('en-US')} px`;
/** The quality a size limit may go down to, until the person says another. */
const lowestQuality = 60;
/** A pause in typing or choosing before the copies are made again. */
const settleTime = 350;

/** What a size limit does, or what having none does. */
function limitDetail({ preset, targetSize }: OptimizationOptions, one: boolean): string {
  if (!targetSize) return one ? 'The copy may be any size.' : 'The copies may be any size.';
  if (preset === 'lossless') return 'Lossless keeps every pixel, so a copy may stay larger.';
  return one ? 'The copy takes no more than this.' : 'Each copy takes no more than this.';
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
      ? `${ready} of ${files.length} ready`
      : saved
        ? `${formatOptimizationSize(saved)} smaller in all`
        : '';
  let saveLabel = 'Save Smaller Copies';
  if (one || selected.length === 1) saveLabel = 'Save Smaller Copy';
  else if (selected.length) saveLabel = `Save ${selected.length} Smaller Copies`;
  const compared =
    session.comparison &&
    session.rows.find((row) => row.candidate?.id === session.comparison?.id)?.candidate;
  const error =
    session.error ||
    tracking.problem ||
    (valid ? '' : 'One of these numbers is out of range. Change it to go on.');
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
      title={`Optimize ${one ? `“${files[0]!.name}”` : `${files.length} files`}`}
      onClose={onClose}
      className={`optimize-dialog${one ? ' is-one' : ''}${compared ? ' is-comparing' : ''}`}
    >
      <div className="optimize-content">
        <div className="optimize-options">
          <Row
            as="div"
            label="Compression"
            detail={presets.find((preset) => preset.value === options.preset)?.detail}
            control={
              <ChoiceButton
                label="Compression"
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
              label="Longest side"
              detail={
                options.maximum === undefined
                  ? 'Keeps the picture’s size in pixels.'
                  : 'A larger picture is scaled down to this.'
              }
              control={
                <LimitChoice
                  label="Longest side"
                  noneLabel="As it is"
                  common={[4096, 2048, 1600, 1080]}
                  format={pixels}
                  value={options.maximum}
                  onValue={(maximum) => update({ maximum })}
                  otherLabel="Longest side in pixels"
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
              label="Scanned pages"
              detail={
                options.pdfImages
                  ? 'Scans shrink to this many pixels. Text, drawings and signed PDFs don’t change.'
                  : 'Keeps the scans in a PDF as sharp as they are.'
              }
              control={
                <LimitChoice
                  label="Scanned pages"
                  noneLabel="As they are"
                  common={[3200, 2400, 1600]}
                  format={pixels}
                  value={options.pdfImages?.maximum}
                  onValue={(maximum) =>
                    update({ pdfImages: maximum === undefined ? undefined : { maximum } })
                  }
                  otherLabel="Longest side of a scan in pixels"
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
            label="Size limit"
            detail={limitDetail(options, one)}
            control={
              <LimitChoice
                label="Size limit"
                noneLabel="None"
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
                otherLabel="Size limit in megabytes"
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
              label="Lowest quality"
              detail="Quality drops no further than this to meet the limit: 20 to 95."
              control={
                <NumberField
                  aria-label="Lowest quality"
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
            label="Save in"
            path={folder}
            onChange={setFolder}
            disabled={saving}
          />
          {nested && root && (
            <Row
              className="optimize-preserve"
              label="Keep the folders"
              detail={`Copies go into the same folders as in ${baseName(root)}.`}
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
              {shownError}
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
        {!!session.reviewing && <Loading label="Opening both…" />}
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
            Done
          </Button>
        ) : (
          <>
            {saving || (session.preparing && !one) ? (
              <button onClick={() => void session.cancel().catch(report)}>Stop</button>
            ) : (
              <button onClick={onClose}>Cancel</button>
            )}
            {stopped && !one && valid && (
              <button onClick={() => void session.prepare(valid)}>Continue</button>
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
