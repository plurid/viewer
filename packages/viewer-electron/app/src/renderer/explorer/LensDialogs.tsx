import { tr, trMessage } from '@/domain/language/text';
import { useRef, useState } from 'react';
import {
  lensGroupTree,
  lensRuleSchema,
  lensTypes,
  newLensGroupID,
  type LensDocument,
  type LensGroup,
  type LensOp,
  type LensRect,
  type LensRule,
} from '@/domain/files/lenses';
import { createLens, editLens, trashLens } from '@/renderer/state/lenses';
import { folderPresentation, report, updateFolderPresentation } from '@/renderer/state/store';
import { Dialog, NameDialog } from '@/renderer/ui/primitives';
import { Icon } from '@/renderer/ui/Icon';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { plural } from '@/domain/plural';

export type LensPrompt =
  | { kind: 'new-lens'; folder: string }
  | { kind: 'rename-lens'; folder: string; document: LensDocument }
  /** A new group, optionally inside another and holding the named items. Without a lens, one
   * is created first. */
  | {
      kind: 'new-group';
      folder: string;
      document?: LensDocument;
      parent?: string;
      names?: string[];
      /** Where a group made on the Map goes, inside its parent. */
      rect?: LensRect;
    }
  | { kind: 'rename-group'; folder: string; document: LensDocument; group: LensGroup }
  | { kind: 'move'; folder: string; document: LensDocument; names: string[] }
  | { kind: 'rules'; folder: string; document: LensDocument; group: LensGroup }
  | { kind: 'trash-lens'; folder: string; document: LensDocument };

export function useLensDialogs() {
  const [prompt, setPrompt] = useState<LensPrompt | null>(null);
  return {
    open: setPrompt,
    content: prompt ? (
      <LensDialog
        key={prompt.kind}
        prompt={prompt}
        open={setPrompt}
        onClose={() => setPrompt(null)}
      />
    ) : null,
  };
}
/** Shows the folder grouped by `lens`, unless it already is. */
function showLens(folder: string, lens: string) {
  const presentation = folderPresentation(folder);
  if (presentation.group !== 'lens' || presentation.lens !== lens)
    updateFolderPresentation(folder, { group: 'lens', lens });
}
/** The chosen items by name, or their count; `noun` is "Item" in a Title Case dialog title. */
const items = (names: readonly string[], noun = 'item') =>
  names.length === 1 ? tr('“{name}”', { name: names[0] }) : plural(names.length, noun);

function LensDialog({
  prompt,
  open,
  onClose,
}: {
  prompt: LensPrompt;
  open(prompt: LensPrompt): void;
  onClose(): void;
}) {
  if (prompt.kind === 'new-lens')
    return (
      <NameDialog
        title={tr('New Lens')}
        label={tr('Lens name')}
        action={tr('Create')}
        maxLength={100}
        initial={tr('By ')}
        onClose={onClose}
        onSubmit={async (name) => {
          const created = await createLens(prompt.folder, name.trim());
          showLens(prompt.folder, created.lens.id);
        }}
      />
    );
  if (prompt.kind === 'rename-lens')
    return (
      <NameDialog
        title={tr('Rename Lens')}
        label={tr('Lens name')}
        action={tr('Rename')}
        maxLength={100}
        initial={prompt.document.lens.name}
        onClose={onClose}
        onSubmit={(name) =>
          editLens(
            prompt.folder,
            prompt.document.file,
            [{ kind: 'set-lens', name: name.trim() }],
            tr('Rename lens'),
          )
        }
      />
    );
  if (prompt.kind === 'new-group') {
    const names = prompt.names ?? [];
    return (
      <NameDialog
        title={
          names.length ? tr('Group {items}', { items: items(names, 'Item') }) : tr('New Group')
        }
        label={tr('Group name')}
        action={names.length ? tr('Group') : tr('Create')}
        maxLength={100}
        onClose={onClose}
        onSubmit={async (name) => {
          const groups = prompt.document?.lens.groups ?? [];
          const siblings = groups.filter((group) => group.parent === prompt.parent);
          const id = newLensGroupID(groups.map((group) => group.id));
          const ops: LensOp[] = [
            {
              kind: 'set-group',
              group: {
                id,
                name: name.trim(),
                order: Math.max(-1, ...siblings.map((group) => group.order)) + 1,
                ...(prompt.parent ? { parent: prompt.parent } : {}),
                ...(prompt.rect ? { rect: prompt.rect } : {}),
              },
            },
            ...names.map((item): LensOp => ({ kind: 'place', name: item, group: id })),
          ];
          const label = names.length
            ? tr('Group {items}', { items: items(names) })
            : tr('New group “{name}”', { name: name.trim() });
          if (prompt.document) {
            editLens(prompt.folder, prompt.document.file, ops, label);
            showLens(prompt.folder, prompt.document.lens.id);
          } else {
            const created = await createLens(prompt.folder, tr('Groups'), ops, label);
            showLens(prompt.folder, created.lens.id);
          }
        }}
      />
    );
  }
  if (prompt.kind === 'rename-group')
    return (
      <NameDialog
        title={tr('Rename Group')}
        label={tr('Group name')}
        action={tr('Rename')}
        maxLength={100}
        initial={prompt.group.name}
        onClose={onClose}
        onSubmit={(name) =>
          editLens(
            prompt.folder,
            prompt.document.file,
            [{ kind: 'set-group', group: { ...prompt.group, name: name.trim() } }],
            tr('Rename group'),
          )
        }
      />
    );
  if (prompt.kind === 'move') return <MoveDialog prompt={prompt} open={open} onClose={onClose} />;
  if (prompt.kind === 'rules') return <RulesDialog prompt={prompt} onClose={onClose} />;
  return <TrashLensDialog prompt={prompt} onClose={onClose} />;
}

function MoveDialog({
  prompt,
  open,
  onClose,
}: {
  prompt: Extract<LensPrompt, { kind: 'move' }>;
  open(prompt: LensPrompt): void;
  onClose(): void;
}) {
  const place = (group: string | null, label: string) => {
    editLens(
      prompt.folder,
      prompt.document.file,
      prompt.names.map((name): LensOp => ({ kind: 'place', name, group })),
      tr('Move to “{label}”', { label }),
    );
    onClose();
  };
  const tree = lensGroupTree(prompt.document.lens);
  return (
    <Dialog
      title={tr('Move {items} to Group', { items: items(prompt.names, 'Item') })}
      onClose={onClose}
      className="lens-move-dialog"
    >
      <p className="dialog-copy muted">
        {tr('Groups organize this folder in the lens “{name}”. Nothing moves on disk.', {
          name: prompt.document.lens.name,
        })}
      </p>
      <div className="lens-group-choices" role="list">
        {tree.map(({ group, depth }, index) => (
          <button
            key={group.id}
            role="listitem"
            data-autofocus={index === 0 ? true : undefined}
            style={{ paddingInlineStart: 12 + depth * 18 }}
            onClick={() => place(group.id, group.name)}
          >
            <Icon name="lens" size={14} />
            {group.name}
          </button>
        ))}
        <button role="listitem" onClick={() => place(null, tr('Unsorted'))}>
          <Icon name="list" size={14} />
          {prompt.document.lens.unsorted?.name ?? tr('Unsorted')}
        </button>
      </div>
      <footer>
        <button
          onClick={() =>
            open({
              kind: 'new-group',
              folder: prompt.folder,
              document: prompt.document,
              names: prompt.names,
            })
          }
        >
          {tr('New Group…')}
        </button>
        <button onClick={onClose}>{tr('Cancel')}</button>
      </footer>
    </Dialog>
  );
}

interface DraftRule {
  kind: LensRule['kind'];
  text: string;
  type: (typeof lensTypes)[number];
  year: string;
  from: string;
  to: string;
}
const draft = (rule?: LensRule): DraftRule => ({
  kind: rule?.kind ?? 'name',
  text:
    rule?.kind === 'name' ? rule.glob : rule?.kind === 'extension' ? rule.values.join(', ') : '',
  type: rule?.kind === 'type' ? rule.value : 'folder',
  year:
    (rule?.kind === 'created' || rule?.kind === 'modified') && rule.year ? String(rule.year) : '',
  from: (rule?.kind === 'created' || rule?.kind === 'modified') && rule.from ? rule.from : '',
  to: (rule?.kind === 'created' || rule?.kind === 'modified') && rule.to ? rule.to : '',
});
function finish(value: DraftRule): unknown {
  if (value.kind === 'name') return { kind: 'name', glob: value.text.trim() };
  if (value.kind === 'extension')
    return {
      kind: 'extension',
      values: value.text
        .split(/[\s,]+/)
        .map((item) => item.replace(/^\./, '').toLowerCase())
        .filter(Boolean),
    };
  if (value.kind === 'type') return { kind: 'type', value: value.type };
  return {
    kind: value.kind,
    ...(value.year.trim() ? { year: Number(value.year) } : {}),
    ...(value.from ? { from: value.from } : {}),
    ...(value.to ? { to: value.to } : {}),
  };
}
const typeLabels: Record<(typeof lensTypes)[number], string> = {
  folder: tr('Folder'),
  file: tr('Any file'),
  image: tr('Image'),
  audio: tr('Audio'),
  video: tr('Video'),
  pdf: 'PDF',
  drawing: tr('Drawing'),
  model: tr('3D model'),
  archive: tr('Archive'),
  data: tr('Data'),
  code: tr('Code'),
};
function RulesDialog({
  prompt,
  onClose,
}: {
  prompt: Extract<LensPrompt, { kind: 'rules' }>;
  onClose(): void;
}) {
  const [match, setMatch] = useState(prompt.group.match ?? 'all');
  const [rules, setRules] = useState<DraftRule[]>(
    prompt.group.rules?.length ? prompt.group.rules.map(draft) : [draft()],
  );
  const [error, setError] = useState('');
  const change = (index: number, patch: Partial<DraftRule>) =>
    setRules((value) => value.map((rule, item) => (item === index ? { ...rule, ...patch } : rule)));
  const save = () => {
    const parsed: LensRule[] = [];
    for (const rule of rules) {
      if (rule.kind === 'name' && !rule.text.trim()) continue;
      const result = lensRuleSchema.safeParse(finish(rule));
      if (!result.success) {
        setError(
          rule.kind === 'extension'
            ? tr('Use extensions such as step, stp or pdf.')
            : rule.kind === 'created' || rule.kind === 'modified'
              ? tr('Use a year such as 2025, or a range of dates.')
              : tr('Check the highlighted rule.'),
        );
        return;
      }
      parsed.push(result.data);
    }
    const { rules: _, match: __, ...group } = prompt.group;
    editLens(
      prompt.folder,
      prompt.document.file,
      [
        {
          kind: 'set-group',
          group: {
            ...group,
            ...(parsed.length ? { rules: parsed } : {}),
            ...(parsed.length > 1 && match === 'any' ? { match } : {}),
          },
        },
      ],
      tr('Edit rules of “{name}”', { name: prompt.group.name }),
    );
    onClose();
  };
  return (
    <Dialog
      title={tr('Rules for “{name}”', { name: prompt.group.name })}
      onClose={onClose}
      wide
      className="lens-rules-dialog"
    >
      <p className="dialog-copy muted">
        {tr(
          'Items you have not placed by hand join the most specific group whose rules they match. A group without rules holds only what you put in it.',
        )}
      </p>
      {rules.length > 1 && (
        <label className="lens-rule-match">
          {tr('Items must match')}
          {/* lowercase: the choice completes the sentence its label starts */}
          <ChoiceButton
            label={tr('Items must match')}
            value={match}
            choices={[
              { value: 'all', label: 'every rule' },
              { value: 'any', label: 'any rule' },
            ]}
            onChoose={(value) => setMatch(value as 'all' | 'any')}
          />
        </label>
      )}
      <ul className="lens-rules">
        {rules.map((rule, index) => (
          <li key={index}>
            <ChoiceButton
              label={tr('Rule')}
              value={rule.kind}
              choices={[
                { value: 'name', label: tr('Name matches') },
                { value: 'extension', label: tr('Extension is') },
                { value: 'type', label: tr('Type is') },
                { value: 'created', label: tr('Created') },
                { value: 'modified', label: tr('Modified') },
              ]}
              onChoose={(kind) => change(index, { kind: kind as DraftRule['kind'] })}
            />
            {rule.kind === 'name' || rule.kind === 'extension' ? (
              <input
                aria-label={rule.kind === 'name' ? tr('Name pattern') : tr('Extensions')}
                placeholder={
                  rule.kind === 'name' ? tr('2025-*  or  *bracket*') : tr('step, stp, iges')
                }
                value={rule.text}
                maxLength={200}
                onChange={(event) => change(index, { text: event.target.value })}
              />
            ) : rule.kind === 'type' ? (
              <ChoiceButton
                label={tr('Type')}
                value={rule.type}
                choices={lensTypes.map((type) => ({ value: type, label: typeLabels[type] }))}
                onChoose={(type) => change(index, { type: type as DraftRule['type'] })}
              />
            ) : (
              <span className="lens-rule-dates">
                {tr('in')}
                <input
                  className="lens-rule-year"
                  aria-label={tr('Year')}
                  inputMode="numeric"
                  placeholder="2026"
                  value={rule.year}
                  maxLength={4}
                  onChange={(event) => change(index, { year: event.target.value })}
                />
                {tr('from')}
                <input
                  type="date"
                  aria-label={tr('From')}
                  value={rule.from}
                  onChange={(event) => change(index, { from: event.target.value })}
                />
                {tr('to')}
                <input
                  type="date"
                  aria-label={tr('To')}
                  value={rule.to}
                  onChange={(event) => change(index, { to: event.target.value })}
                />
              </span>
            )}
            <button
              aria-label={tr('Remove rule')}
              onClick={() => setRules((value) => value.filter((_, item) => item !== index))}
            >
              <Icon name="close" size={12} />
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p className="error" role="alert">
          {trMessage(error)}
        </p>
      )}
      <footer>
        <button
          disabled={rules.length >= 16}
          onClick={() => setRules((value) => [...value, draft()])}
        >
          {tr('Add Rule')}
        </button>
        <button onClick={onClose}>{tr('Cancel')}</button>
        <button className="primary" onClick={save}>
          {tr('Save')}
        </button>
      </footer>
    </Dialog>
  );
}

function TrashLensDialog({
  prompt,
  onClose,
}: {
  prompt: Extract<LensPrompt, { kind: 'trash-lens' }>;
  onClose(): void;
}) {
  const submitted = useRef(false);
  const confirm = () => {
    if (submitted.current) return;
    submitted.current = true;
    void trashLens(prompt.folder, prompt.document.file)
      .then(() => {
        const presentation = folderPresentation(prompt.folder);
        if (presentation.group === 'lens' && presentation.lens === prompt.document.lens.id)
          updateFolderPresentation(prompt.folder, { group: 'none' });
      })
      .catch(report);
    onClose();
  };
  return (
    <Dialog
      title={tr('Move this lens to the Trash?')}
      onClose={onClose}
      className="trash-confirmation"
    >
      <p className="dialog-copy">
        {tr(
          "“{name}” and its groups will be moved to the Trash. The files in this folder aren't moved.",
          { name: prompt.document.lens.name },
        )}
        {prompt.document.local ? '' : tr(' Undo puts the lens back.')}
      </p>
      <footer>
        <button onClick={onClose}>{tr('Cancel')}</button>
        <button className="primary" data-autofocus onClick={confirm}>
          {tr('Move to Trash')}
        </button>
      </footer>
    </Dialog>
  );
}
