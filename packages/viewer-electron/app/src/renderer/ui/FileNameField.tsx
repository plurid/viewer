import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { nameLengthError } from '@/domain/files/name-length';
import { getState } from '@/renderer/state/store';
import { FormField } from './FormField';

/** Control characters, and the direction marks that can make "gnp.exe" read as "exe.png". */
const invisible = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/** Extensions that name one format: a pasted "photo.jpeg" is a JPEG for the `.jpg` suffix. */
const extensionAliases: readonly (readonly string[])[] = [
  ['jpg', 'jpeg', 'jpe'],
  ['tif', 'tiff'],
  ['htm', 'html'],
  ['mpg', 'mpeg'],
];

/**
 * A numbered series adds the number before the extension. Check the name exactly as written.
 */
export function fileNameError(stem: string, extension: string, numberedSuffix = ''): string {
  if (!stem.trim()) return tr('Enter a file name.');
  if (stem === '.' || stem === '..') return tr('Enter a name other than “.” or “..”.');
  if (stem.includes('/')) return tr("A file name can't contain “/”.");
  if (invisible.test(stem)) return tr('Remove the invisible control character from the name.');
  if (getState().bootstrap.platform === 'win32' && /[<>:"\\|?*]/.test(stem))
    return tr('On Windows, a file name can\'t contain < > : " \\ | ? *.');
  return nameLengthError(stem + numberedSuffix + '.' + extension, getState().bootstrap.platform);
}

/** Whether a name will be hidden: macOS and Linux hide a name that starts with a dot. */
export function hiddenFileName(stem: string): boolean {
  return stem.startsWith('.') && getState().bootstrap.platform !== 'win32';
}

/**
 * The stem as export writes it: without trailing spaces, and without the extension already shown
 * beside it (any of its spellings, as many times as typed: "photo.jpeg.jpg"). A leading space
 * stays: it is how a person makes a name sort first.
 */
function cleanStem(value: string, extension: string): string {
  const lower = extension.toLowerCase();
  const suffixes = (extensionAliases.find((group) => group.includes(lower)) ?? [lower]).map(
    (name) => '.' + name,
  );
  let stem = value.trimEnd();
  for (;;) {
    const suffix = suffixes.find(
      (item) => stem.toLowerCase().endsWith(item) && stem.length > item.length,
    );
    if (!suffix) return stem;
    stem = stem.slice(0, -suffix.length).trimEnd();
  }
}

/** What is already at the output path, so the message names it. */
interface Existing {
  path: string;
  directory: boolean;
}

/**
 * AN OUTPUT FILE NAME (DESIGN.md, the Output Form Rule): an editable stem filling the row and the
 * format's extension as a fixed suffix. A long stem scrolls in its input, which opens at its end.
 * Problems and an existing file with the name show under it; the export adds "copy" to a name
 * that exists (`keepBothName` in desktop/operations/file-transfer.ts).
 */
export function FileNameField({
  value,
  extension,
  onChange,
  folder,
  label = tr('File name'),
  disabled,
  numberedSuffix = '',
  longestSuffix = numberedSuffix,
  normalize = cleanStem,
}: {
  value: string;
  extension: string;
  onChange(value: string): void;
  /** Where the file goes, to say when a file with the name is already there. */
  folder: string;
  label?: string;
  disabled?: boolean;
  /** What a numbered series adds to the first file's stem, such as " 001". */
  numberedSuffix?: string;
  /** A series can gain digits after the first output. */
  longestSuffix?: string;
  normalize?(value: string, extension: string): string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [existing, setExisting] = useState<Existing>();
  const stem = normalize(value, extension);
  const fullName = stem + '.' + extension;
  const error = fileNameError(stem, extension, longestSuffix);
  const separator = folder.includes('\\') && !folder.includes('/') ? '\\' : '/';
  const firstName = stem + numberedSuffix + '.' + extension;
  const target = folder ? folder.replace(/[\\/]+$/, '') + separator + firstName : '';

  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    const showEnd = () => {
      element.setSelectionRange(element.value.length, element.value.length);
      element.scrollLeft = element.scrollWidth;
    };
    showEnd();
    const dialog = element.closest('dialog');
    if (!dialog || dialog.open) return;
    // A closed dialog has no measurable input width until showModal adds its open attribute.
    const observer = new MutationObserver(() => {
      if (!dialog.open) return;
      showEnd();
      observer.disconnect();
    });
    observer.observe(dialog, { attributes: true, attributeFilter: ['open'] });
    return () => observer.disconnect();
  }, [extension]);

  useEffect(() => {
    if (!target || error || !window.viewer.stat) return;
    let current = true;
    void window.viewer.stat(target).then(
      (entry) => {
        if (current) setExisting(entry ? { path: target, directory: entry.directory } : undefined);
      },
      () => {
        if (current) setExisting(undefined);
      },
    );
    return () => {
      current = false;
    };
  }, [target, error]);

  // A check still running for a new name must not show the last name's answer.
  const conflict = !!target && existing?.path === target ? existing : undefined;
  const hidden = !error && hiddenFileName(value);
  const notes = [hidden && id + '-hidden', conflict && id + '-message'].filter(Boolean).join(' ');
  return (
    <FormField label={label} htmlFor={id} as="div">
      <div className="file-name-control">
        <input
          id={id}
          ref={input}
          aria-label={`${label}: ${fullName}`}
          aria-invalid={!!error}
          aria-describedby={error ? id + '-message' : notes || undefined}
          title={fullName}
          value={value}
          disabled={disabled}
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
          onBlur={() => {
            if (stem !== value) onChange(stem);
          }}
        />
        <span className="file-name-suffix" aria-hidden="true">
          .{extension}
        </span>
      </div>
      {error && (
        <p id={id + '-message'} className="dialog-field-error" role="alert">
          {trMessage(error)}
        </p>
      )}
      {hidden && (
        <p id={id + '-hidden'} className="dialog-field-help" role="status">
          {tr('Starts with a dot, so the file will be hidden.')}
        </p>
      )}
      {!error && conflict && (
        <p id={id + '-message'} className="dialog-field-help" role="status">
          {tr(
            conflict.directory
              ? 'A folder named “{firstName}” is already here. Export adds “copy” to the new name.'
              : 'A file named “{firstName}” is already here. Export adds “copy” to the new name.',
            { firstName },
          )}
        </p>
      )}
    </FormField>
  );
}
