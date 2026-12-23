import type { ObservedOperationLink } from '@/domain/files/relationships';
import type { Task } from './job-task';

/** Minimal durable provenance; bookmarks, staging paths and Undo internals stay private. */
export function observedLinks(tasks: Iterable<Task>): ObservedOperationLink[] {
  const result: ObservedOperationLink[] = [];
  for (const task of [...tasks].slice(-100).toReversed()) {
    const sources = new Map(
      task.request.expectedSources?.map((source) => [source.path, source.version]) ?? [],
    );
    const targets = new Map(task.undo.map((step) => [step.from, step]));
    for (let index = task.job.completed.length - 1; index >= 0; index--) {
      const item = task.job.completed[index];
      if (!item?.source || !item.destination || item.source === item.destination) continue;
      const source = sources.get(item.source),
        target = targets.get(item.destination);
      result.push({
        id: task.job.id + ':' + index,
        revision: task.job.revision,
        kind: task.job.kind,
        source: item.source,
        destination: item.destination,
        ...(source ? { sourceVersion: source } : {}),
        ...(target
          ? {
              targetVersion: {
                identity: target.identity,
                modified: target.modified,
                size: target.size,
              },
            }
          : {}),
      });
      if (result.length === 2000) return result.reverse();
    }
  }
  return result.reverse();
}
