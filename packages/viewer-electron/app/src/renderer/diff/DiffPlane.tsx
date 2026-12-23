import { tr } from '@/domain/language/text';
import { effectiveWindowSettings } from '@/renderer/state/effective-ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DiffPane as DiffRecord } from '@/domain/contracts';
import type { DiffSource } from '@/domain/comparison/diff';
import { FileEditor } from '@/renderer/editing/FileEditor';
import { Failure, Loading } from '@/renderer/ui/primitives';
import { updatePane, useViewer } from '@/renderer/state/store';
import MergeEditor, { MergeContext, type DiffNavigation } from './MergeEditor';
import ImageDiff from './ImageDiff';
import { OutdatedLine, RefreshNote } from './ComparisonStatus';
import type { EditorPlace } from './editor-place';
import { registerComparison } from './open-comparisons';
import { useComparisonSession } from './useComparisonSession';
import { imageComparisonMode, imageComparisonModes, textComparisonModes } from './modes';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { FileName } from '@/renderer/ui/FileName';
import { PathLabel } from '@/renderer/ui/PathLabel';

/** A side's source: a file as its path label, keeping its own name; a Git version by its name,
 * cut in its middle, and the commit; an empty side by what it stands for. */
function SourceName({ source }: { source: DiffSource }) {
  if (source.kind === 'empty') return <span>{source.name}</span>;
  if (source.kind === 'file') return <PathLabel path={source.path} />;
  const name = source.path.split('/').at(-1) || source.path;
  return (
    // the name gives way before the commit, which keeps its place at the end
    <span className="diff-source-version" style={{ display: 'flex', gap: 4, minWidth: 0 }}>
      <FileName name={name} />
      <span style={{ flex: 'none' }}>
        {tr('· HEAD {commit}', { commit: source.commit.slice(0, 8) })}
      </span>
    </span>
  );
}

export default function DiffPlane({ pane }: { pane: DiffRecord }) {
  const navigation = useRef<DiffNavigation | null>(null);
  const place = useRef<EditorPlace | null>(null);
  const [generation, setGeneration] = useState(0);
  const [editing, setEditing] = useState(true);
  const editorSettings = useViewer((state) => effectiveWindowSettings(state).editor);

  const { state, refresh } = useComparisonSession(pane.id, pane.left, pane.right, generation);
  const loaded = state.status === 'ready' ? state.content : null;
  const failed = state.status === 'failed';
  const startAgain = () => setGeneration((value) => value + 1);
  useEffect(
    () => registerComparison(pane.id, failed ? startAgain : refresh),
    [pane.id, failed, refresh],
  );

  const mode: 'split' | 'unified' = pane.mode === 'unified' ? 'unified' : 'split';
  const context = useMemo(
    () => ({
      original: loaded?.original ?? '',
      mode,
      editable: pane.right.kind === 'file' && editing,
      navigation,
      place,
    }),
    [loaded?.original, mode, pane.right.kind, editing],
  );

  if (state.status === 'failed')
    return (
      <Failure title={tr("Can't compare these files")} detail={state.error} onRetry={startAgain} />
    );
  if (state.status !== 'ready' || !loaded) return <Loading label={tr('Opening comparison…')} />;
  const modes = loaded.image ? imageComparisonModes : textComparisonModes;
  const readOnly = (reason?: string) => (
    <>
      {reason && (
        <p className="inline-warning editing-bar">{tr('Read-only: {reason}', { reason })}</p>
      )}
      <MergeContext.Provider value={{ ...context, editable: false }}>
        <MergeEditor
          text={loaded.text}
          label={tr('Read-only comparison')}
          settings={editorSettings}
          onChange={() => {}}
          onHandle={() => {}}
        />
      </MergeContext.Provider>
    </>
  );

  return (
    <div className="diff-plane">
      <div className="diff-toolbar">
        {!editing && !loaded.image && pane.right.kind === 'file' && (
          <button onClick={() => setEditing(true)}>{tr('Edit Right File')}</button>
        )}
        <ChoiceButton
          label={tr('Comparison mode')}
          value={loaded.image ? imageComparisonMode(pane.mode) : mode}
          onChoose={(value) => updatePane(pane.id, { mode: value as DiffRecord['mode'] })}
          choices={modes}
        />
        {!loaded.image && (
          <>
            <button onClick={() => navigation.current?.previous()}>{tr('Previous Change')}</button>
            <button onClick={() => navigation.current?.next()}>{tr('Next Change')}</button>
          </>
        )}
        {state.refreshed && (
          <RefreshNote refreshed={state.refreshed} unsavedEdits={!!pane.bufferID} />
        )}
      </div>
      <OutdatedLine
        outdated={state.outdated}
        unsavedEdits={!!pane.bufferID}
        refreshing={state.refreshing}
        onRefresh={refresh}
      />
      <div className="diff-sources">
        <SourceName source={pane.left} />
        <SourceName source={pane.right} />
      </div>
      {loaded.image ? (
        <ImageDiff left={loaded.left} right={loaded.right} mode={imageComparisonMode(pane.mode)} />
      ) : (
        <MergeContext.Provider value={context}>
          {loaded.right && pane.right.kind === 'file' && editing ? (
            <FileEditor
              resourceID={loaded.right.id}
              paneID={pane.id}
              bufferID={pane.bufferID}
              editor={MergeEditor}
              unavailable={readOnly}
              onClose={() => {
                setEditing(false);
                startAgain();
              }}
              onSaveAs={(file) =>
                updatePane(pane.id, {
                  path: file,
                  right: { kind: 'file', path: file },
                })
              }
            />
          ) : (
            readOnly()
          )}
        </MergeContext.Provider>
      )}
    </div>
  );
}
