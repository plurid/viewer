/**
 * GRADING: each finding of a model's answer against Viewer's own measurement of the DXF it names.
 * Confirmed: Viewer measures the finding's DXF value and a verified or human-confirmed requirement
 * differs by more than the tolerance. The source-to-feature association remains for review.
 * Refuted: Viewer measures otherwise. Unverified: a requirement or measurement cannot be checked
 * (docs/reference/fabrication.md).
 */
import { currentLanguage, tr } from '@/domain/language/text';
import type { Finding, InventoryItem, InventorySource } from './answer';
import type {
  RequirementClaim,
  RequirementConfirmation,
  RequirementVerification,
} from './requirements';
import type { FindingGrade } from '@/domain/tours/tour';
import type { Hole, MeasureOutcome, Measurement } from './measure';
import { alignedAxis, holeOf, millimetreText, pitchBetween } from './measure';
import { readJobName } from './names';
import { findingRequirement, verifyRequirement } from './requirements';

/** Millimetres between two lengths that count as the same; counts must match exactly. */
export const gradeTolerance = 0.05;

export interface Grade {
  finding: string;
  /** The grades a tour shows (`findingGrades`). */
  status: FindingGrade;
  /** Viewer's own value, in millimetres or pieces, when it measured one. */
  measured?: number;
  /** What Viewer measured, for the preview to highlight. */
  entities: string[];
  /** The values and the reason, in a sentence or two. */
  reason: string;
  tolerance: number;
  /** Source evidence and human confirmation remain distinguishable from DXF measurement. */
  requirement?: RequirementVerification;
}
/** What grading reads, resolved by ref: the job's inventory, its DXF measurements and page text. */
export interface GradeJob {
  inventory: readonly InventoryItem[];
  sources?: readonly InventorySource[];
  /** Only the desktop supplies accepted, source-bound human confirmations. */
  confirmations?: readonly RequirementConfirmation[];
  /** A DXF part's file name and measurement. */
  dxf(ref: string): { name: string; outcome: MeasureOutcome } | undefined;
  /** A drawing or request page's text; undefined when the page has none, such as a scan. */
  text?(ref: string, page: number): string | undefined;
  /** Millimetres; `gradeTolerance` unless given. */
  tolerance?: number;
}

export function gradeRequirement(claim: RequirementClaim, job: GradeJob): RequirementVerification {
  return verifyRequirement(claim, {
    source: job.sources?.find((source) => source.ref === claim.ref),
    text: job.text?.(claim.ref, claim.page),
    confirmation: job.confirmations?.find((item) => item.key === claim.key),
  });
}

/** What a value counts. */
type Unit = 'mm' | 'pieces' | 'holes';
const nouns: Record<Exclude<Unit, 'mm'>, [one: string, many: string]> = {
  pieces: ['piece', 'pieces'],
  holes: ['hole', 'holes'],
};
/** "50 mm", "12.5 mm", "4 pieces". */
function amount(value: number, unit: Unit): string {
  if (unit === 'mm') return `${Number(value.toFixed(3)).toLocaleString(currentLanguage())} mm`;
  const [one, many] = nouns[unit];
  return `${value.toLocaleString(currentLanguage())} ${value === 1 ? one : many}`;
}
/** "50 mm", "12.5 mm": a length as the drawing gives it. */
export const lengthText = (value: number) => amount(value, 'mm');
interface Reading {
  value: number;
  unit: Unit;
  /** "Viewer measured 48.00 mm between holes 1 and 2 along x". */
  lead: string;
  entities: string[];
}

export function gradeFinding(finding: Finding, job: GradeJob): Grade {
  const tolerance = job.tolerance ?? gradeTolerance;
  const claim = findingRequirement(finding);
  const requirement = claim && gradeRequirement(claim, job);
  const verdict = (status: FindingGrade, reason: string, reading?: Reading): Grade => ({
    finding: finding.id,
    status,
    ...(reading ? { measured: reading.value } : {}),
    entities: reading?.entities ?? [],
    reason,
    tolerance: reading?.unit === 'mm' ? tolerance : 0,
    ...(requirement ? { requirement } : {}),
  });
  const unverified = (reason: string, reading?: Reading) => verdict('unverified', reason, reading);
  const byRef = new Map(job.inventory.map((item) => [item.ref, item]));

  if (!finding.dxf)
    return unverified(
      finding.photo
        ? 'Only a photo shows this; Viewer measures DXF drawings.'
        : 'The finding names no DXF part, so Viewer has nothing to measure.',
    );
  if (finding.kind === 'material' || finding.kind === 'other')
    return unverified(
      finding.kind === 'material'
        ? 'Viewer does not measure material; check it against the request.'
        : 'Viewer has no measurement for this kind of finding.',
    );
  const part = byRef.get(finding.dxf.ref);
  const read = part?.kind === 'dxf' ? job.dxf(part.ref) : undefined;
  if (!part || !read)
    return unverified(tr('{ref} is not a DXF part in this job.', { ref: finding.dxf.ref }));

  const reading =
    finding.kind === 'thickness' || finding.kind === 'quantity'
      ? nameReading(finding.kind, read.name)
      : read.outcome.status === 'refused'
        ? read.outcome.reason
        : measuredReading(finding, read.outcome.measurement, read.name);
  if (typeof reading === 'string') return unverified(reading);

  if (!requirement || requirement.status === 'unverified')
    return unverified(
      `${reading.lead}; ${requirement?.reason ?? 'there is no requirement to compare.'}`,
      reading,
    );
  const said = requirement.value,
    claimed = finding.dxf.value;
  const limit = reading.unit === 'mm' ? tolerance : 0;
  const fromRequest =
    finding.drawing !== null && byRef.get(finding.drawing?.ref ?? '')?.kind === 'request';
  if (claimed === null)
    return unverified(
      tr(
        fromRequest
          ? '{lead}; the accepted request requirement is {amount}, and the finding gives no DXF value.'
          : '{lead}; the accepted drawing requirement is {amount}, and the finding gives no DXF value.',
        { lead: reading.lead, amount: amount(said, reading.unit) },
      ),
      reading,
    );
  if (Math.abs(reading.value - said) <= limit)
    return verdict(
      'refuted',
      tr(
        fromRequest
          ? '{lead}, matching the accepted request requirement: there is no mismatch.'
          : '{lead}, matching the accepted drawing requirement: there is no mismatch.',
        { lead: reading.lead },
      ),
      reading,
    );
  if (Math.abs(reading.value - claimed) > limit)
    return verdict(
      'refuted',
      tr('{lead}, not the {amount} the finding gives.', {
        lead: reading.lead,
        amount: amount(claimed, reading.unit),
      }),
      reading,
    );
  return verdict(
    'confirmed',
    requirement.status === 'human-confirmed'
      ? tr('{lead}; you confirmed {amount}. Review that it applies to the highlighted part.', {
          lead: reading.lead,
          amount: amount(said, reading.unit),
        })
      : tr(
          fromRequest
            ? '{lead}; the quoted request requirement states {amount}. Review that it applies to the highlighted part.'
            : '{lead}; the quoted drawing requirement states {amount}. Review that it applies to the highlighted part.',
          { lead: reading.lead, amount: amount(said, reading.unit) },
        ),
    reading,
  );
}

/** The holes a finding's entities name, each once, or why they name none. */
function holesNamed(
  entities: readonly string[],
  measurement: Measurement,
  name: string,
): Hole[] | string {
  const holes: Hole[] = [];
  for (const entity of entities) {
    const hole = holeOf(measurement, entity);
    if (!hole) return tr('Entity {entity} is not a hole in {name}.', { entity, name });
    if (!holes.includes(hole)) holes.push(hole);
  }
  return holes;
}

function measuredReading(
  finding: Finding,
  measurement: Measurement,
  name: string,
): Reading | string {
  const dxf = finding.dxf!;
  if (finding.kind === 'pitch' || finding.kind === 'diameter') {
    const holes = holesNamed(dxf.entities, measurement, name);
    if (typeof holes === 'string') return holes;
    const wanted = finding.kind === 'pitch' ? 2 : 1;
    if (holes.length !== wanted)
      return wanted === 2
        ? tr('A pitch needs two holes; the finding names {count}.', {
            count: holes.length,
          })
        : tr('A diameter needs one hole; the finding names {count}.', {
            count: holes.length,
          });
    const entities = holes.flatMap((hole) => hole.entities);
    if (finding.kind === 'diameter') {
      const [hole] = holes;
      return {
        value: hole!.diameter,
        unit: 'mm',
        lead: tr('Viewer measured {length} across hole {number}', {
          length: millimetreText(hole!.diameter),
          number: hole!.number,
        }),
        entities,
      };
    }
    const [a, b] = holes as [Hole, Hole];
    const axis = dxf.axis ?? alignedAxis(a, b);
    const value = pitchBetween(a, b, axis);
    return {
      value,
      unit: 'mm',
      lead: tr(
        axis === 'x'
          ? 'Viewer measured {length} between holes {number} and {number2} along x'
          : axis === 'y'
            ? 'Viewer measured {length} between holes {number} and {number2} along y'
            : 'Viewer measured {length} between holes {number} and {number2} center to center',
        {
          length: millimetreText(value),
          number: a.number,
          number2: b.number,
        },
      ),
      entities,
    };
  }
  const named = new Set(dxf.entities);
  const outlines = named.size
    ? measurement.outlines.filter((outline) => outline.entities.some((id) => named.has(id)))
    : measurement.outlines;
  if (!outlines.length)
    return tr('Entities {entities} are not an outline in {name}.', {
      entities: dxf.entities.join(', '),
      name,
    });
  const one = outlines.length === 1 ? outlines[0]! : undefined;
  const entities = outlines.flatMap((outline) => outline.entities);
  if (finding.kind === 'holes') {
    const count = measurement.holes.filter((hole) =>
      outlines.some((outline) => outline.number === hole.outline),
    ).length;
    return {
      value: count,
      unit: 'holes',
      lead: one
        ? tr('Viewer counted {amount} in outline {number}', {
            amount: amount(count, 'holes'),
            number: one.number,
          })
        : tr('Viewer counted {amount} in the drawing', { amount: amount(count, 'holes') }),
      entities,
    };
  }
  if (dxf.axis !== 'x' && dxf.axis !== 'y')
    return 'A size finding needs its axis: x for the width, y for the height.';
  const bounds = one?.bounds ?? measurement.bounds;
  const value = dxf.axis === 'x' ? bounds.max.x - bounds.min.x : bounds.max.y - bounds.min.y;
  return {
    value,
    unit: 'mm',
    lead:
      dxf.axis === 'x'
        ? tr('Viewer measured {length} for the width of {place}', {
            length: millimetreText(value),
            place: one ? tr('outline {number}', { number: one.number }) : tr('the drawing'),
          })
        : tr('Viewer measured {length} for the height of {place}', {
            length: millimetreText(value),
            place: one ? tr('outline {number}', { number: one.number }) : tr('the drawing'),
          }),
    entities,
  };
}

/** A thickness or quantity is checked against what the DXF's file name says. */
function nameReading(kind: 'thickness' | 'quantity', name: string): Reading | string {
  const job = readJobName(name);
  const value = job[kind];
  if (!value) return job.notes[0] ?? tr('{name} does not give its {kind}.', { name, kind });
  const unit = kind === 'thickness' ? 'mm' : 'pieces';
  return {
    value: value.value,
    unit,
    lead: tr('The name {name} gives {amount} (“{text}”)', {
      name,
      amount: amount(value.value, unit),
      text: value.text,
    }),
    entities: [],
  };
}
