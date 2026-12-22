import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { CodeField } from '@/domain/barcodes/content';
import { codeFieldsText, codeKindLabels, codeSymbologyLabel } from '@/domain/barcodes/content';
import type { FoundCode, FoundCodes } from '@/domain/barcodes/found';
import { foundCodeLimit } from '@/domain/barcodes/found';
import { errorText } from '@/renderer/ui/error-text';
import { plural } from '@/domain/plural';
import { copyText, report } from '@/renderer/state/store';
import { Icon } from '@/renderer/ui/Icon';
import { IconButton } from '@/renderer/ui/primitives';
import type { PreviewContext } from '@/renderer/previews/contracts';
import './codes.css';

export type CodeReading =
  | { status: 'reading' }
  | { status: 'ready'; found: FoundCodes }
  | { status: 'failed'; message: string };

/**
 * The codes in the picture a preview shows, read when the person asks and again for another
 * picture. Leaving, or hiding the list, cancels a read that is still running.
 */
export function useImageCodes(context: PreviewContext, shown: boolean): CodeReading | undefined {
  const { services } = context;
  const id = context.resource.id;
  const [reading, setReading] = useState<CodeReading>();
  useEffect(() => {
    if (!shown) {
      setReading(undefined);
      return;
    }
    if (!services.imageCodes) {
      setReading({ status: 'failed', message: tr('Viewer can’t read codes here.') });
      return;
    }
    let live = true;
    const requestID = crypto.randomUUID();
    setReading({ status: 'reading' });
    services.imageCodes(id, requestID).then(
      (found) => {
        if (live) setReading({ status: 'ready', found });
      },
      (failure: unknown) => {
        if (live) setReading({ status: 'failed', message: errorText(failure) });
      },
    );
    return () => {
      live = false;
      void services.cancelDocument(id, requestID).catch(() => {});
    };
  }, [shown, id, services]);
  return reading;
}

/**
 * Each code's outline and number over the picture. It fills a box laid over the picture and
 * turned and zoomed with it: `scale` and `angle` are that box's, so a number keeps its size and
 * stays upright.
 */
export function CodeOutlines({
  codes,
  current,
  scale,
  angle,
}: {
  codes: readonly FoundCode[];
  current?: number;
  scale: number;
  angle: number;
}) {
  return (
    <>
      <svg
        className="code-outlines"
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {codes.map((code) => (
          <polygon
            key={code.number}
            data-current={code.number === current || undefined}
            points={code.corners.map(([x, y]) => `${x},${y}`).join(' ')}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      {codes.map((code) => (
        <span
          key={code.number}
          className="code-number"
          data-current={code.number === current || undefined}
          aria-hidden="true"
          style={{
            left: `${code.corners[0][0] * 100}%`,
            top: `${code.corners[0][1] * 100}%`,
            transform: `translate(-50%, -50%) rotate(${-angle}deg) scale(${1 / (scale || 1)})`,
          }}
        >
          {code.number}
        </span>
      ))}
    </>
  );
}

const mask = '••••••••';

function Field({ field }: { field: CodeField }) {
  const [revealed, setRevealed] = useState(false);
  return (
    <div>
      <dt>{field.label}</dt>
      <dd>
        {field.secret ? (
          <>
            <span className={revealed ? 'image-code-value' : 'image-code-value muted'}>
              {revealed ? field.value : mask}
            </span>
            <button type="button" onClick={() => setRevealed(!revealed)}>
              {revealed ? tr('Hide') : tr('Show')}
            </button>
            <button type="button" onClick={() => void copyText(field.value).catch(report)}>
              {tr('Copy')}
            </button>
          </>
        ) : (
          <span className="image-code-value">{field.value}</span>
        )}
      </dd>
    </div>
  );
}

function Code({ code, onCurrent }: { code: FoundCode; onCurrent(number?: number): void }) {
  const { content } = code;
  const secret = content.fields.some((field) => field.secret);
  // the line that names it is not said twice
  const fields = content.fields.filter((field) => field.secret || field.value !== content.summary);
  // what is copied never holds a secret: each has a Copy of its own
  const copied = secret || code.text === undefined ? codeFieldsText(content) : code.text;
  const address = content.address;
  return (
    <li
      className="image-code"
      onPointerEnter={() => onCurrent(code.number)}
      onPointerLeave={() => onCurrent(undefined)}
      onFocus={() => onCurrent(code.number)}
      onBlur={() => onCurrent(undefined)}
    >
      <div className="image-code-head">
        <span className="code-number">{code.number}</span>
        <strong>{codeKindLabels[content.kind]}</strong>
        <span className="muted">{codeSymbologyLabel(code.symbology)}</span>
      </div>
      <p className="image-code-summary">{content.summary}</p>
      {fields.length > 0 && (
        <dl>
          {fields.map((field) => (
            <Field key={field.label} field={field} />
          ))}
        </dl>
      )}
      {code.bytes && <p className="image-code-bytes tabular muted">{code.bytes.hex}</p>}
      {content.cautions.map((caution) => (
        <p key={caution} className="image-code-caution">
          <Icon name="warning" size={14} />
          <span>{trMessage(caution)}</span>
        </p>
      ))}
      {content.refusal && <p className="image-code-refusal muted">{content.refusal}</p>}
      {(copied || address) && (
        <div className="image-code-actions">
          {copied && (
            <button type="button" onClick={() => void copyText(copied).catch(report)}>
              {tr('Copy')}
            </button>
          )}
          {address && (
            <button
              type="button"
              onClick={() => void window.viewer.openAddress(address).catch(report)}
            >
              {content.kind === 'email' ? tr('Open in Mail App') : tr('Open in Browser')}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/** The list beside the picture: each code as its outline numbers it, with what it holds. */
export function CodeList({
  reading,
  onCurrent,
  onClose,
}: {
  reading: CodeReading;
  onCurrent(number?: number): void;
  onClose(): void;
}) {
  const found = reading.status === 'ready' ? reading.found : undefined;
  return (
    <aside className="image-codes" aria-label={tr('Codes in this picture')}>
      <header>
        <strong>{tr('Codes')}</strong>
        <span className="muted tabular">
          {found?.codes.length ? plural(found.codes.length, 'code') : ''}
        </span>
        <IconButton icon="close" label={tr('Close codes')} onClick={onClose} />
      </header>
      {reading.status === 'reading' && (
        <p className="image-codes-note muted" role="status">
          {tr('Reading codes…')}
        </p>
      )}
      {reading.status === 'failed' && (
        <p className="image-codes-note error" role="alert">
          {trMessage(reading.message)}
        </p>
      )}
      {found && !found.codes.length && (
        <p className="image-codes-note muted" role="status">
          {tr('No QR code or barcode was found in this picture.')}
        </p>
      )}
      {found && found.codes.length > 0 && (
        <ol>
          {found.codes.map((code) => (
            <Code key={code.number} code={code} onCurrent={onCurrent} />
          ))}
        </ol>
      )}
      {found?.truncated && (
        <p className="image-codes-note muted">
          {tr('The first {foundCodeLimit} are listed. The picture holds more.', { foundCodeLimit })}
        </p>
      )}
    </aside>
  );
}
