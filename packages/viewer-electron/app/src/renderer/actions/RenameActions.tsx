import { tr } from '@/domain/language/text';
import type { CommandContext } from '@/renderer/commands/registry';
import { useCommands, useCommandRevision } from '@/renderer/commands/context';
import { report, useViewer } from '@/renderer/state/store';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';

/** Reuse captured command targets and the normal proposal/review flow from manual rename. */
export function RenameActions({
  context,
  disabled,
  onChoose,
}: {
  context: CommandContext;
  disabled: boolean;
  onChoose(): void;
}) {
  const registry = useCommands();
  useCommandRevision(context.paneID);
  const recipes = useViewer((state) => state.settings.settings.recipes);
  const ids = ['rename', 'book-name', 'batch-rename'].flatMap((kind) =>
    recipes.filter((recipe) => recipe.kind === kind).map((recipe) => 'recipe.' + recipe.id),
  );
  const commands = registry.list({
    paneID: context.paneID,
    scope: 'files',
    context,
    ids,
  });
  if (!commands.length) return null;
  return (
    // an action menu: it always shows its placeholder, and a choice runs the action
    <ChoiceButton
      className="rename-action-select"
      label={tr('Rename actions')}
      disabled={disabled}
      value=""
      placeholder={tr('Rename Actions…')}
      choices={ids.flatMap((id) => {
        const command = commands.find((command) => command.id === id);
        return command ? [{ value: id, label: command.label }] : [];
      })}
      onChoose={(id) => {
        const command = commands.find((command) => command.id === id);
        if (!command) return;
        onChoose();
        // Remove the manual dialog from the native top layer before opening action setup.
        requestAnimationFrame(() => {
          void registry
            .run(command)
            .then((ran) => {
              if (!ran)
                report(tr('That folder is no longer open. Open it again, then choose Rename.'));
            })
            .catch(report);
        });
      }}
    />
  );
}
