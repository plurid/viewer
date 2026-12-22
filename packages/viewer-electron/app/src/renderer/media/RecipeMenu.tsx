import { tr } from '@/domain/language/text';
import { useState } from 'react';
import {
  optimizationRecipeSchema,
  type OptimizationOptions,
  type OptimizationRecipe,
} from '@/domain/operations/optimization';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { NameDialog } from '@/renderer/ui/primitives';
import { getState, receiveSettings, report, useViewer } from '@/renderer/state/store';

const actions = { save: 'action:save', update: 'action:update', remove: 'action:remove' } as const;

async function storeRecipes(recipes: readonly OptimizationRecipe[]): Promise<void> {
  const snapshot = getState().settings;
  receiveSettings(
    await window.viewer.settingsPatch(
      [{ path: 'settings.optimizationRecipes', value: recipes }],
      snapshot.revision,
    ),
  );
}

/**
 * RECIPES, in one menu: choosing one sets the options it saved, and the rows after them save the
 * options as they are, under a new name or the chosen one, or remove it. A recipe never holds the
 * files or the folder.
 */
export function RecipeMenu({
  options,
  preserveFolders,
  disabled,
  onChoose,
}: {
  /** The options as they apply; none while one of them is out of range. */
  options: OptimizationOptions | undefined;
  preserveFolders: boolean;
  disabled: boolean;
  onChoose(recipe: OptimizationRecipe): void;
}) {
  const recipes = useViewer((state) => state.settings.settings.optimizationRecipes);
  const [chosenID, setChosenID] = useState('');
  const [naming, setNaming] = useState(false);
  const chosen = recipes.find((recipe) => recipe.id === chosenID);
  /** Saves the options under a name, in the place of the recipe with the same id. */
  const save = async (id: string, name: string) => {
    const recipe = optimizationRecipeSchema.parse({ id, name, options, preserveFolders });
    const others = getState().settings.settings.optimizationRecipes.filter(
      (item) => item.id !== id,
    );
    await storeRecipes([...others, recipe]);
    setChosenID(id);
  };
  const run = (value: string) => {
    if (value === actions.save) setNaming(true);
    else if (value === actions.update && chosen) save(chosen.id, chosen.name).catch(report);
    else if (value === actions.remove && chosen) {
      storeRecipes(recipes.filter((recipe) => recipe.id !== chosen.id)).catch(report);
      setChosenID('');
    } else {
      const recipe = recipes.find((item) => item.id === value);
      if (!recipe) return;
      setChosenID(recipe.id);
      onChoose(recipe);
    }
  };
  const waiting = options ? undefined : tr('An option is out of range.');
  return (
    <>
      <ChoiceButton
        className="optimize-recipes"
        label={tr('Recipe')}
        placeholder={tr('Recipes')}
        value={chosenID}
        disabled={disabled}
        choices={[
          ...recipes.map((recipe) => ({ value: recipe.id, label: tr(recipe.name) })),
          {
            value: actions.save,
            label: tr('Save These Options as a Recipe…'),
            unavailable: waiting,
          },
          ...(chosen
            ? [
                {
                  value: actions.update,
                  label: tr('Update “{name}”', { name: chosen.name }),
                  unavailable: waiting,
                },
                { value: actions.remove, label: tr('Remove “{name}”', { name: chosen.name }) },
              ]
            : []),
        ]}
        onChoose={run}
      />
      {naming && (
        <NameDialog
          title={tr('Save Recipe')}
          label={tr('Recipe name')}
          action={tr('Save')}
          maxLength={100}
          onSubmit={(name) => save(crypto.randomUUID(), name)}
          onClose={() => setNaming(false)}
        />
      )}
    </>
  );
}
