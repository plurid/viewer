/**
 * A JOB'S QUANTITIES AND THICKNESSES, RECONCILED. The request comes first: its message, then a
 * drawing's title block or parts list, as the model read them with their quotes, which Viewer
 * checks against the page text. A file name comes second, as a fallback and a cross-check. Where
 * two of them disagree, Viewer raises a finding and grades it like the model's, and never picks one
 * silently. A drawing of several separate pieces is never assumed to count sets or pieces: the
 * request decides, else the question is asked (docs/reference/fabrication.md).
 */
import { currentLanguage, tr } from '@/domain/language/text';
import type {
  FabricationAnswer,
  Finding,
  FindingKind,
  InventorySource,
  RequestPart,
} from './answer';
import type { UnreadValue } from './check';
import type { Grade, GradeJob } from './grade';
import type { AcceptedRequirement, RequirementVerification } from './requirements';
import { gradeRequirement, gradeTolerance } from './grade';
import { requestRequirement } from './requirements';
import { readJobName, thicknessText } from './names';

/** Where a value comes from, in the order Viewer takes it. */
export type ValueSource = 'request' | 'drawing' | 'name' | 'choice';
export interface PartQuantity {
  /** Sets of what the drawing holds, as nesting counts them. */
  sets: number;
  /** Pieces cut: the sets times the separate pieces the drawing holds. */
  pieces: number;
  source: ValueSource;
  quote?: string;
  requirements?: AcceptedRequirement[];
}
export interface PartThickness {
  value: number;
  source: ValueSource;
  quote?: string;
  requirements?: AcceptedRequirement[];
}
/** A DXF part as the job asks for it. */
export interface PartPlan {
  ref: string;
  path: string;
  name: string;
  /** Separate pieces the drawing holds: its outlines, or 1 when it was not measured. */
  pieces: number;
  quantity?: PartQuantity;
  thickness?: PartThickness;
  /** What the job leaves open, asked in place of a number. */
  question?: string;
}
/** A finding Viewer raised itself, graded as the model's are. */
export interface ViewerFinding {
  finding: Finding;
  grade: Grade;
  /** The DXF part it is about, when it is about one. */
  part?: string;
  /** What the request says, when the finding sets it against a drawing. */
  request?: { ref: string; value: number; quote: string | null };
  question?: string;
  /** What the answer leaves unread in the request. */
  unread?: UnreadValue;
}
export interface ReconcileJob {
  answer: FabricationAnswer;
  sources: readonly InventorySource[];
  /** Who read the job, as its findings name it: "Muse Spark". */
  reader?: string;
  /** The inventory, DXF parts and page text, as grading reads them. */
  grading: GradeJob;
  /** The separate pieces a DXF part holds, or undefined when it was not measured. */
  pieces(ref: string): number | undefined;
}

type Compared = Extract<FindingKind, 'thickness' | 'quantity'>;
interface Reading {
  source: ValueSource;
  value: number;
  /** The request or drawing it is read from, and its page; a name has neither. */
  ref?: string;
  page?: number;
  quote: string | null;
  requirements?: AcceptedRequirement[];
  problem?: string;
}
const amount = (kind: Compared, value: number) =>
  kind === 'thickness' ? thicknessText(value) : `${value} ${value === 1 ? 'piece' : 'pieces'}`;
/** Whether two values say the same: within the grading tolerance for a thickness; for a
 * quantity, the same count, or one the other times the pieces the drawing holds. */
function agree(kind: Compared, a: number, b: number, pieces: number): boolean {
  if (kind === 'thickness') return Math.abs(a - b) <= gradeTolerance;
  return a === b || a === b * pieces || b === a * pieces;
}

export function reconcileJob(job: ReconcileJob): { parts: PartPlan[]; findings: ViewerFinding[] } {
  const { answer } = job;
  const byRef = new Map(job.sources.map((source) => [source.ref, source]));
  const used = answer.findings.map((finding) => Number(finding.id.slice(1)));
  let next = Math.max(0, ...used) + 1;
  const findings: ViewerFinding[] = [];
  const parts: PartPlan[] = [];
  const drawingParts = new Map<string, Set<string>>();
  for (const { drawing, dxf } of answer.request) {
    if (!drawing || !dxf) continue;
    const refs = drawingParts.get(drawing.ref) ?? new Set<string>();
    refs.add(dxf);
    drawingParts.set(drawing.ref, refs);
  }
  const said = (kind: Compared, ref: string, drawing?: string) =>
    answer.findings.some(
      (finding) =>
        finding.kind === kind &&
        (finding.dxf
          ? finding.dxf.ref === ref
          : drawing !== undefined &&
            finding.drawing?.ref === drawing &&
            drawingParts.get(drawing)?.size === 1),
    );
  const grading = { ...job.grading, sources: job.sources };
  const raise = (entry: Omit<ViewerFinding, 'grade'>, grade: (finding: Finding) => Grade) => {
    if (next > 99) return;
    findings.push({ ...entry, grade: grade(entry.finding) });
  };
  const documentValue = (reading: Reading) => ({
    ref: reading.ref!,
    page: reading.page ?? 1,
    value: reading.value,
    quote: reading.quote,
    box: null,
    feature: null,
  });

  for (const source of job.sources) {
    if (source.kind !== 'dxf') continue;
    const asked = answer.request
      .map((part, index) => ({ part, index }))
      .filter(({ part }) => part.dxf === source.ref);
    const name = readJobName(source.name);
    const pieces = job.pieces(source.ref) ?? 1;
    const label = name.part ?? asked[0]?.part.part ?? source.name;
    const plan: PartPlan = { ref: source.ref, path: source.path, name: source.name, pieces };

    const readings = (kind: Compared): Partial<Record<ValueSource, Reading>> => {
      const result: Partial<Record<ValueSource, Reading>> = {};
      for (const origin of ['request', 'drawing'] as const) {
        const claims = asked
          .map(({ part, index }) => requestRequirement(part, index, origin, kind))
          .filter((claim) => claim !== undefined);
        if (!claims.length) continue;
        const checked = claims.map((claim) => gradeRequirement(claim, grading));
        const requirements = checked.filter(
          (item): item is AcceptedRequirement => item.status !== 'unverified',
        );
        const unread = checked.find(
          (item): item is Extract<RequirementVerification, { status: 'unverified' }> =>
            item.status === 'unverified',
        );
        const values = checked.map((item, index) =>
          item.status === 'unverified' ? claims[index]!.value! : item.value,
        );
        const passages = claims.map(
          (claim) =>
            `${claim.ref}:${claim.page}:${claim.quote?.normalize('NFKC').toLowerCase().replace(/\s+/g, '')}`,
        );
        const repeated = kind === 'quantity' && new Set(passages).size !== passages.length;
        const conflict = kind === 'thickness' && values.some((value) => value !== values[0]);
        const value =
          kind === 'quantity' ? values.reduce((sum, entry) => sum + entry, 0) : values[0]!;
        const problem =
          unread?.reason ??
          (repeated
            ? 'The same quoted quantity is listed more than once for this part.'
            : undefined) ??
          (conflict ? 'The source gives different thicknesses for this part.' : undefined) ??
          (kind === 'quantity' && value > 20_000
            ? 'The combined quantity exceeds 20,000 pieces.'
            : undefined);
        result[origin] = {
          source: origin,
          value,
          ref: claims[0]!.ref,
          page: claims[0]!.page,
          quote:
            claims
              .map((claim) => claim.quote)
              .filter(Boolean)
              .join('\n') || null,
          requirements,
          ...(problem ? { problem } : {}),
        };
      }
      const read = name[kind];
      if (read) result.name = { source: 'name', value: read.value, quote: read.text };
      return result;
    };

    for (const kind of ['thickness', 'quantity'] as const) {
      const { request, drawing, name: named } = readings(kind);
      // The request against the name, or the drawing against it when the request gives nothing.
      const against = request ?? drawing;
      if (
        against &&
        named &&
        !agree(kind, against.value, named.value, pieces) &&
        !said(kind, source.ref)
      )
        raise(
          {
            part: source.ref,
            finding: {
              id: `F${next++}`,
              kind,
              summary: `The ${against.source} asks for ${amount(kind, against.value)} of ${label}; its file name gives ${amount(kind, named.value)} (“${named.quote}”).`,
              drawing: documentValue(against),
              dxf: { ref: source.ref, value: named.value, axis: null, entities: [] },
              photo: null,
              proposal: null,
            },
          },
          (finding) => ({
            finding: finding.id,
            status: against.problem ? 'unverified' : 'confirmed',
            measured: named.value,
            entities: [],
            reason:
              against.problem ??
              `The name ${source.name} gives ${amount(kind, named.value)} (“${named.quote}”); the accepted ${against.source} requirement is ${amount(kind, against.value)}.`,
            tolerance: kind === 'thickness' ? gradeTolerance : 0,
            ...(against.requirements?.length === 1 ? { requirement: against.requirements[0] } : {}),
          }),
        );
      // The request against the drawing.
      if (
        request &&
        drawing &&
        !agree(kind, request.value, drawing.value, pieces) &&
        !said(kind, source.ref, drawing.ref)
      ) {
        const drawingName = byRef.get(drawing.ref!)?.name ?? drawing.ref!;
        raise(
          {
            part: source.ref,
            request: { ref: request.ref!, value: request.value, quote: request.quote },
            finding: {
              id: `F${next++}`,
              kind,
              summary: tr(
                'The request asks for {amount} of {label}; {drawingName} gives {amount2}.',
                {
                  amount: amount(kind, request.value),
                  label,
                  drawingName,
                  amount2: amount(kind, drawing.value),
                },
              ),
              drawing: documentValue(drawing),
              dxf: null,
              photo: null,
              proposal: null,
            },
          },
          (finding) => {
            const problem = request.problem ?? drawing.problem;
            return {
              finding: finding.id,
              status: problem ? 'unverified' : 'confirmed',
              entities: [],
              reason:
                problem ??
                `The request says “${request.quote}”; page ${drawing.page ?? 1} of ${drawingName} says “${drawing.quote}”.`,
              tolerance: kind === 'thickness' ? gradeTolerance : 0,
            };
          },
        );
      }
      const chosen = request ?? drawing ?? named;
      if (!chosen) continue;
      if (chosen.problem) {
        const question = tr('{name}: review its {kind}. {problem}', {
          name: source.name,
          kind,
          problem: chosen.problem,
        });
        plan.question = [plan.question, question].filter(Boolean).join(' ');
        if (
          !findings.some((entry) => entry.part === source.ref && entry.finding.kind === kind) &&
          !said(kind, source.ref)
        )
          raise(
            {
              part: source.ref,
              question,
              finding: {
                id: `F${next++}`,
                kind,
                summary: question.slice(0, 300),
                drawing: documentValue(chosen),
                dxf: { ref: source.ref, value: named?.value ?? null, axis: null, entities: [] },
                photo: null,
                proposal: null,
              },
            },
            (finding) => ({
              finding: finding.id,
              status: 'unverified',
              entities: [],
              reason: chosen.problem!,
              tolerance: kind === 'thickness' ? gradeTolerance : 0,
            }),
          );
        continue;
      }
      const quote = chosen.quote ?? undefined;
      const requirements = chosen.requirements?.length ? { requirements: chosen.requirements } : {};
      if (kind === 'thickness') {
        plan.thickness = {
          value: chosen.value,
          source: chosen.source,
          ...(quote ? { quote } : {}),
          ...requirements,
        };
        continue;
      }
      if (chosen.source === 'name') {
        // Only a name gives it: its count is taken as sets, and said to be so (part-values.ts).
        plan.quantity = {
          sets: chosen.value,
          pieces: chosen.value * pieces,
          source: 'name',
          ...(quote ? { quote } : {}),
          ...requirements,
        };
        continue;
      }
      if (chosen.value % pieces === 0) {
        plan.quantity = {
          sets: chosen.value / pieces,
          pieces: chosen.value,
          source: chosen.source,
          ...(quote ? { quote } : {}),
          ...requirements,
        };
        continue;
      }
      plan.question = tr(
        '{name} holds {pieces} separate pieces, and the {source} asks for {value}, which is not a whole number of sets. How many sets should be cut?',
        { name: source.name, pieces, source: chosen.source, value: chosen.value },
      );
      raise(
        {
          part: source.ref,
          question: plan.question,
          finding: {
            id: `F${next++}`,
            kind: 'quantity',
            summary: plan.question,
            drawing: documentValue(chosen),
            dxf: { ref: source.ref, value: named?.value ?? null, axis: null, entities: [] },
            photo: null,
            proposal: null,
          },
        },
        (finding) => ({
          finding: finding.id,
          status: 'unverified',
          entities: [],
          reason: tr(
            'Viewer does not choose between sets and pieces: {value} pieces of a drawing of {pieces} is {value2} sets.',
            {
              value: chosen.value,
              pieces,
              value2: (chosen.value / pieces).toLocaleString(currentLanguage(), {
                maximumFractionDigits: 2,
              }),
            },
          ),
          tolerance: 0,
        }),
      );
    }
    parts.push(plan);
  }
  unread(job, said, (entry, reason) =>
    raise({ ...entry, finding: { ...entry.finding, id: `F${next++}` } }, (finding) => ({
      finding: finding.id,
      status: 'unverified',
      entities: [],
      reason,
      tolerance: 0,
    })),
  );
  return { parts, findings };
}

/** A finding about what the answer leaves unread, before Viewer numbers it. */
type UnreadEntry = Omit<ViewerFinding, 'grade' | 'finding'> & { finding: Omit<Finding, 'id'> };
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Whether a request's part names a DXF part: its words hold the part its file name gives. */
function names(part: RequestPart, dxf: InventorySource): boolean {
  const named = plain(readJobName(dxf.name).part ?? dxf.name.replace(/\.dxf$/i, ''));
  return !!named && plain(part.part).includes(named);
}
/**
 * What the answer leaves unread in a request sent as text, each part apart, never with a number
 * of Viewer's own: a part it lists without a quantity, a DXF part no listed part is, and a listed
 * part that is a DXF part it does not name. A part the model already found a quantity of is left.
 */
function unread(
  job: ReconcileJob,
  said: (kind: Compared, ref: string) => boolean,
  raise: (entry: UnreadEntry, reason: string) => void,
): void {
  const request = job.sources.find((source) => source.kind === 'request');
  if (!request) return;
  const reader = job.reader ?? 'The model';
  const parts = job.answer.request;
  const again = 'Check the request or run the check again.';
  const finding = (summary: string, part: RequestPart | undefined, dxf?: InventorySource) => ({
    kind: 'quantity' as const,
    summary,
    drawing: {
      ref: part?.ref ?? request.ref,
      page: 1,
      value: null,
      quote: part?.quote ?? null,
      box: null,
      feature: null,
    },
    dxf: dxf ? { ref: dxf.ref, value: null, axis: null, entities: [] } : null,
    photo: null,
    proposal: null,
  });
  const noQuantity = (part: RequestPart, dxf?: InventorySource) => {
    if (dxf && said('quantity', dxf.ref)) return;
    raise(
      {
        unread: 'quantity',
        ...(dxf ? { part: dxf.ref } : {}),
        finding: finding(
          tr('{reader} did not read a quantity for {part} from the request. {again}', {
            reader,
            part: part.part,
            again,
          }),
          part,
          dxf,
        ),
      },
      tr('The answer lists {part} with no quantity, so nothing was compared.', { part: part.part }),
    );
  };
  const placed = new Set<RequestPart>();
  for (const dxf of job.sources.filter((source) => source.kind === 'dxf')) {
    const linked = parts.filter((part) => part.dxf === dxf.ref);
    const loose = parts.filter((part) => !part.dxf && names(part, dxf));
    for (const part of [...linked, ...loose]) placed.add(part);
    for (const part of linked) if (part.quantity === null) noQuantity(part, dxf);
    if (linked.length || said('quantity', dxf.ref)) continue;
    const name = readJobName(dxf.name).part ?? dxf.name;
    const [part] = loose;
    if (!part)
      raise(
        {
          unread: 'part',
          part: dxf.ref,
          finding: finding(
            tr('{reader} did not read {name} from the request. {again}', { reader, name, again }),
            undefined,
            dxf,
          ),
        },
        tr('The answer lists no part of the request for {name}, so nothing was compared.', {
          name: dxf.name,
        }),
      );
    else if (part.quantity === null) noQuantity(part, dxf);
    else
      raise(
        {
          unread: 'part',
          part: dxf.ref,
          finding: finding(
            tr('{reader} did not match {part} in the request to {name}. {again}', {
              reader,
              part: part.part,
              name: dxf.name,
              again,
            }),
            part,
            dxf,
          ),
        },
        tr('The answer lists {part} without its DXF, so its values are not used for {name}.', {
          part: part.part,
          name: dxf.name,
        }),
      );
  }
  for (const part of parts) if (!placed.has(part) && part.quantity === null) noQuantity(part);
}
