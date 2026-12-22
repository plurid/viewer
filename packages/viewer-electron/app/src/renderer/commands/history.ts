import { getState, savePatch } from '@/renderer/state/core';
import { changePreferences } from '@/renderer/state/preferences';
import { hasHiddenOffers, showHiddenOffers } from '@/renderer/workspace/workspace-offer';

/** Commands share the existing preference queue; command lines use saved session history. */
export function clearRecentCommands(): void {
  changePreferences((ui) => (ui.recentCommands.length ? { ...ui, recentCommands: [] } : ui));
}

/** Suggested actions forget what was chosen for each kind of file; the rules remain. */
export function forgetSuggestions(): void {
  changePreferences((ui) =>
    Object.keys(ui.suggestionHistory ?? {}).length ? { ...ui, suggestionHistory: {} } : ui,
  );
}

/** Insight cards dismissed in any folder show again, and so do dismissed workspace offers. */
export async function showHiddenInsights(): Promise<void> {
  changePreferences((ui) =>
    Object.keys(ui.insightsDismissed ?? {}).length ? { ...ui, insightsDismissed: {} } : ui,
  );
  if (hasHiddenOffers()) await showHiddenOffers();
}

export function clearLineHistory(): void {
  if (getState().saved.lineHistory?.length) savePatch({ lineHistory: [] });
}
