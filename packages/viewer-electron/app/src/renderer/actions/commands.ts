import { tr } from '@/domain/language/text';
import { getState } from '@/renderer/state/store';
import type { CommandContext, CommandDefinition } from '@/renderer/commands/registry';
import type { ActionContext } from '@/domain/services';
import { sendWindowEvent } from '@/renderer/app/window-events';
/** Who a plan was made for: a watch rule runs as the person, and was labeled “Your selection”. */
export function planOrigin(context: Pick<ActionContext, 'actor' | 'workspaceID'>): string {
  if (context.actor === 'agent') return tr('From an agent');
  return context.workspaceID === 'watch-rule' ? tr('Watch rule') : tr('Your selection');
}
export function requestAction(recipeID: string, context: CommandContext): void {
  sendWindowEvent('viewer:action-request', {
    recipeID,
    context: { ...context, selection: [...context.selection] },
  });
}
/** The same catalog supplies right-click, palette, native menu and agent-facing IDs. */
export function actionCommands(): CommandDefinition[] {
  return [
    ...getState().settings.settings.recipes.map((recipe) => ({
      id: 'recipe.' + recipe.id,
      label: () => tr(recipe.name) + '…',
      group: 'Actions',
      icon: 'rename' as const,
      aliases: [
        recipe.kind,
        recipe.name,
        ...(recipe.kind === 'book-name' ? ['book', 'bk', 'pdf', 'epub'] : []),
      ],
      shortcut: recipe.shortcut,
      when: (context: CommandContext) =>
        context.selection.length > 0 &&
        context.selection.some(
          (file) =>
            file.directory || !recipe.formats.length || recipe.formats.includes(file.extension),
        ),
      run: (context: CommandContext) => requestAction(recipe.id, context),
    })),
    {
      id: 'describe-task',
      label: 'Describe a Task…',
      group: 'Actions',
      icon: 'command' as const,
      aliases: ['ai', 'task', 'agent'],
      when: (context: CommandContext) => !!context.selection.length,
      // a recipe that exists: 'rename' could have been removed
      run: (context: CommandContext) => {
        const recipes = getState().settings.settings.recipes;
        requestAction(
          (recipes.find((recipe) => recipe.kind === 'rename') ?? recipes[0])?.id ?? 'rename',
          context,
        );
      },
    },
  ];
}
