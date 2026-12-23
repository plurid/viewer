import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { sameIdentity, temporalIdentity } from '@/domain/files/item-identity';
import { sameCapturedItem } from '@/domain/files/entries';
import { useEffect, useRef, useState } from 'react';
import type { FileEntry } from '@/domain/contracts';
import { formatBytes, kindLabel } from '@/domain/files/entries';
import { plural } from '@/domain/plural';
import {
  informationChanges,
  tagColors,
  type FileInformation as Information,
  type FileInformationPatch,
} from '@/domain/files/information';
import { CopyButton, Dialog, IconButton, PathField } from '@/renderer/ui/primitives';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { SelectionSize, calculateSize } from './sizes';
import { sha256 } from './checksum';
import { notDownloadedLabel } from './NotDownloadedMark';
import { getState, report } from '@/renderer/state/store';
import { fullDate } from '@/renderer/ui/dates';
import { errorText } from '@/renderer/ui/error-text';
import { NetworkSharingSection } from './NetworkSharing';

/** A file's SHA-256, read when asked for: a large file takes a while, and Cancel stops it. */
function ChecksumRow({ path }: { path: string }) {
  const [hash, setHash] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const reading = useRef<AbortController>(undefined);
  // a closed Get Info, or another file, stops the read
  useEffect(() => () => reading.current?.abort(), [path]);
  const calculate = async () => {
    const abort = new AbortController();
    reading.current = abort;
    setBusy(true);
    setError('');
    try {
      const value = await sha256(path, abort.signal);
      if (!abort.signal.aborted) setHash(value);
    } catch (cause) {
      if (!abort.signal.aborted) setError(errorText(cause));
    } finally {
      if (reading.current === abort) {
        reading.current = undefined;
        setBusy(false);
      }
    }
  };
  const cancel = () => {
    reading.current?.abort();
    reading.current = undefined;
    setBusy(false);
  };
  return (
    <>
      <dt>{tr('SHA-256')}</dt>
      <dd className="information-checksum">
        {hash ? (
          <span className="path-field">
            <code className="path-text">{hash}</code>
            <CopyButton copy={{ text: hash }} label={tr('Copy SHA-256')} />
          </span>
        ) : busy ? (
          <>
            <span className="muted" role="status">
              {tr('Reading the file…')}
            </span>
            <button type="button" onClick={cancel}>
              {tr('Cancel')}
            </button>
          </>
        ) : (
          <button type="button" onClick={() => void calculate()}>
            {tr('Calculate')}
          </button>
        )}
        {error && (
          <span className="error" role="alert">
            {trMessage(error)}
          </span>
        )}
      </dd>
    </>
  );
}

function InformationEditor({ entry }: { entry: FileEntry }) {
  const [original, setOriginal] = useState<Information>();
  const [draft, setDraft] = useState<Information>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [tagName, setTagName] = useState('');
  const [saved, setSaved] = useState<'saved' | 'undone'>();
  /** What the last save replaced, for its Undo. */
  const [replaced, setReplaced] = useState<Information>();
  const { path: file, identity, kind } = entry;
  const synthetic = temporalIdentity(identity, kind, entry.created).includes(':synthetic:file:');
  const created = synthetic ? entry.created : 0;
  const modified = synthetic ? entry.modified : 0;
  const size = synthetic ? entry.size : 0;
  useEffect(() => {
    let active = true;
    setLoading(true);
    setOriginal(undefined);
    setDraft(undefined);
    void window.viewer
      .fileInformation(file)
      .then(async (value) => {
        const latest = await window.viewer.stat(file);
        if (!active) return;
        if (
          !sameCapturedItem(latest, { identity, kind, created, modified, size }) ||
          !sameIdentity(value.identity, latest.identity)
        )
          throw new Error(tr('This item was replaced. Close Get Info and select it again.'));
        setOriginal(value);
        setDraft(value);
        setError('');
        setSaved(undefined);
        setReplaced(undefined);
      })
      .catch((cause: unknown) => {
        if (active) setError(errorText(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [file, identity, kind, created, modified, size, reload]);
  const changes = original && draft ? informationChanges(original, draft) : {};
  const dirty = Object.keys(changes).length > 0;
  const disabled = busy || loading || !draft?.canEdit;
  const change = (patch: Partial<Information>) => {
    setDraft((value) => value && { ...value, ...patch });
    setSaved(undefined);
  };
  /** Saves `patch` over `from`; the information it replaced is what Undo brings back. */
  const save = async (from: Information, patch: FileInformationPatch, undoing = false) => {
    setBusy(true);
    setError('');
    setSaved(undefined);
    try {
      const value = await window.viewer.fileInformationUpdate(entry.path, from.revision, patch);
      setOriginal(value);
      setDraft(value);
      setReplaced(undoing ? undefined : from);
      setSaved(undoing ? 'undone' : 'saved');
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };
  const addTag = () => {
    const name = tagName.trim();
    if (!draft || !name || draft.tags.length >= 64) return;
    if (draft.tags.some((tag) => tag.name.normalize('NFC') === name.normalize('NFC'))) {
      setError(tr('That tag is already on this item.'));
      return;
    }
    if (/[\u0000-\u001f\u007f]/.test(name)) {
      setError(tr('Use a tag name without control characters.'));
      return;
    }
    change({ tags: [...draft.tags, { name, color: 0 }] });
    setTagName('');
    setError('');
  };
  return (
    <form
      className="information-editor"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!original || !draft || !dirty || disabled) return;
        await save(original, changes);
      }}
    >
      {loading && (
        <p className="muted" role="status">
          {tr('Loading file information…')}
        </p>
      )}
      {draft && (
        <>
          <dl className="information-native-details">
            {/* a folder's own entry on disk means nothing to people; its contents are its Size */}
            {!entry.directory && (
              <div>
                <dt>{tr('On disk')}</dt>
                <dd>{formatBytes(draft.allocatedSize)}</dd>
              </div>
            )}
            <div>
              <dt>{tr('Owner')}</dt>
              <dd>{draft.owner}</dd>
            </div>
            <div>
              <dt>{tr('Group')}</dt>
              <dd>{draft.group}</dd>
            </div>
          </dl>
          <fieldset disabled={disabled} className="information-fields">
            <label className="information-lock">
              <input
                type="checkbox"
                checked={draft.locked}
                onChange={(event) => change({ locked: event.target.checked })}
              />
              {tr('Locked')}
            </label>
            <fieldset
              disabled={draft.locked || !draft.metadataSupported || !draft.metadataReadable}
            >
              <legend>{tr('Tags')}</legend>
              <div className="information-tags">
                {draft.tags.map((tag, index) => (
                  <div className="information-tag" key={index}>
                    <span className="information-tag-name">
                      <span className={'tag-dot tag-color-' + tag.color} aria-hidden="true" />
                      {tag.name}
                    </span>
                    <ChoiceButton
                      label={tr('Color for {name}', { name: tag.name })}
                      value={String(tag.color)}
                      choices={tagColors.map((name, color) => ({
                        value: String(color),
                        label: name,
                      }))}
                      onChoose={(value) =>
                        change({
                          tags: draft.tags.map((item, i) =>
                            i === index ? { ...item, color: Number(value) } : item,
                          ),
                        })
                      }
                    />
                    <IconButton
                      icon="close"
                      label={tr('Remove tag {name}', { name: tag.name })}
                      onClick={() => change({ tags: draft.tags.filter((_, i) => i !== index) })}
                    />
                  </div>
                ))}
                <div className="information-tag-add">
                  <input
                    aria-label={tr('New tag name')}
                    placeholder={tr('Add a tag')}
                    maxLength={80}
                    value={tagName}
                    disabled={draft.tags.length >= 64}
                    onChange={(event) => setTagName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        event.stopPropagation();
                        addTag();
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={!tagName.trim() || draft.tags.length >= 64}
                    onClick={addTag}
                  >
                    {tr('Add')}
                  </button>
                </div>
              </div>
              <label className="field-label information-comment">
                {tr('Comments')}
                <textarea
                  rows={3}
                  maxLength={8192}
                  value={draft.comment}
                  onChange={(event) => change({ comment: event.target.value })}
                />
              </label>
            </fieldset>
            <Disclosure
              variant="compact"
              className="information-permissions"
              summary={tr('Permissions')}
            >
              <fieldset disabled={draft.locked}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{tr('Who')}</th>
                      <th scope="col">{tr('Read')}</th>
                      <th scope="col">{tr('Write')}</th>
                      <th scope="col">{entry.directory ? tr('Traverse') : tr('Execute')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[tr('Owner'), tr('Group'), tr('Everyone')].map((who, row) => (
                      <tr key={who}>
                        <th scope="row">{who}</th>
                        {[4, 2, 1].map((bit, column) => {
                          const mask = bit << ((2 - row) * 3);
                          return (
                            <td key={bit}>
                              <input
                                type="checkbox"
                                aria-label={
                                  who +
                                  ' ' +
                                  ['read', 'write', entry.directory ? 'traverse' : 'execute'][
                                    column
                                  ]
                                }
                                checked={!!(draft.mode & mask)}
                                onChange={(event) =>
                                  change({
                                    mode: event.target.checked
                                      ? draft.mode | mask
                                      : draft.mode & ~mask,
                                  })
                                }
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </fieldset>
            </Disclosure>
          </fieldset>
          {draft.readOnly ? (
            <p className="muted">{tr('This volume is read-only.')}</p>
          ) : !draft.canEdit ? (
            <p className="muted">{tr("Only the owner can edit this item's information.")}</p>
          ) : !draft.metadataSupported ? (
            <p className="muted">
              {tr('This filesystem does not support Finder tags or comments.')}
            </p>
          ) : !draft.metadataReadable ? (
            <p className="muted">
              {tr("Enable Read permission to view this item's tags and comments.")}
            </p>
          ) : null}
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {trMessage(error)}
        </p>
      )}
      {/* nothing to save and nothing to say: no buttons that do nothing */}
      <div className="information-save" hidden={!dirty && !saved && !error && !busy}>
        {saved && (
          <span className="muted" role="status">
            {saved === 'saved' ? tr('Saved') : tr('Undone')}
          </span>
        )}
        {saved === 'saved' && original && replaced && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void save(original, informationChanges(original, replaced), true)}
          >
            {tr('Undo')}
          </button>
        )}
        {!saved && dirty && (
          <span className="muted" role="status">
            {tr('Unsaved changes')}
          </span>
        )}
        <button
          type="button"
          disabled={busy || loading}
          onClick={() => setReload((value) => value + 1)}
        >
          {tr('Reload')}
        </button>
        {draft?.canEdit && (
          <button className="primary" disabled={disabled || !dirty}>
            {busy ? tr('Saving…') : tr('Save Changes')}
          </button>
        )}
      </div>
    </form>
  );
}

function AdditionalInformation({ entry }: { entry: FileEntry }) {
  const [open, setOpen] = useState(false);
  return (
    <Disclosure
      variant="compact"
      className="information-additional"
      summary={tr('Tags, comments and permissions')}
      open={open}
      onOpenChange={setOpen}
    >
      {open && <InformationEditor entry={entry} />}
    </Disclosure>
  );
}
export function FileInformation({ entries, onClose }: { entries: FileEntry[]; onClose(): void }) {
  return (
    <Dialog
      title={
        entries.length === 1
          ? tr('“{name}” Info', { name: entries[0]!.name })
          : tr('Info for {count}', { count: plural(entries.length, 'Item') })
      }
      onClose={onClose}
      closeOnBackdrop
    >
      <div className="file-information">
        {entries.map((entry) => (
          <section key={entry.path} aria-label={entry.name}>
            <dl className={entries.length === 1 ? 'information-titled' : undefined}>
              {/* the title names a single item, and its path ends with the name again */}
              <dt>{entries.length === 1 ? tr('Where') : entry.name}</dt>
              <dd>
                <PathField path={entry.path} />
              </dd>
              <dt>{tr('Kind')}</dt>
              <dd>{kindLabel(entry)}</dd>
              <dt>{tr('Size')}</dt>
              <dd>
                {entry.directory ? (
                  <SelectionSize entries={[entry]} />
                ) : (
                  tr('{formatBytes} ({size} bytes)', {
                    formatBytes: formatBytes(entry.size),
                    size: entry.size.toLocaleString(currentLanguage()),
                  })
                )}
              </dd>
              <dt>{tr('Modified')}</dt>
              <dd>{entry.modified ? fullDate(entry.modified) : '--'}</dd>
              <dt>{tr('Created')}</dt>
              <dd>{entry.created ? fullDate(entry.created) : '--'}</dd>
              {entry.notDownloaded && (
                <>
                  <dt>{tr('Contents')}</dt>
                  <dd>{notDownloadedLabel}</dd>
                </>
              )}
              {entry.kind === 'file' && <ChecksumRow key={entry.path} path={entry.path} />}
              {entry.linkTarget && (
                <>
                  <dt>{tr('Target')}</dt>
                  <dd>
                    <PathField path={entry.linkTarget} label={tr('Copy target path')} />
                  </dd>
                </>
              )}
              {entry.error && (
                // the whole row: a message never squeezes into the label column
                <dd className="error" style={{ gridColumn: '1 / -1' }}>
                  {trMessage(entry.error)}
                </dd>
              )}
            </dl>
            {entry.directory && <NetworkSharingSection path={entry.path} />}
            {getState().bootstrap.platform === 'darwin' &&
              ['file', 'directory'].includes(entry.kind) &&
              (entries.length === 1 ? (
                <InformationEditor entry={entry} />
              ) : (
                <AdditionalInformation entry={entry} />
              ))}
          </section>
        ))}
      </div>
      <footer>
        {entries.some((entry) => entry.directory) && (
          <button
            onClick={() => {
              void calculateSize(entries).catch(report);
            }}
          >
            {tr('Calculate Size')}
          </button>
        )}
        {entries.length > 1 && <SelectionSize entries={entries} />}
        <button onClick={onClose}>{tr('Done')}</button>
      </footer>
    </Dialog>
  );
}
