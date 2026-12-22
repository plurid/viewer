import { tr, trMessage } from '@/domain/language/text';
import { useState } from 'react';
import { errorText } from '@/renderer/ui/error-text';
import { baseName } from '@/domain/workspaces/planes';
import { Button, CopyButton, Row } from './primitives';
import { Icon } from './Icon';
import { FormField } from './FormField';
import { PathLabel, useHomeText, usePathCopy, usePathText, usePathWhole } from './PathLabel';

/**
 * A FOLDER CHOICE (DESIGN.md, the Output Form Rule): the folder's own name, its path as a path
 * label under it, and Choose… beside them. Choosing never accepts typed text: the chooser owns
 * that, with its editable path and new-folder entry. Among rows it is a row: the path under its
 * label, and the folder's name in the control that opens the chooser.
 */
export function DestinationField({
  path,
  onChange,
  label = tr('Save in'),
  empty = tr('Choose a folder'),
  layout = 'field',
  disabled,
}: {
  path: string;
  onChange(path: string): void | Promise<void>;
  label?: string;
  /** What the field says before a folder is chosen. */
  empty?: string;
  layout?: 'field' | 'row';
  disabled?: boolean;
}) {
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState('');
  const shownError = useHomeText(error);
  const copy = usePathCopy(path);
  const whole = usePathWhole(path);
  const name = path ? baseName(path) : empty;
  // A root is its own name: its path line would repeat it.
  const pathLine = usePathText(path) !== name;

  const choose = async () => {
    setChoosing(true);
    setError('');
    try {
      const next = await window.viewer.chooseFolder(path || undefined);
      if (next) await onChange(next);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setChoosing(false);
    }
  };

  const problem = error && (
    <p className="dialog-field-error" role="alert">
      {trMessage(shownError)}
    </p>
  );
  if (layout === 'row')
    return (
      <>
        <Row
          as="div"
          label={label}
          detail={path && pathLine && <PathLabel path={path} tooltip={false} />}
          control={
            <button
              type="button"
              className="choice-button destination-choice"
              title={path ? whole : undefined}
              aria-label={tr('{label}: {value}. Choose another folder', {
                label,
                value: path ? whole : empty,
              })}
              disabled={disabled || choosing}
              onClick={() => void choose()}
            >
              <Icon name="folder" size={14} />
              <span className="destination-name">{name}</span>
              <span aria-hidden="true">…</span>
            </button>
          }
        />
        {problem}
      </>
    );
  return (
    <FormField label={label} as="div">
      <div className="destination-field">
        <div
          className="destination-location"
          role="group"
          title={path ? whole : undefined}
          aria-label={`${label}: ${path ? whole : empty}`}
        >
          <Icon name="folder" size={16} />
          <span className="destination-identity">
            <span className="destination-name">{name}</span>
            {path && pathLine && (
              <PathLabel className="destination-path" path={path} tooltip={false} />
            )}
          </span>
          {path && <CopyButton copy={copy} label={tr('Copy folder path')} />}
        </div>
        <Button variant="secondary" disabled={disabled || choosing} onClick={() => void choose()}>
          {choosing ? tr('Choosing…') : tr('Choose…')}
        </Button>
      </div>
      {problem}
    </FormField>
  );
}
