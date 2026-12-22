import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { OperationJob } from '@/domain/contracts';
import type { CheckFinding, CheckOutline, CheckSource } from '@/domain/fabrication/check';
import type { ThicknessGroup } from '@/domain/fabrication/names';
import type { RequirementClaim, RequirementVerification } from '@/domain/fabrication/requirements';
import type { ModelProvider } from '@/domain/services';
import type { CheckPhase, CheckSession } from './check';
import { checkSendingLabels } from '@/domain/fabrication/check';
import { correctionProposal, listText, savedPitches } from '@/domain/fabrication/plan';
import { namedRefs } from '@/domain/fabrication/answer';
import { CutSheets, useCutChoices } from './CutSheets';
import { findingRequirementKey, requirementUnit } from '@/domain/fabrication/requirements';
import { countText } from '@/domain/layout/nesting/format';
import { modelDataLabels, modelEndpoint, modelPermissionCovers } from '@/domain/models/permissions';
import { providerTakesImages } from '@/domain/models/providers';
import { fileName, findingGradeLabels } from '@/domain/tours/tour';
import { errorText } from '@/renderer/ui/error-text';
import { report, useViewer } from '@/renderer/state/store';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { overlayOpen } from '@/renderer/ui/modal';
import { Panel, PanelSection } from '@/renderer/ui/Panel';
import { Button, PathField, Row } from '@/renderer/ui/primitives';
import { useModelPermission } from '@/renderer/ui/models/ModelDataPermission';
import { startingSheets } from '@/renderer/layout/nesting/headless';
import { preparedNestings, subscribeNestings } from '@/renderer/layout/nesting/prepared';
import { useWorkspace } from '@/renderer/workspace/context';
import {
  cancelCheck,
  cancelHandoff,
  canStartCheckSave,
  checkCollapsed,
  checkSession,
  chooseCheckProvider,
  clockText,
  closeCheck,
  confirmRequirement,
  correctedCopies,
  exportHandoff,
  handoffNestings,
  playCheckTour,
  restoreEvidenceArrangement,
  reviewEvidence,
  runCheck,
  saveCorrection,
  stackEvidence,
  subscribeCheck,
  toggleCheckPanel,
} from './check';
import './check.css';

/** How an operation the check started stands, in words. */
function jobStatus(job: OperationJob | undefined, done: (job: OperationJob) => string): string {
  if (!job) return tr('Starting…');
  if (job.status === 'completed') return done(job);
  if (job.status === 'failed' || job.status === 'cancelled')
    return job.errors[0]?.message ?? (job.status === 'failed' ? tr('It failed.') : tr('Canceled.'));
  return job.detail ?? tr('Saving…');
}

/**
 * CHECK A LASER JOB: what will be sent, to which model and at which data level, then Run; the
 * findings with Viewer's grade and reason, each correction for review, the tour, the cut sheets and
 * the handoff (docs/guides/layout.md#check-a-laser-job). Its title bar collapses it to the title
 * and a short status, so the plane behind it shows.
 */
export function CheckPanel() {
  const current = useSyncExternalStore(subscribeCheck, checkSession);
  const collapsed = useSyncExternalStore(subscribeCheck, checkCollapsed);
  // the check belongs to the workspace it was opened in: in another, it waits as it was left
  const workspace = useViewer((state) => state.saved.activeWorkspace);
  if (!current || current.workspaceID !== workspace || current.viewPaneID) return null;
  return <CheckPanelBody current={current} collapsed={collapsed} />;
}

/** The phases that show what is sent and the model, before and around a run. */
const listingPhases: readonly CheckPhase[] = ['ready', 'drawing', 'asking', 'failed'];

/**
 * What the collapsed title bar says after the job: "2 findings, 1 confirmed", or the step that
 * runs and since when, such as the model reading or a thickness nesting for the export.
 */
function collapsedStatus(
  current: CheckSession,
  handoff: OperationJob | undefined,
): { text: string; since?: number } {
  const result = current.result;
  switch (current.phase) {
    case 'opening':
      return { text: tr('Listing the job’s files') };
    case 'comparing':
      return {
        text: tr('Comparing with the check at {clockText}', {
          clockText: clockText(current.checked ?? Date.now()),
        }),
      };
    case 'empty':
      return { text: tr('Nothing to check') };
    case 'ready':
      return {
        text: tr('Ready to check {countText}', {
          countText: countText(current.opening?.sources.length ?? 0, 'file'),
        }),
      };
    case 'drawing':
    case 'asking':
      return { text: current.progress ?? tr('Checking'), since: current.since };
    case 'failed':
      return { text: tr('Not checked') };
    case 'checked': {
      if (current.handoffProgress)
        return { text: current.handoffProgress, since: current.handoffSince };
      if (current.stale)
        return {
          text: tr('Changed since {clockText}', {
            clockText: clockText(current.checked ?? Date.now()),
          }),
        };
      if (current.handoff)
        return {
          text: jobStatus(handoff, (done) =>
            done.completed[0]?.destination ? tr('Handoff saved') : tr('Handoff location not known'),
          ),
        };
      const findings = result?.findings ?? [];
      const confirmed = findings.filter((item) => item.grade.status === 'confirmed').length;
      return {
        text: findings.length
          ? `${countText(findings.length, 'finding')}, ${confirmed} confirmed`
          : tr('No findings'),
      };
    }
  }
}

export function CheckPanelBody({
  current,
  collapsed,
  embedded = false,
}: {
  current: CheckSession;
  collapsed: boolean;
  embedded?: boolean;
}) {
  const workspace = useWorkspace();
  const handoff = useViewer((state) => state.jobs.find((entry) => entry.id === current.handoff));
  const destination =
    current.phase === 'checked' && handoff?.status === 'completed'
      ? handoff.completed[0]?.destination
      : undefined;
  const opening = current.opening;
  const job = opening?.job ?? current.nothing?.job;
  const status = collapsedStatus(current, handoff);
  return (
    <Panel
      className={`check-panel${embedded ? ' check-plane-panel' : ''}`}
      label={tr('Check {value}', { value: job ?? tr('laser job') })}
      title={job ? tr('Check {job}', { job }) : tr('Check Laser Job')}
      status={
        <>
          {status.text}
          <Elapsed since={status.since} />
        </>
      }
      collapsed={!embedded && collapsed}
      onCollapsedChange={embedded ? undefined : toggleCheckPanel}
      onClose={embedded ? undefined : () => closeCheck(current)}
      closeLabel={tr('Close the check')}
      footer={
        destination && (
          <>
            <div className="check-handoff-result">
              <p role="status">{tr('Saved “{fileName}”.', { fileName: fileName(destination) })}</p>
              <PathField path={destination} layout="line" />
            </div>
            <Button
              variant="secondary"
              onClick={() =>
                void workspace
                  .openPath(destination, {
                    workspaceID: current.workspaceID,
                    directory: true,
                    activate: true,
                  })
                  .catch(report)
              }
            >
              {tr('Open Handoff')}
            </Button>
          </>
        )
      }
      data-stale={current.phase === 'checked' && current.stale ? true : undefined}
      onKeyDown={(event) => {
        // a menu or dialog inside keeps its own Escape; a running tour takes it first
        if (embedded || event.key !== 'Escape' || event.defaultPrevented || overlayOpen()) return;
        event.preventDefault();
        event.stopPropagation();
        closeCheck(current);
      }}
    >
      {current.phase === 'opening' && (
        <p className="muted" role="status">
          {tr('Listing the job’s files…')}
        </p>
      )}
      {current.phase === 'comparing' && (
        <p className="muted" role="status">
          {tr('Comparing')} {job}
          {tr('’s files with the check at {clockText}…', {
            clockText: clockText(current.checked ?? Date.now()),
          })}
        </p>
      )}
      {current.phase === 'empty' && (
        <p className="check-summary" role="status">
          {current.nothing?.text}
        </p>
      )}
      {opening && listingPhases.includes(current.phase) && <Inventory current={current} />}
      {(current.phase === 'drawing' || current.phase === 'asking') && (
        <div className="check-progress" role="status">
          <span>
            {current.progress}
            <Elapsed since={current.since} />
          </span>
          <button type="button" onClick={() => cancelCheck(current)}>
            {tr('Cancel')}
          </button>
        </div>
      )}
      {current.phase === 'failed' && (
        <p className="error" role="alert">
          {trMessage(current.error)}
        </p>
      )}
      {current.phase === 'checked' && <Result current={current} />}
    </Panel>
  );
}

/** " · 34 s": how long the current step has run, counted each second. */
function Elapsed({ since }: { since?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === undefined) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [since]);
  if (since === undefined) return null;
  return <span className="tabular"> · {Math.max(0, Math.floor((now - since) / 1000))} s</span>;
}

/**
 * "“60” marked on the drawing", "“60” in a box from Muse Spark", "Feature: outline from SAM 3.1,
 * confidence 87%".
 */
function outlineText(outline: CheckOutline): string {
  const quoted = outline.quote ? tr('“{name}”', { name: outline.quote }) : tr('The text');
  const what =
    outline.kind !== 'text'
      ? tr('Feature: {label}', { label: outline.label })
      : outline.source === 'page-text'
        ? tr('{quoted} marked on the drawing', { quoted })
        : `${quoted} in a ${outline.label}`;
  const confidence =
    outline.confidence === undefined
      ? ''
      : tr(', confidence {round}%', { round: Math.round(outline.confidence * 100) });
  return `${what}${confidence}${outline.note ? `. ${outline.note}` : ''}`;
}

function sendingOf(source: CheckSource) {
  return tr(checkSendingLabels[source.sending]);
}

/** What will be sent, to which provider, at which data level; then Run. */
function Inventory({ current }: { current: CheckSession }) {
  const opening = current.opening!;
  const providers = useViewer((state) => state.settings.settings.providers);
  const pictures = providers.filter((provider) => providerTakesImages(provider.kind));
  const provider = pictures.find((item) => item.id === current.providerID);
  const running = current.phase === 'drawing' || current.phase === 'asking';
  return (
    <>
      <PanelSection title={tr('Sent to the model')}>
        <ul className="check-files">
          {opening.sources.map((source) => (
            <li key={source.ref} data-ref={source.ref}>
              <span className="check-file" title={source.path}>
                {source.name}
              </span>
              <span className="muted">{sendingOf(source)}</span>
            </li>
          ))}
        </ul>
        <p className="muted check-note">
          {tr(
            'The model sees each file by its name, never its folder. Viewer measures every DXF itself and grades each finding.',
          )}
        </p>
        {opening.skipped.length > 0 && (
          <p className="muted check-note">
            {tr('Left out: {map}.', {
              map: opening.skipped.map((item) => `${item.name} (${item.reason})`).join(', '),
            })}
          </p>
        )}
      </PanelSection>
      <PanelSection label={tr('Model')}>
        {pictures.length ? (
          <Row
            label={tr('Model')}
            detail={
              provider && (
                <>
                  {tr('Sends {images} to', { images: modelDataLabels.images })}{' '}
                  <span className="check-endpoint">{modelEndpoint(provider)}</span>.
                </>
              )
            }
            control={
              <ChoiceButton
                label={tr('Model to check with')}
                value={current.providerID ?? ''}
                placeholder={tr('Choose a model')}
                choices={pictures.map((item) => ({
                  value: item.id,
                  label: `${item.name} · ${item.model || 'no model ID'}`,
                }))}
                onChoose={(id) => chooseCheckProvider(id, current)}
                disabled={running}
              />
            }
          />
        ) : (
          <p className="check-note">
            {tr(
              'A check sends pictures, so it needs Meta, Gemini, OpenRouter or another Chat Completions model.',
            )}{' '}
            <button
              type="button"
              onClick={() => void window.viewer.openSettings('settings.providers').catch(report)}
            >
              {tr('Add a model in Settings')}
            </button>
          </p>
        )}
        {provider && <Permission provider={provider} running={running} current={current} />}
      </PanelSection>
    </>
  );
}

function Permission({
  provider,
  running,
  current,
}: {
  provider: ModelProvider;
  running: boolean;
  current: CheckSession;
}) {
  const { permission, loading } = useModelPermission(provider);
  const [busy, setBusy] = useState(false);
  const allowed = modelPermissionCovers(permission, provider, 'images');
  const count = current.opening!.sources.length;
  return (
    <>
      {!loading && !allowed && (
        <Row
          as="div"
          compact
          role="status"
          className="check-permission"
          label={
            permission
              ? tr('{name} may receive {value}; this check also sends pictures.', {
                  name: provider.name,
                  value: modelDataLabels[permission.level],
                })
              : tr('{name} may not receive file data yet.', { name: provider.name })
          }
          control={
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void window.viewer
                  .providerPermissionSet(provider.id, provider.endpoint, 'images')
                  .catch(report)
                  .finally(() => setBusy(false));
              }}
            >
              {tr('Allow pictures for {name}', { name: provider.name })}
            </Button>
          }
        />
      )}
      <footer className="check-actions">
        <button
          type="button"
          className="primary"
          disabled={running || loading || !allowed || !provider.model}
          title={
            !provider.model
              ? tr('Enter {name}’s model ID in Settings → Models.', { name: provider.name })
              : undefined
          }
          onClick={() => void runCheck(current)}
        >
          {current.phase === 'failed'
            ? tr('Run Again')
            : tr('Check {countText}', { countText: countText(count, 'File') })}
        </button>
      </footer>
    </>
  );
}

/**
 * When a result shown again was checked, "Checked at 22:14 · Run Again", or what changed in the
 * job since, which makes it out of date: then nothing below is acted on until it runs again.
 */
function Since({ current }: { current: CheckSession }) {
  const at = clockText(current.checked ?? Date.now());
  const again = (
    <button type="button" onClick={() => void runCheck(current)}>
      {tr('Run Again')}
    </button>
  );
  return current.stale ? (
    <div className="check-stale" role="status">
      <p>{tr('{stale} The findings below are from before.', { stale: current.stale })}</p>
      {again}
    </div>
  ) : (
    <p className="muted check-note check-since">
      {tr('Checked at {at} ·', { at })} {again}
    </p>
  );
}

function Result({ current }: { current: CheckSession }) {
  const result = current.result!;
  const jobs = useViewer((state) => state.jobs);
  const workspace = useWorkspace();
  const cuts = useCutChoices(current, jobs);
  const confirmed = result.findings.filter((item) => item.grade.status === 'confirmed').length;
  const notSent = [...current.problems, ...result.notSent];
  const stale = !!current.stale;
  const shownAgain = current.kept || stale;
  return (
    <>
      {shownAgain && <Since current={current} />}
      <PanelSection label={tr('Summary')}>
        <p className="check-summary">
          {result.summary
            ? namedRefs(result.summary, current.opening!.sources)
            : tr('The model gave no summary.')}
        </p>
        <p className="muted check-note">
          {result.provider.name} · {result.provider.model} · {result.seconds} s ·{' '}
          {result.findings.length
            ? tr('{countText}, {confirmed} confirmed', {
                countText: countText(result.findings.length, 'finding'),
                confirmed,
              })
            : tr('no findings')}
        </p>
        {notSent.length > 0 && (
          <p className="muted check-note">
            {tr('Not sent: {notSent}', {
              notSent: notSent.map((item) => trMessage(item)).join(' '),
            })}
          </p>
        )}
        <EvidenceActions current={current} />
      </PanelSection>
      {result.findings.length > 0 && (
        <PanelSection
          label={tr('Findings')}
          title={
            stale
              ? tr('Findings from {clockText}', {
                  clockText: clockText(current.checked ?? Date.now()),
                })
              : tr('Findings')
          }
        >
          <ol className="check-findings">
            {result.findings.map((item) => (
              <Finding key={item.finding.id} item={item} current={current} jobs={jobs} />
            ))}
          </ol>
        </PanelSection>
      )}
      {(result.requirements ?? []).some(({ claim }) => claim.key.startsWith('part:')) && (
        <PanelSection title={tr('Job requirements')}>
          {(result.requirements ?? [])
            .filter(({ claim }) => claim.key.startsWith('part:'))
            .map(({ claim, verification }) => (
              <RequirementReview
                key={claim.key}
                claim={claim}
                verification={verification}
                current={current}
              />
            ))}
        </PanelSection>
      )}
      {result.issues.length > 0 && (
        <PanelSection title={tr('Notes on the answer')}>
          <ul className="check-notes">
            {result.issues.map((issue) => (
              <li key={issue}>{trMessage(issue)}</li>
            ))}
          </ul>
        </PanelSection>
      )}
      <PanelSection title={tr('Tour')}>
        <p className="check-note">
          {result.tour.stops.length
            ? tr('{countText} through the job’s files, each finding with Viewer’s grade.', {
                countText: countText(result.tour.stops.length, 'stop'),
              })
            : tr('The answer plans no tour.')}
          {result.tour.skipped.length > 0 && ` ${result.tour.skipped.join(' ')}`}
        </p>
        <button
          type="button"
          disabled={stale || !result.tour.stops.length}
          onClick={(event) => {
            // the panel goes down to its title bar: focus stays in it, and comes back there
            event.currentTarget
              .closest('.check-panel')
              ?.querySelector<HTMLButtonElement>('.check-panel-toggle')
              ?.focus();
            playCheckTour(workspace, current);
          }}
        >
          {tr('Play the Tour')}
        </button>
      </PanelSection>
      <CutSheets cuts={cuts} />
      <Handoff current={current} jobs={jobs} edited={cuts.changed || cuts.busy} />
      {!shownAgain && (
        <footer className="check-actions">
          <button type="button" onClick={() => void runCheck(current)}>
            {tr('Run Again')}
          </button>
        </footer>
      )}
    </>
  );
}

function EvidenceActions({ current }: { current: CheckSession }) {
  const workspace = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const compare = () => {
    setBusy(true);
    setError('');
    void reviewEvidence(workspace, current)
      .catch((value: unknown) => setError(errorText(value)))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <div className="check-evidence-actions" aria-label={tr('Arrange evidence')}>
        <Button variant="secondary" disabled={!!current.stale || busy} onClick={compare}>
          {busy ? tr('Opening evidence…') : tr('Compare Evidence')}
        </Button>
        <Button
          variant="secondary"
          disabled={!!current.stale || busy || (current.evidencePaneIDs?.length ?? 0) < 2}
          onClick={() => {
            setError('');
            try {
              stackEvidence(workspace, current);
            } catch (value) {
              setError(errorText(value));
            }
          }}
        >
          {tr('Stack Evidence')}
        </Button>
        {current.evidenceBefore && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setError('');
              try {
                restoreEvidenceArrangement(workspace, current);
              } catch (value) {
                setError(errorText(value));
              }
            }}
          >
            {tr('Restore Arrangement')}
          </Button>
        )}
      </div>
      {error && (
        <p className="error check-note" role="alert">
          {trMessage(error)}
        </p>
      )}
    </>
  );
}

/** A source passage stays distinct from the person's decision about an unsupported reading. */
function RequirementReview({
  claim,
  verification,
  current,
}: {
  claim: RequirementClaim;
  verification: RequirementVerification;
  current: CheckSession;
}) {
  const workspace = useWorkspace();
  const label = useRef<HTMLSpanElement>(null);
  function closeForm() {
    setReviewing(false);
    setError('');
    label.current?.closest('summary')?.focus();
  }
  const [reviewing, setReviewing] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const source = current.opening?.sources.find((item) => item.ref === claim.ref);
  const part = current.opening?.sources.find((item) => item.ref === claim.part);
  const unit = requirementUnit(claim.kind);
  const accepted = verification.status === 'unverified' ? undefined : verification;
  const status =
    verification.status === 'source-verified'
      ? tr('Source verified')
      : verification.status === 'human-confirmed'
        ? tr('Human confirmed')
        : tr('Needs review');
  const parsed = /^\d+(?:[.,]\d+)?$/.test(value.trim())
    ? Number(value.trim().replace(',', '.'))
    : NaN;
  const valid =
    Number.isFinite(parsed) &&
    (unit === 'mm'
      ? parsed > 0 && parsed <= 1e9
      : Number.isInteger(parsed) && parsed >= 0 && parsed <= 20_000);
  const disabled = !!current.stale || busy || !source;
  return (
    <Disclosure
      variant="compact"
      className="check-requirement"
      group={`requirements-${current.opening?.id}-${current.viewPaneID ?? 'panel'}`}
      closeOnEscape
      defaultOpen={
        verification.status === 'unverified' &&
        current.result?.requirements?.find((entry) => entry.verification.status === 'unverified')
          ?.claim.key === claim.key
      }
      onOpenChange={(open) => {
        if (!open) setReviewing(false);
      }}
      summary={
        <>
          <span ref={label} className="check-requirement-label">
            {part?.name ?? claim.label ?? source?.name ?? tr('Requirement')} · {claim.kind}
          </span>
          <span className="check-requirement-status" data-status={verification.status}>
            {accepted ? `${accepted.value} ${accepted.unit} · ` : ''}
            {status}
          </span>
        </>
      }
    >
      <div className="check-requirement-body">
        <p className="muted check-note">
          {source?.name ?? tr('Source not found')} {tr('· page {page}', { page: claim.page })}
        </p>
        {claim.quote ? (
          <blockquote className="check-source-quote">{claim.quote}</blockquote>
        ) : (
          <p className="muted check-note">
            {tr('No quoted passage. Open the source to review it.')}
          </p>
        )}
        {verification.status === 'unverified' && (
          <p className="check-note">{trMessage(verification.reason)}</p>
        )}
        {part && (
          <p className="check-note">{tr('Associated part: {name}.', { name: part.name })}</p>
        )}
        <div className="check-evidence-actions">
          <Button
            variant="secondary"
            disabled={disabled}
            onClick={() => {
              if (!source) return;
              setError('');
              void workspace
                .openEvidence(
                  {
                    path: source.path,
                    version: source.version,
                    quote: claim.quote ?? '',
                    anchor:
                      source.sending === 'pages'
                        ? { kind: 'pdf', page: claim.page }
                        : { kind: 'text', line: 1, start: 0, end: 0 },
                  },
                  current.paneID ?? current.viewPaneID,
                )
                .catch((reason: unknown) => setError(errorText(reason)));
            }}
          >
            {tr('Open Source')}
          </Button>
          {!reviewing && (
            <Button
              variant="secondary"
              disabled={disabled}
              onClick={() => {
                setValue(
                  verification.status === 'human-confirmed' ? String(verification.value) : '',
                );
                setError('');
                setReviewing(true);
              }}
            >
              {verification.status === 'human-confirmed'
                ? tr('Edit Confirmation…')
                : tr('Confirm from Source…')}
            </Button>
          )}
        </div>
        {reviewing && (
          <form
            className="check-requirement-form"
            onKeyDownCapture={(event) => {
              if (event.key !== 'Escape' || event.defaultPrevented) return;
              event.preventDefault();
              event.stopPropagation();
              if (!busy) closeForm();
            }}
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (!valid || disabled) return;
              setBusy(true);
              setError('');
              void confirmRequirement(current, claim.key, parsed, unit)
                .then(closeForm)
                .catch((reason: unknown) => setError(errorText(reason)))
                .finally(() => setBusy(false));
            }}
          >
            <p className="check-note">
              {tr(
                'Enter the {kind} you read in the source and confirm that it applies to {part}.',
                { kind: claim.kind, part: part?.name ?? claim.label ?? tr('this requirement') },
              )}
            </p>
            <label className="check-requirement-value">
              <span>{tr('Value ({unit})', { unit })}</span>
              <input
                autoFocus
                inputMode="decimal"
                value={value}
                onChange={(event) => setValue(event.target.value)}
                disabled={disabled}
                placeholder={tr('Value from the source')}
                autoComplete="off"
              />
            </label>
            <div className="check-evidence-actions">
              <Button variant="primary" type="submit" disabled={disabled || !valid}>
                {busy ? tr('Confirming…') : tr('Confirm Value')}
              </Button>
              <Button variant="secondary" disabled={busy} onClick={closeForm}>
                {tr('Cancel')}
              </Button>
            </div>
            <p className="muted check-note">
              {tr('Recorded as your confirmation, separately from source verification.')}
            </p>
          </form>
        )}
        {error && (
          <p className="error check-note" role="alert">
            {trMessage(error)}
          </p>
        )}
      </div>
    </Disclosure>
  );
}

function Finding({
  item,
  current,
  jobs,
}: {
  item: CheckFinding;
  current: CheckSession;
  jobs: readonly OperationJob[];
}) {
  const [error, setError] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const workspace = useWorkspace();
  const { finding, grade, correction } = item;
  const requirement = grade.requirement?.status !== 'unverified' ? grade.requirement : undefined;
  const reviews = (current.result?.requirements ?? []).filter(({ claim }) =>
    (item.readings ?? [{ finding }]).some(
      (reading) => claim.key === findingRequirementKey(reading.finding.id),
    ),
  );
  const job = jobs.find((entry) => entry.id === current.corrections[finding.id]);
  const where = [
    item.names.drawing &&
      `${item.names.drawing}${finding.drawing?.page ? tr(', page {page}', { page: finding.drawing.page }) : ''}`,
    item.names.dxf,
    item.names.photo,
  ].filter(Boolean);
  return (
    <li className="check-finding">
      <div className="check-finding-head">
        <span className="tour-grade" data-grade={grade.status}>
          {item.question ? tr('Question') : findingGradeLabels[grade.status]}
        </span>
        <span className="check-finding-summary">
          {namedRefs(finding.summary, current.opening!.sources)}
        </span>
      </div>
      {grade.measured !== undefined && (
        <dl className="check-measurements">
          <div>
            <dt>{tr('Requirement')}</dt>
            <dd>{requirement ? `${requirement.value} ${requirement.unit}` : tr('Needs review')}</dd>
          </div>
          <div>
            <dt>
              {finding.kind === 'quantity' || finding.kind === 'thickness'
                ? tr('File name')
                : tr('DXF measured')}
            </dt>
            <dd>
              {grade.measured}{' '}
              {finding.kind === 'quantity'
                ? tr('pieces')
                : finding.kind === 'holes'
                  ? tr('holes')
                  : tr('mm')}
            </dd>
          </div>
        </dl>
      )}
      <div className="check-evidence-actions">
        <Button
          variant="secondary"
          disabled={!!current.stale || reviewing}
          onClick={() => {
            setError('');
            setReviewing(true);
            void reviewEvidence(workspace, current, item)
              .catch((value: unknown) => setError(errorText(value)))
              .finally(() => setReviewing(false));
          }}
        >
          {reviewing ? tr('Opening evidence…') : tr('Review Evidence')}
        </Button>
      </div>
      {reviews.map(({ claim, verification }) => (
        <RequirementReview
          key={claim.key}
          claim={claim}
          verification={verification}
          current={current}
        />
      ))}
      {item.readings ? (
        <ul className="check-readings" aria-label={tr('Readings of {id}', { id: finding.id })}>
          {item.readings.map((reading) => (
            <li key={reading.finding.id}>
              <span className="tour-grade" data-grade={reading.grade.status}>
                {findingGradeLabels[reading.grade.status]}
              </span>
              <span className="check-reason">
                {reading.finding.drawing?.quote ? `“${reading.finding.drawing.quote}”: ` : ''}
                {trMessage(reading.grade.reason)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="check-reason">{trMessage(grade.reason)}</p>
      )}
      {item.origin === 'viewer' && (
        <p className="muted check-note">
          {item.unread
            ? tr('Raised by Viewer, from what the answer leaves out of the request.')
            : tr('Raised by Viewer, comparing what the job itself says.')}
        </p>
      )}
      {where.length > 0 && <p className="muted check-note">{where.join(' · ')}</p>}
      {item.outlines.map((outline, index) => (
        <p key={`${outline.stop}-${index}`} className="muted check-note">
          {outlineText(outline)}
        </p>
      ))}
      {correction && (
        <div
          className="check-correction"
          aria-label={tr('Correction for {id}', { id: finding.id })}
        >
          <p>
            <strong>{tr('Proposed:')}</strong>{' '}
            {correctionProposal(correction.plan, correction.name)}.
          </p>
          {current.corrections[finding.id] && (
            <p className="check-note" role="status">
              {jobStatus(job, (done) => {
                const report = done.completed[0]?.correction;
                return report
                  ? tr('Saved: {replace}, measured again.', {
                      replace: savedPitches(report).replace(/^P/, 'p'),
                    })
                  : tr('Saved.');
              })}
            </p>
          )}
          {canStartCheckSave(current.corrections[finding.id], job) && (
            <button
              type="button"
              disabled={!!current.stale || saving}
              onClick={() => {
                setSaving(true);
                setError('');
                void saveCorrection(item, current)
                  .catch((value: unknown) => setError(errorText(value)))
                  .finally(() => setSaving(false));
              }}
            >
              {tr('Save {name}', { name: correction.name })}
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="error check-note" role="alert">
          {trMessage(error)}
        </p>
      )}
    </li>
  );
}

/** "6 mm is not nested yet: the export nests it first on 1250 × 2500 mm sheets." */
function missingText(missing: readonly ThicknessGroup<string>[]): string {
  const one = missing.length === 1;
  const sheets = new Set(missing.map((group) => startingSheets(group.thickness)));
  return (
    (one
      ? tr('{listText} is not nested yet: ', {
          listText: listText(missing.map((group) => group.label)),
        })
      : tr('{listText} are not nested yet: ', {
          listText: listText(missing.map((group) => group.label)),
        })) +
    (one
      ? tr('the export nests it first on {listText} sheets. ', { listText: listText([...sheets]) })
      : tr('the export nests them first on {listText} sheets. ', {
          listText: listText([...sheets]),
        })) +
    tr('To choose the sheets yourself, prepare the cut sheets and wait for Checked.')
  );
}

/**
 * The handoff: what the folder holds, then Export handoff; when a thickness is not nested yet,
 * Nest and export handoff nests it first, saying which thickness and how much while it runs.
 */
function Handoff({
  current,
  jobs,
  edited,
}: {
  current: CheckSession;
  jobs: readonly OperationJob[];
  edited: boolean;
}) {
  // a Layout plane checking a nesting changes what the export saves, and what it nests first
  const prepared = useSyncExternalStore(subscribeNestings, preparedNestings);
  const { nestings, notes, missing, hold } = handoffNestings(current, jobs, prepared);
  const job = jobs.find((entry) => entry.id === current.handoff);
  const available = canStartCheckSave(current.handoff, job);
  const corrections = correctedCopies(current, jobs).size;
  const files = current.opening!.sources.length + corrections;
  const sheets = nestings.map((nesting) =>
    tr('“{title}” on {sheets}', {
      title: nesting.title,
      sheets: countText(nesting.plan.sheets.length, 'sheet'),
    }),
  );
  return (
    <PanelSection title={tr('Handoff')}>
      <p className="check-note">
        {tr(
          'A folder for the shop: {countText} as evidence, the tour pointed at them, the check record',
          { countText: countText(files, 'file') },
        )}
        {sheets.length ? tr(', and {listText}', { listText: listText(sheets) }) : ''}.
      </p>
      {notes.map((note) => (
        <p key={note} className="muted check-note">
          {trMessage(note)}
        </p>
      ))}
      {available && (hold || edited || missing.length > 0) && (
        <p className="check-note">
          {hold ??
            (edited ? tr('Prepare the cut sheets to use your changes.') : missingText(missing))}
        </p>
      )}
      {job?.status === 'completed' && job.completed[0]?.destination ? null : current.handoff ? (
        <p className="check-note" role="status">
          {jobStatus(job, () =>
            tr('The handoff finished without a location. Check File Operations.'),
          )}
        </p>
      ) : null}
      {available &&
        (current.handoffProgress ? (
          <div className="check-progress" role="status">
            <span>
              {current.handoffProgress}
              <Elapsed since={current.handoffSince} />
            </span>
            <button type="button" onClick={() => cancelHandoff(current)}>
              {tr('Cancel')}
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={!!current.stale || !!hold || edited}
            onClick={() => void exportHandoff(current)}
          >
            {missing.length ? tr('Nest and Export Handoff') : tr('Export Handoff')}
          </button>
        ))}
      {current.handoffError && (
        <p className="error" role="alert">
          {trMessage(current.handoffError)}
        </p>
      )}
    </PanelSection>
  );
}
