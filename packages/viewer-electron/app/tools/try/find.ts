/** What a person asked to try: a check, a situation, a scene, or any command of the feature map. */
import type { Feature, FeatureCommand } from '@tools/features/catalog';
import type { Scene } from '@tools/review/types';
import { situations } from './situations';
import type { Situation } from './situations';

export type Trial =
  | { kind: 'situation'; situation: Situation; checks: readonly number[] }
  | { kind: 'scene'; scene: Scene }
  | { kind: 'command'; feature: Feature; command: FeatureCommand };

export interface Match {
  /** What `pnpm try` takes for it. */
  id: string;
  title: string;
}

const matchOf = (id: string, title: string): Match => ({ id, title });

/**
 * The one thing `query` names, or everything it could mean. A command opens in a scene that shows
 * it (`scenesOf`), which has the files it needs, or else on its own.
 */
export function findTrial(
  query: string,
  scenes: readonly Scene[],
  features: readonly Feature[],
  scenesOf: (command: FeatureCommand) => readonly string[] = () => [],
): Trial | Match[] {
  const wanted = query.trim().toLowerCase();
  if (/^\d+$/.test(wanted)) {
    const number = Number(wanted);
    const situation = situations.find((item) => item.checks.includes(number));
    return situation ? { kind: 'situation', situation, checks: [number] } : [];
  }
  const situation = situations.find((item) => item.id === wanted);
  if (situation) return { kind: 'situation', situation, checks: situation.checks };
  const scene = scenes.find((item) => item.id === wanted);
  if (scene) return { kind: 'scene', scene };
  for (const feature of features)
    for (const command of feature.commands)
      if (command.id.toLowerCase() === wanted) {
        const shown = scenes.find((item) => item.id === scenesOf(command)[0] && !item.blocked);
        return shown ? { kind: 'scene', scene: shown } : { kind: 'command', feature, command };
      }
  const words = wanted.split(/\s+/).filter(Boolean);
  const has = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  const matches = [
    ...situations
      .filter((item) => has(item.id + ' ' + item.title))
      .map((item) => matchOf(item.id, item.title)),
    ...scenes
      .filter((item) => has(item.id + ' ' + item.title))
      .map((item) => matchOf(item.id, item.title)),
    ...features.flatMap((feature) =>
      feature.commands
        .filter((command) => has(`${feature.name} ${command.label ?? ''} ${command.id}`))
        .map((command) => matchOf(command.id, command.label ?? feature.name)),
    ),
  ];
  const unique = [...new Map(matches.map((match) => [match.id, match])).values()];
  return unique.length === 1 ? findTrial(unique[0]!.id, scenes, features, scenesOf) : unique;
}
