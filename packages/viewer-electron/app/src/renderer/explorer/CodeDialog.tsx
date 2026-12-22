import { countedText, currentLanguage, tr, trMessage } from '@/domain/language/text';
import { useId, useMemo, useState } from 'react';
import type { WifiSecurity } from '@/domain/barcodes/content';
import { wifiCodeText, wifiSecurities, wifiSecurityLabels } from '@/domain/barcodes/content';
import type { CodeFormat } from '@/domain/barcodes/drawing';
import {
  codeFormatLabels,
  codeFormats,
  codePath,
  codeScaleLimits,
  codeWidthLimits,
  qrQuietZone,
} from '@/domain/barcodes/drawing';
import { codeFileName } from '@/domain/barcodes/found';
import type { QRCode, QRCorrection } from '@/domain/barcodes/qr';
import { encodeQR, qrCapacity, qrCorrectionShare, qrCorrections } from '@/domain/barcodes/qr';
import { errorText } from '@/renderer/ui/error-text';
import type { CommandContext } from '@/renderer/commands/registry';
import { SegmentedControl } from '@/renderer/ui/ChoiceMenu';
import { NumberField } from '@/renderer/ui/NumberField';
import { Dialog } from '@/renderer/ui/primitives';

type Kind = 'text' | 'wifi';
const kindChoices: { value: Kind; label: string }[] = [
  { value: 'text', label: tr('Text or link') },
  { value: 'wifi', label: tr('Wi-Fi network') },
];
const formatChoices = codeFormats.map((value) => ({ value, label: codeFormatLabels[value] }));
const correctionLabels: Readonly<Record<QRCorrection, string>> = {
  low: tr('Low'),
  medium: tr('Medium'),
  quartile: tr('Quartile'),
  high: tr('High'),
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
  numeric: ['{count} digit', '{count} digits'],
  alphanumeric: ['{count} character', '{count} characters'],
  bytes: ['{count} byte', '{count} bytes'],
};

/** How much of the code's room the content takes, in the unit its mode counts. */
const used = (text: string, code: QRCode) =>
  (code.mode === 'bytes' ? new TextEncoder().encode(text).length : text.length).toLocaleString(
    currentLanguage(),
  );

/** Why a Wi-Fi card cannot be made yet, in the words shown under its fields. */
function wifiProblem(name: string, security: WifiSecurity, password: string): string {
  if (!name) return tr('Enter the network’s name.');
  if (security === 'nopass') return '';
  if (!password) return tr('Enter the network’s password.');
  // 8 to 63 characters, or the key itself as 64 hexadecimal digits
  if (security === 'WPA' && !/^(.{8,63}|[0-9a-fA-F]{64})$/su.test(password))
    return tr('A WPA password has 8 to 63 characters.');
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
      return { problem: errorText(failure) };
    }
  }, [text, correction]);
  const { code } = drawn;
  const problem = wifi || drawn.problem || '';
  const file = codeFileName(name, format);
  const side = code ? code.size + qrQuietZone * 2 : 0;
  const destination = context.directory;
  if (!destination) return null;
  const size = code
    ? tr('{size} × {size} modules, {used} of {capacity}.', {
        size: code.size,
        used: used(text, code),
        capacity: countedText(qrCapacity(code.version, correction, code.mode), ...units[code.mode]),
      })
    : '';
  return (
    <Dialog title={tr('New QR Code')} onClose={onClose} className="code-dialog">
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
            setError(errorText(failure));
            setBusy(false);
          }
        }}
      >
        <div className="code-dialog-body">
          <div className="code-dialog-fields">
            <SegmentedControl
              label={tr('What the code holds')}
              value={kind}
              choices={kindChoices}
              onChoose={(value) => setKind(value as Kind)}
            />
            {/* both kinds share one place, each the height of the taller, so choosing one moves
                nothing below */}
            <div className="code-dialog-content">
              <div className="code-dialog-pane" inert={kind !== 'text' || undefined}>
                <label className="field-label code-dialog-text">
                  {tr('Text or link')}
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
                  {tr('Network name')}
                  <input
                    value={network}
                    readOnly={busy}
                    spellCheck={false}
                    maxLength={32}
                    onChange={(event) => setNetwork(event.target.value)}
                  />
                </label>
                <div className="field-label">
                  {tr('Security')}
                  <SegmentedControl
                    label={tr('Wi-Fi security')}
                    value={security}
                    choices={securityChoices}
                    onChoose={(value) => setSecurity(value as WifiSecurity)}
                  />
                </div>
                <label className="field-label">
                  {tr('Password')}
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
                  {tr('Hidden network')}
                </label>
              </div>
            </div>
            <label className="field-label">
              {tr('Name')}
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
                {tr('Format')}
                <SegmentedControl
                  label={tr('File format')}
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
                  {tr('Pixels a module')}
                  <NumberField
                    value={scale}
                    min={codeScaleLimits.minimum}
                    max={codeScaleLimits.maximum}
                    onCommit={setScale}
                  />
                </label>
              ) : (
                <label className="field-label">
                  {tr('Width')}
                  <span className="unit-field">
                    <NumberField
                      value={width}
                      min={codeWidthLimits.minimum}
                      max={codeWidthLimits.maximum}
                      kind="decimal"
                      onCommit={setWidth}
                    />
                    <span aria-hidden="true">{tr('mm')}</span>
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
                  aria-label={tr('The code as it will be saved')}
                >
                  <path d={codePath(code)} />
                </svg>
              ) : (
                <p
                  id={noteID}
                  className={drawn.problem ? 'error' : 'muted'}
                  role={drawn.problem ? 'alert' : undefined}
                >
                  {trMessage(problem) || tr('The code is drawn here as you type.')}
                </p>
              )}
            </div>
            <p id={code ? noteID : undefined} className="dialog-copy muted code-dialog-note">
              {code ? size : ''}
            </p>
            <div className="field-label">
              {tr('Error correction')}
              <SegmentedControl
                label={tr('Error correction')}
                value={correction}
                choices={correctionChoices}
                onChoose={(value) => setCorrection(value as QRCorrection)}
              />
            </div>
            <p className="dialog-copy muted code-dialog-note">
              {tr('{value} still reads with up to {value2}% of the code damaged or covered.', {
                value: correctionLabels[correction],
                value2: qrCorrectionShare[correction],
              })}
            </p>
          </div>
        </div>
        {error && (
          <p className="error" role="alert">
            {trMessage(error)}
          </p>
        )}
        <footer>
          <button type="button" onClick={onClose}>
            {tr('Cancel')}
          </button>
          <button className="primary" disabled={busy || !code || !file} aria-describedby={noteID}>
            {tr('Create')}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
