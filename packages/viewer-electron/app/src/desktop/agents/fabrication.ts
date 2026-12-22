import type { AgentToolInput } from './tool-catalog';
import { sameSourceVersion, sourceVersion } from '@/domain/files/inspection';
import { CheckStore } from '@/desktop/fabrication/check-store';
import { hashListed } from '@/desktop/fabrication/inputs';
import { absolute, entry } from '@/desktop/files/filesystem';

const unavailable = () => new Error('No current fabrication check is available for that path.');

/** Use the index for discovery only. A check can cover files outside the requested folder. */
export async function readFabricationCheck(
  dataPath: string,
  input: AgentToolInput<'read_fabrication_check'>,
  authorize: (file: string) => Promise<string>,
  signal: AbortSignal,
) {
  const store = CheckStore.forProfile(dataPath);
  const target = absolute(input.path);
  const matches = (check: { folder: string; paths: string[] }) =>
    check.folder === target || check.paths.includes(target);
  try {
    const latest = (await store.list())
      .filter((check) => check.status === 'completed' && matches(check))
      .sort((a, b) => b.updated - a.updated)[0];
    if (!latest) throw unavailable();
    const check = await store.read(latest.id);
    if (
      !check?.result ||
      check.status !== 'completed' ||
      !matches(check) ||
      !check.sources.length ||
      check.result.id !== check.id
    )
      throw unavailable();
    const { sources, result } = check;
    const paths = new Set([check.folder, ...check.paths, ...sources.map((file) => file.path)]);
    const checkPaths = async () => {
      for (const file of paths) {
        signal.throwIfAborted();
        await authorize(file);
      }
    };
    await checkPaths();
    const access = async (files: readonly string[]) => {
      for (const file of files) await authorize(file);
    };
    for (const source of sources) {
      const expected = check.record?.inputs.find((item) => item.ref === source.ref)?.sha256;
      if (expected && (await hashListed(source.path, source.version, access, signal)) !== expected)
        throw unavailable();
    }
    await checkPaths();
    for (const source of sources) {
      signal.throwIfAborted();
      if (!sameSourceVersion(source.version, sourceVersion(await entry(source.path))))
        throw unavailable();
    }
    // Project fields explicitly. Provider settings, private notes and export paths stay in Viewer.
    const { offset, limit } = input;
    const end = offset + limit;
    return {
      id: check.id,
      updated: check.updated,
      summary: result.summary,
      sources: sources.map(({ ref, kind, path, version }) => ({ ref, kind, path, version })),
      totalParts: result.parts.length,
      totalFindings: result.findings.length,
      parts: result.parts
        .slice(offset, end)
        .map(({ ref, pieces, thickness, quantity, question }) => ({
          ref,
          pieces,
          thicknessMM: thickness?.value,
          sets: quantity?.sets,
          question,
        })),
      findings: result.findings.slice(offset, end).map(({ finding, origin, grade }) => ({
        id: finding.id,
        kind: finding.kind,
        origin,
        summary: finding.summary,
        status: grade.status,
        measured: grade.measured,
        reason: grade.reason,
        drawing: finding.drawing?.ref,
        dxf: finding.dxf?.ref,
      })),
      ...(end < Math.max(result.parts.length, result.findings.length) && { nextOffset: end }),
    };
  } catch {
    signal.throwIfAborted();
    // A missing check and one that would reveal a private source answer alike.
    throw unavailable();
  }
}
