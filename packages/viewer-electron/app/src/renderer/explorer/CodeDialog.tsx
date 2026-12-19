import { useId, useMemo, useState } from 'react';
import type { WifiSecurity } from '../../domain/barcodes/content';
import { wifiCodeText, wifiSecurities, wifiSecurityLabels } from '../../domain/barcodes/content';
import type { CodeFormat } from '../../domain/barcodes/drawing';
import {
  codeFormatLabels,
  codeFormats,
  codePath,
  codeScaleLimits,
  codeWidthLimits,
  qrQuietZone,
} from '../../domain/barcodes/drawing';
import { codeFileName } from '../../domain/barcodes/found';
import type { QRCode, QRCorrection } from '../../domain/barcodes/qr';
import { encodeQR, qrCapacity, qrCorrectionShare, qrCorrections } from '../../domain/barcodes/qr';
import { errorMessage } from '../../domain/errors';
import type { CommandContext } from '../commands/registry';
import { SegmentedControl } from '../ui/ChoiceMenu';
import { NumberField } from '../ui/NumberField';
import { Dialog } from '../ui/primitives';

type Kind = 'text' | 'wifi';
const kindChoices: { value: Kind; label: string }[] = [
  { value: 'text', label: 'Text or link' },
  { value: 'wifi', label: 'Wi-Fi network' },
];
const formatChoices = codeFormats.map((value) => ({ value, label: codeFormatLabels[value] }));
const correctionLabels: Readonly<Record<QRCorrection, string>> = {
  low: 'Low',
  medium: 'Medium',
  quartile: 'Quartile',
  high: 'High',
};
const correctionChoices = qrCorrections.map((value) => ({
  value,
  label: correctionLabels[value],
}));
const securityChoices = wifiSecurities.map((value) => ({
  value,
  label: wifiSecurityLabels[value],
}));
const units: Readonly<Record<QRCode['mode'], [one: string, many: string]>> = {
  numeric: ['digit', 'digits'],
  alphanumeric: ['character', 'characters'],
  bytes: ['byte', 'bytes'],
};
const count = (value: number, [one, many]: [string, string]) =>
  `${value.toLocaleString('en-US')} ${value === 1 ? one : many}`;

/** How much of the code's room the content takes, in the unit its mode counts. */
const used = (text: string, code: QRCode) =>
  (code.mode === 'bytes' ? new TextEncoder().encode(text).length : text.length).toLocaleString(
    'en-US',
  );

/** Why a Wi-Fi card cannot be made yet, in the words shown under its fields. */
function wifiProblem(name: string, security: WifiSecurity, password: string): string {
  if (!name) return 'Enter the network’s name.';
  if (security === 'nopass') return '';
  if (!password) return 'Enter the network’s password.';
  // 8 to 63 characters, or the key itself as 64 hexadecimal digits
  if (security === 'WPA' && !/^(.{8,63}|[0-9a-fA-F]{64})$/su.test(password))
    return 'A WPA password has 8 to 63 characters.';
  return '';
}

/**
 * NEW QR CODE: what the code holds, how it is saved, and a drawing of it as it will be. Create
 * hands the request to the desktop, which draws the code, reads it back and only then starts the
 * job that writes the file. Each field keeps what was typed when another changes.
 */
export function CodeDialog({ context, onClose }: { context: CommandContext; onClose(): void }) {
  const [kind, setKind] = useState<Kind>('text');
  const [words, setWords] = useState('');
  const [network, setNetwork] = useState('');
  const [security, setSecurity] = useState<WifiSecurity>('WPA');
  const [password, setPassword] = useState('');
  const [hidden, setHidden] = useState(false);
  const [name, setName] = useState('QR code.svg');
  const [format, setFormat] = useState<CodeFormat>('svg');
  const [width, setWidth] = useState<number>(codeWidthLimits.initial);
  const [scale, setScale] = useState<number>(codeScaleLimits.initial);
  const [correction, setCorrection] = useState<QRCorrection>('medium');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const noteID = useId();

  const wifi = kind === 'wifi' ? wifiProblem(network, security, password) : '';
  const text =
    kind === 'text'
      ? words
      : wifi
        ? ''
        : wifiCodeText({ name: network, security, password, hidden });
  const drawn = useMemo((): { code?: QRCode; problem?: string } => {
    if (!text) return {};
    try {
      return { code: encodeQR(text, { correction }) };
    } catch (failure) {
      return { problem: errorMessage(failure) };
    }
  }, [text, correction]);
  const { code } = drawn;
  const problem = wifi || drawn.problem || '';
  const file = codeFileName(name, format);
  const side = code ? code.size + qrQuietZone * 2 : 0;
  const destination = context.directory;
  if (!destination) return null;
  const size = code
    ? `${code.size} × ${code.size} modules, ${used(text, code)} of ${count(
        qrCapacity(code.version, correction, code.mode),
        units[code.mode],
      )}.`
    : '';
  return (
    <Dialog title="New QR Code" onClose={onClose} className="code-dialog">
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy || !code || !file) return;
          setBusy(true);
          setError('');
          try {
            await window.viewer.createCode({
              destination,
              name: file,
              text,
              correction,
              format,
              width,
              scale,
            });
            onClose();
          } catch (failure) {
            setError(errorMessage(failure));
            setBusy(false);
          }
        }}
      >
        <div className="code-dialog-body">
          <div className="code-dialog-fields">
            <SegmentedControl
              label="What the code holds"
              value={kind}
              choices={kindChoices}
              onChoose={(value) => setKind(value as Kind)}
            />
            {/* both kinds share one place, each the height of the taller, so choosing one moves
                nothing below */}
            <div className="code-dialog-content">
              <div className="code-dialog-pane" inert={kind !== 'text' || undefined}>
                <label className="field-label code-dialog-text">
                  Text or link
                  <textarea
                    data-autofocus
                    value={words}
                    readOnly={busy}
                    spellCheck={false}
                    onChange={(event) => setWords(event.target.value)}
                  />
                </label>
              </div>
              <div className="code-dialog-pane" inert={kind !== 'wifi' || undefined}>
                <label className="field-label">
                  Network name
                  <input
                    value={network}
                    readOnly={busy}
                    spellCheck={false}
                    maxLength={32}
                    onChange={(event) => setNetwork(event.target.value)}
                  />
                </label>
                <div className="field-label">
                  Security
                  <SegmentedControl
                    label="Wi-Fi security"
                    value={security}
                    choices={securityChoices}
                    onChoose={(value) => setSecurity(value as WifiSecurity)}
                  />
                </div>
                <label className="field-label">
                  Password
                  <input
                    value={password}
                    readOnly={busy}
                    disabled={security === 'nopass'}
                    spellCheck={false}
                    autoComplete="off"
                    maxLength={64}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </label>
                <label className="code-dialog-check">
                  <input
                    type="checkbox"
                    checked={hidden}
                    onChange={(event) => setHidden(event.target.checked)}
                  />
                  Hidden network
                </label>
              </div>
            </div>
            <label className="field-label">
              Name
              <input
                value={name}
                readOnly={busy}
                required
                maxLength={251}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <div className="code-dialog-row">
              <div className="field-label">
                Format
                <SegmentedControl
                  label="File format"
                  value={format}
                  choices={formatChoices}
                  onChoose={(value) => {
                    setFormat(value as CodeFormat);
                    setName((current) => codeFileName(current, value as CodeFormat) || current);
                  }}
                />
              </div>
              {format === 'png' ? (
                <label className="field-label">
                  Pixels a module
                  <NumberField
                    value={scale}
                    min={codeScaleLimits.minimum}
                    max={codeScaleLimits.maximum}
                    onCommit={setScale}
                  />
                </label>
              ) : (
                <label className="field-label">
                  Width
                  <span className="unit-field">
                    <NumberField
                      value={width}
                      min={codeWidthLimits.minimum}
                      max={codeWidthLimits.maximum}
                      kind="decimal"
                      onCommit={setWidth}
                    />
                    <span aria-hidden="true">mm</span>
                  </span>
                </label>
              )}
            </div>
          </div>
          <div className="code-dialog-preview">
            {/* the code, or in its place what is still missing: nothing under it ever moves */}
            <div className="code-dialog-drawing">
              {code ? (
                <svg
                  viewBox={`0 0 ${side} ${side}`}
                  shapeRendering="crispEdges"
                  role="img"
                  aria-label="The code as it will be saved"
                >
                  <path d={codePath(code)} />
                </svg>
              ) : (
                <p
                  id={noteID}
                  className={drawn.problem ? 'error' : 'muted'}
                  role={drawn.problem ? 'alert' : undefined}
                >
                  {problem || 'The code is drawn here as you type.'}
                </p>
              )}
            </div>
            <p id={code ? noteID : undefined} className="dialog-copy muted code-dialog-note">
              {code ? size : ''}
            </p>
            <div className="field-label">
              Error correction
              <SegmentedControl
                label="Error correction"
                value={correction}
                choices={correctionChoices}
                onChoose={(value) => setCorrection(value as QRCorrection)}
              />
            </div>
            <p className="dialog-copy muted code-dialog-note">
              {correctionLabels[correction]} still reads with up to {qrCorrectionShare[correction]}%
              of the code damaged or covered.
            </p>
          </div>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy || !code || !file} aria-describedby={noteID}>
            Create
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
