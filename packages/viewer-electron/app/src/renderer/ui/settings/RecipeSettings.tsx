import { tr } from '@/domain/language/text';
import { mergeImportedRecipes, recipeListSchema } from '@/domain/automation/recipes';
import { KeyCapture } from './KeyCapture';
import { shortcutOwner } from '@/domain/preferences/shortcuts';
import type { ActionRecipe, ApplicationSettings } from '@/domain/services';
import { builtInRecipes } from '@/domain/services';
import { Field } from './SettingField';
import { ReferencedRemove } from './AutomationSettings';
import { referencesTo } from '@/domain/automation/references';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import type { SettingsEditor } from './editor';

/** Action recipes: editing, duplicating, importing and exporting. */
export function RecipeSettings({ editor }: { editor: SettingsEditor }) {
  const { snapshot, save, error: setError } = editor;
  const settings = snapshot.settings;
  const recipePatch = (id: string, values: Partial<ActionRecipe>) =>
    save((current) => [
      {
        path: 'settings.recipes',
        value: current.settings.recipes.map((recipe) =>
          recipe.id === id ? { ...recipe, ...values } : recipe,
        ),
      },
    ]);
  const changeRecipes = (change: (current: ApplicationSettings) => ActionRecipe[]) =>
    save(({ settings }) => [{ path: 'settings.recipes', value: change(settings) }]);
  return (
    <>
      <h2>{tr('Recipes')}</h2>
      <p className="settings-note">
        {tr(
          'Recipes appear in Commands and file menus. Viewer shows each change for review before it applies.',
        )}
      </p>
      {settings.recipes.map((recipe) => (
        <Disclosure
          variant="row"
          className="settings-recipe"
          key={recipe.id}
          summary={tr(recipe.name)}
          meta={recipe.kind}
        >
          <div className="settings-editor">
            <label>
              {tr('Name')}
              <Field
                label={tr('Recipe name')}
                value={recipe.name}
                save={(name) => recipePatch(recipe.id, { name })}
              />
            </label>
            <label>
              {tr('Action type')}
              <ChoiceButton
                label={tr('Action type')}
                value={recipe.kind}
                choices={builtInRecipes.map((item) => ({ value: item.kind, label: item.name }))}
                onChoose={(kind) =>
                  recipePatch(recipe.id, {
                    kind: kind as ActionRecipe['kind'],
                    template: builtInRecipes.find((item) => item.kind === kind)?.template || '',
                  })
                }
              />
            </label>
            <label>
              {tr('Formats')}
              <Field
                label={tr('Recipe formats')}
                placeholder={tr('Empty means all files')}
                value={recipe.formats.join(', ')}
                save={(value) =>
                  recipePatch(recipe.id, {
                    formats: value
                      .split(',')
                      .map((value) => value.trim().replace(/^\./, '').toLowerCase())
                      .filter(Boolean),
                  })
                }
              />
            </label>
            <label className="settings-row">
              <span>{tr('Include subfolders')}</span>
              <input
                type="checkbox"
                checked={recipe.recursive}
                onChange={(event) => recipePatch(recipe.id, { recursive: event.target.checked })}
              />
            </label>
            {['book-name', 'batch-rename'].includes(recipe.kind) && (
              <label>
                {tr('Filename template')}
                <Field
                  label={tr('Filename template')}
                  value={recipe.template}
                  save={(template) => recipePatch(recipe.id, { template })}
                />
              </label>
            )}
            <label>
              {tr('Instructions')}
              <Field
                multiline
                label={tr('Recipe instructions')}
                value={recipe.instructions}
                save={(instructions) => recipePatch(recipe.id, { instructions })}
              />
            </label>
            <label>
              {tr('Model provider')}
              <ChoiceButton
                label={tr('Model provider')}
                value={recipe.providerID || ''}
                choices={[
                  { value: '', label: tr('Local metadata / no model') },
                  ...settings.providers.map((provider) => ({
                    value: provider.id,
                    label: `${provider.name} · ${provider.model || tr('Choose model')}`,
                  })),
                ]}
                onChoose={(providerID) =>
                  recipePatch(recipe.id, { providerID: providerID || undefined })
                }
              />
            </label>
            <label>
              {tr('Permitted data')}
              <ChoiceButton
                label={tr('Permitted data')}
                value={recipe.data}
                choices={[
                  { value: 'names', label: tr('Filenames only') },
                  { value: 'excerpts', label: tr('Metadata and excerpts') },
                  { value: 'full-text', label: tr('Extracted text') },
                ]}
                onChoose={(data) => recipePatch(recipe.id, { data: data as ActionRecipe['data'] })}
              />
            </label>
            <label>
              {tr('Shortcut')}
              <KeyCapture
                label={tr('Recipe shortcut')}
                kind="shortcut"
                value={recipe.shortcut || ''}
                owner={(value) => shortcutOwner(settings, value, 'recipe.' + recipe.id)}
                onChange={(shortcut) => recipePatch(recipe.id, { shortcut: shortcut || undefined })}
              />
            </label>
            <div className="settings-actions">
              <button
                onClick={() =>
                  changeRecipes((current) => {
                    const source = current.recipes.find((item) => item.id === recipe.id);
                    return source
                      ? [
                          ...current.recipes,
                          {
                            ...source,
                            id: crypto.randomUUID(),
                            name: source.name + ' copy',
                            shortcut: undefined,
                          },
                        ]
                      : current.recipes;
                  })
                }
              >
                {tr('Duplicate Recipe')}
              </button>
              {!builtInRecipes.some((item) => item.id === recipe.id) && (
                <ReferencedRemove
                  name={tr('the recipe “{name}”', { name: tr(recipe.name) })}
                  users={referencesTo(settings, 'recipe', recipe.id)}
                  onRemove={() =>
                    changeRecipes((current) =>
                      current.recipes.filter((item) => item.id !== recipe.id),
                    )
                  }
                >
                  {tr('Remove Recipe')}
                </ReferencedRemove>
              )}
            </div>
          </div>
        </Disclosure>
      ))}
      <div className="settings-actions">
        <button
          onClick={() =>
            changeRecipes((current) => [
              ...current.recipes,
              { ...builtInRecipes[2]!, id: crypto.randomUUID(), name: tr('New action') },
            ])
          }
        >
          {tr('New Recipe')}
        </button>
        <button
          onClick={() => {
            const data = JSON.stringify(settings.recipes, null, 2);
            const blob = new Blob([data], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = 'viewer-recipes.json';
            link.click();
            URL.revokeObjectURL(url);
          }}
        >
          {tr('Export Recipes')}
        </button>
        <label className="button-label">
          {tr('Import Recipes')}
          <input
            type="file"
            accept="application/json,.json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file)
                void file
                  .text()
                  .then((text) => {
                    const value: unknown = JSON.parse(text);
                    const result = recipeListSchema.safeParse(value);
                    if (!result.success)
                      throw new Error(
                        tr('That file isn’t a list of valid recipes. Choose one Viewer exported.'),
                      );
                    changeRecipes((current) => mergeImportedRecipes(current, result.data));
                  })
                  .catch((error) => setError(error.message));
            }}
          />
        </label>
      </div>
    </>
  );
}
