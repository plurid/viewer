import { tr } from '@/domain/language/text';
import { useRef, useState } from 'react';
import { useConfirmation } from './ConfirmAction';
import {
  builtInTheme,
  shellTokens,
  syntaxTokens,
  terminalTokens,
  themeColor,
  type Theme,
} from '@/domain/preferences/themes';
import { importItermColors, importVSCodeTheme } from '@/domain/preferences/theme-import';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { Field } from './SettingField';
import type { SettingsEditor } from './editor';
import type { SettingsPatch, SettingsSnapshot } from '@/domain/services';
import type { Look } from '@/domain/contracts';
import { errorText } from '@/renderer/ui/error-text';
import { CopyButton } from '@/renderer/ui/primitives';
import { Disclosure } from '@/renderer/ui/Disclosure';

const words: Record<string, string> = {
  space: tr('Space'),
  surface: tr('Surfaces'),
  raised: tr('Raised'),
  field: tr('Fields'),
  ink: tr('Text'),
  muted: tr('Secondary text'),
  subtle: tr('Faint text'),
  accent: tr('Accent'),
  line: tr('Lines'),
  selection: tr('Selection'),
  danger: tr('Danger'),
  comment: tr('Comments'),
  string: tr('Strings'),
  keyword: tr('Keywords'),
  number: tr('Numbers'),
  function: tr('Functions'),
  selectionBackground: tr('Selection'),
};
const tokenLabel = (token: string) =>
  words[token] ?? token.replace(/([A-Z])/g, ' $1').replace(/^./, (letter) => letter.toUpperCase());
const groups = [
  ['shell', tr('Interface'), shellTokens],
  ['syntax', tr('Code'), syntaxTokens],
  ['terminal', tr('Terminal'), terminalTokens],
] as const;
const newID = (name: string) =>
  `${
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'theme'
  }-${crypto.randomUUID()}`;

/** Insertion and choosing the inserted theme are one revisioned edit. */
function appendTheme(snapshot: SettingsSnapshot, theme: Theme, use: boolean): SettingsPatch[] {
  return [
    { path: 'settings.themes', value: [...snapshot.settings.themes, theme] },
    ...(use
      ? [{ path: 'settings.theme', value: { ...snapshot.settings.theme, [theme.look]: theme.id } }]
      : []),
  ];
}
/** One colour of a theme: the system picker and its hex, the built-in colour where it has none. */
function ThemeColor({
  label,
  value,
  fallback,
  onChange,
}: {
  label: string;
  value: string | undefined;
  fallback: string;
  onChange(value: string | undefined): void;
}) {
  const shown = value ?? fallback;
  return (
    <div className="theme-color">
      <span>{label}</span>
      <label className="theme-swatch" style={{ background: shown }} title={shown}>
        <input
          type="color"
          aria-label={label}
          value={shown.slice(0, 7)}
          onChange={(event) => onChange(event.target.value.toLowerCase())}
        />
      </label>
      <Field
        label={tr('{label} hex', { label })}
        value={value ?? ''}
        placeholder={fallback}
        save={(text) => {
          const color = themeColor(text.trim());
          if (!text.trim() || color) onChange(color);
        }}
      />
    </div>
  );
}
/**
 * THEMES: a theme for each appearance; themes made new, imported from an iTerm colour
 * preset or a VS Code theme, edited colour by colour, renamed, copied as JSON or removed.
 */
export function ThemeSettings({ editor }: { editor: SettingsEditor }) {
  const { snapshot, save, error } = editor;
  const settings = snapshot.settings;
  const themes = settings.themes;
  const file = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  const confirmation = useConfirmation();
  const change = (id: string, update: (theme: Theme) => Theme) =>
    save((current) => {
      if (!current.settings.themes.some((theme) => theme.id === id)) return [];
      return [
        {
          path: 'settings.themes',
          value: current.settings.themes.map((theme) => (theme.id === id ? update(theme) : theme)),
        },
      ];
    });
  const changeMetrics = (id: string, metrics: Partial<NonNullable<Theme['metrics']>>) =>
    change(id, (theme) => ({ ...theme, metrics: { ...theme.metrics, ...metrics } }));
  const add = (theme: Theme, use = true) => {
    save((current) => appendTheme(current, theme, use));
    setOpen(theme.id);
  };
  const duplicate = (theme: Theme) => {
    const id = newID(theme.name);
    save((current) => {
      const latest = current.settings.themes.find((item) => item.id === theme.id);
      return latest
        ? appendTheme(
            current,
            { ...structuredClone(latest), id, name: `${latest.name} copy` },
            false,
          )
        : [];
    });
    setOpen(id);
  };
  const chooser = (look: Look) => (
    <div className="settings-row">
      <span>{look === 'dark' ? tr('Dark theme') : tr('Light theme')}</span>
      <ChoiceButton
        label={look === 'dark' ? tr('Dark theme') : tr('Light theme')}
        value={settings.theme[look] || builtInTheme(look).id}
        choices={[builtInTheme(look), ...themes.filter((theme) => theme.look === look)].map(
          (theme) => ({ value: theme.id, label: theme.name }),
        )}
        onChoose={(id) =>
          save((current) => [
            {
              path: 'settings.theme',
              value: { ...current.settings.theme, [look]: id === builtInTheme(look).id ? '' : id },
            },
          ])
        }
      />
    </div>
  );
  return (
    <>
      {chooser('dark')}
      {chooser('light')}
      <div className="settings-actions">
        <button
          onClick={() => {
            const id = newID(tr('Custom'));
            save((current) => {
              const base = builtInTheme(current.look);
              return appendTheme(
                current,
                { ...structuredClone(base), id, name: tr('Custom {name}', { name: base.name }) },
                true,
              );
            });
            setOpen(id);
          }}
        >
          {tr('New Theme')}
        </button>
        <button onClick={() => file.current?.click()}>{tr('Import…')}</button>
        <input
          ref={file}
          type="file"
          hidden
          accept=".itermcolors,.json,.jsonc"
          onChange={async (event) => {
            const chosen = event.target.files?.[0];
            event.target.value = '';
            if (!chosen) return;
            try {
              const text = await chosen.text();
              const name = chosen.name.replace(/\.[^.]+$/, '');
              const taken = themes.map((theme) => theme.id);
              add(
                chosen.name.endsWith('.itermcolors')
                  ? importItermColors(text, name, taken)
                  : importVSCodeTheme(text, name, taken),
              );
            } catch (failure) {
              error(errorText(failure));
            }
          }}
        />
      </div>
      {themes.map((theme) => {
        const base = builtInTheme(theme.look);
        return (
          <Disclosure
            variant="row"
            key={theme.id}
            className="theme-editor"
            summary={theme.name}
            meta={theme.look === 'dark' ? tr('Dark') : tr('Light')}
            open={open === theme.id}
            onOpenChange={(shown) => {
              if (shown) setOpen(theme.id);
              else if (open === theme.id) setOpen(null);
            }}
          >
            <label className="settings-row">
              <span>{tr('Name')}</span>
              <Field
                label={tr('Theme name')}
                value={theme.name}
                save={(name) =>
                  name.trim() && change(theme.id, (item) => ({ ...item, name: name.trim() }))
                }
              />
            </label>
            <label className="settings-row">
              <span>{tr('Interface font')}</span>
              <Field
                label={tr('Theme interface font')}
                value={theme.metrics?.fontFamily ?? ''}
                placeholder={tr('System font')}
                save={(fontFamily) =>
                  changeMetrics(theme.id, { fontFamily: fontFamily.trim() || undefined })
                }
              />
            </label>
            <div className="settings-row">
              <span>{tr('Interface density')}</span>
              <ChoiceButton
                label={tr('Theme interface density')}
                value={theme.metrics?.density ?? 'comfortable'}
                choices={[
                  { value: 'comfortable', label: tr('Comfortable') },
                  { value: 'compact', label: tr('Compact') },
                ]}
                onChoose={(density) =>
                  changeMetrics(theme.id, { density: density as 'compact' | 'comfortable' })
                }
              />
            </div>
            <label className="settings-row">
              <span>{tr('Corner radius')}</span>
              <input
                type="range"
                aria-label={tr('Theme corner radius')}
                min={0}
                max={16}
                value={theme.metrics?.radius ?? 5}
                onChange={(event) => {
                  const radius = Number(event.target.value);
                  changeMetrics(theme.id, { radius });
                }}
              />
            </label>
            {groups.map(([group, title, tokens]) => (
              <section key={group} className="theme-group">
                <h3>{title}</h3>
                {tokens.map((token) => (
                  <ThemeColor
                    key={token}
                    label={tokenLabel(token)}
                    value={(theme[group] as Record<string, string | undefined>)[token]}
                    fallback={(base[group] as Record<string, string>)[token] ?? '#000000'}
                    onChange={(value) =>
                      change(theme.id, (item) => {
                        const colors = { ...(item[group] as Record<string, string>) };
                        if (value) colors[token] = value;
                        else delete colors[token];
                        return { ...item, [group]: colors };
                      })
                    }
                  />
                ))}
              </section>
            ))}
            <div className="settings-actions">
              <button onClick={() => duplicate(theme)}>{tr('Duplicate')}</button>
              <CopyButton
                appearance="text"
                label={tr('Copy as JSON')}
                copy={{ text: JSON.stringify(theme, null, 2) }}
                onError={(failure) => error(errorText(failure))}
              />
              <button
                className="danger"
                onClick={() =>
                  confirmation.ask({
                    title: tr('Remove the theme “{name}”?', { name: theme.name }),
                    detail: tr('A look that uses it goes back to the built-in theme.'),
                    action: tr('Remove'),
                    run: () =>
                      save((current) => {
                        const selected = { ...current.settings.theme };
                        for (const look of ['dark', 'light'] as const)
                          if (selected[look] === theme.id) selected[look] = '';
                        return [
                          {
                            path: 'settings.themes',
                            value: current.settings.themes.filter((item) => item.id !== theme.id),
                          },
                          { path: 'settings.theme', value: selected },
                        ];
                      }),
                  })
                }
              >
                {tr('Remove')}
              </button>
            </div>
          </Disclosure>
        );
      })}
      {confirmation.dialog}
    </>
  );
}
