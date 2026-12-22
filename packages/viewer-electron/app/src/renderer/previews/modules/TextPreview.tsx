import { tr, trMessage } from '@/domain/language/text';
import { bibliographyBytes, bibliographyFile } from '@/domain/previews/bibliography/formats';
import { previewTextLimit } from '@/domain/files/read-limits';
import { resourceStatusMessage } from '@/domain/previews/resource-status';
import { previewProblem, reportPreviewProblem } from '@/renderer/previews/preview-problem';
import { effectiveWindowSettings } from '@/renderer/state/effective-ui';
import { Activity, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ComponentType } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import Prism from 'prismjs';
import { PreviewToolbar, usePreviewCommands } from '@/renderer/previews/controls';
import { headerItem } from '@/renderer/workspace/header-overflow';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { useShortcutGlyphs } from '@/renderer/keys/hints';
import { withShortcut } from '@/domain/preferences/shortcuts';
import { DelimitedTable } from '@/renderer/previews/DataTable';
import { activeWorkspace, useViewer } from '@/renderer/state/store';
import { FileEditor } from '@/renderer/editing/FileEditor';
import { registerEditingPlane } from '@/renderer/editing/planes';
import { continuesEditing } from '@/renderer/editing/sessions';
import { editorFont } from '@/renderer/editing/font';
import { highlightedLines } from '@/renderer/previews/highlight';
import { languageFor, loadPrismGrammar } from '@/renderer/previews/languages';
import { MarkdownContent, usePrismGrammar } from '@/renderer/previews/Markdown';
import { usePreviewState } from '@/renderer/previews/state';
import { usePreviewScroll } from '@/renderer/previews/scroll';
import { manuscriptFormats } from '@/domain/previews/bibliography/manuscript';
import { ManuscriptCitations } from '@/renderer/previews/ManuscriptCitations';
import { BibliographyView } from '@/renderer/previews/Bibliography';
import { useBibliography } from '@/renderer/previews/useBibliography';
import { StructuredTree } from '@/renderer/previews/StructuredTree';
import { UnknownFile } from '@/renderer/previews/UnknownFile';
import { decodeBinaryPlist } from '@/domain/previews/data/plist';
import { isStructured, inspectStructured } from '@/domain/previews/data/structured';
import type { ApplicationSettings } from '@/domain/services';

const invoiceView = {
  name: tr('Invoice'),
  Body: lazy(() => import('@/renderer/previews/records/RecordBody')),
};
function xmlView(text: string, extension: string) {
  return extension === 'xml' &&
    /<(?:[\w.-]+:)?(?:Invoice|CreditNote)\b[^>]*urn:oasis:names:specification:ubl:schema:/i.test(
      text.slice(0, 4096),
    )
    ? invoiceView
    : undefined;
}

function Code({
  text,
  language,
  line: targetLine,
  settings,
  wordWrap,
  state,
}: {
  text: string;
  /** Prism's grammar id, from the language table. */
  language?: string;
  line?: number;
  settings: ApplicationSettings['editor'];
  wordWrap: boolean;
  state?: PreviewContext['state'];
}) {
  const scroll = useRef<HTMLDivElement>(null);

  const lines = useMemo(() => text.split('\n'), [text]);
  const grammar = usePrismGrammar(language);
  // Whole-document tokens for ordinary files; very large ones fall back to single lines.
  const document = useMemo(
    () => (grammar && text.length <= 1_000_000 ? highlightedLines(text, grammar) : null),
    [text, grammar],
  );
  const virtual = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => settings.lineHeight,
    overscan: 12,
  });
  usePreviewScroll(state, scroll, 'source', { restore: !targetLine });
  useEffect(() => {
    if (targetLine)
      virtual.scrollToIndex(Math.min(lines.length - 1, targetLine - 1), { align: 'center' });
  }, [targetLine, lines.length, virtual]);
  return (
    <div
      className={`code-scroll ${wordWrap ? 'is-wrapped' : ''}`}
      ref={scroll}
      tabIndex={0}
      aria-label={tr('File text')}
      // the gutter holds the last line's number at any text size: past line 9,999 it widens
      style={
        {
          ...editorFont(settings),
          '--gutter-digits': String(Math.max(3, String(lines.length).length)),
        } as CSSProperties
      }
    >
      <div
        style={{
          height: virtual.getTotalSize(),
          minWidth: '100%',
          width: wordWrap ? '100%' : 'max-content',
          position: 'relative',
        }}
      >
        {virtual.getVirtualItems().map((item) => {
          const line = lines[item.index];
          if (line === undefined) return null;
          const segments = document?.[item.index];
          // Highlighted HTML comes exclusively from Prism's escaping tokenizer, never from file HTML.
          const highlighted =
            !segments && grammar && line.length < 10000
              ? Prism.highlight(line, grammar, language!)
              : null;
          return (
            <div
              className={'code-line' + (item.index + 1 === targetLine ? ' evidence-line' : '')}
              key={item.key}
              data-index={item.index}
              ref={virtual.measureElement}
              style={{
                position: 'absolute',
                top: item.start,
                minHeight: settings.lineHeight,
                width: wordWrap ? '100%' : undefined,
              }}
            >
              <span className="line-number" aria-hidden="true">
                {item.index + 1}
              </span>
              {segments ? (
                <code>
                  {segments.map((segment, index) =>
                    segment.className ? (
                      <span key={index} className={segment.className}>
                        {segment.text}
                      </span>
                    ) : (
                      segment.text
                    ),
                  )}
                </code>
              ) : highlighted ? (
                <code dangerouslySetInnerHTML={{ __html: highlighted }} />
              ) : (
                <code>{line}</code>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
export interface TextPreviewProps extends PreviewContext {
  /** A composed preview can reveal source editing without owning its buffers or editor session. */
  onEditingChange?(editing: boolean): void;
  /** A format-specific reading view. Tree, Source, editing and citation checks remain available. */
  readingView?: {
    name: string;
    Body: ComponentType<{ text: string; context: PreviewContext; showLine(line: number): void }>;
  };
  available?(text: string): boolean;
}

/** A binary property list's values as JSON; it must fit in 8 MB. */
const plistLimit = 8 * 1024 * 1024;
async function binaryPlist(url: string, size: number, signal: AbortSignal) {
  if (size > plistLimit) throw new Error(tr('The property list is too large.'));
  const response = await fetch(url, { signal });
  if (!response.ok)
    throw new Error(
      resourceStatusMessage(response.status) ?? tr("Viewer couldn't read the text in this file."),
    );
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > plistLimit) throw new Error(tr('The property list is too large.'));
  return JSON.stringify(decodeBinaryPlist(bytes), null, 2);
}

export default function TextPreview(context: TextPreviewProps) {
  const { resource, signal, services } = context;
  // a binary property list is decoded here and shown as the JSON it holds, read-only
  const [data, setData] = useState<{
    text: string;
    truncated: boolean;
    binary: boolean;
    decoded?: boolean;
  } | null>(null);
  const [error, setError] = useState('');
  const [raw, setRaw] = usePreviewState(context, 'text.source', false);
  const markdownRef = useRef<HTMLElement>(null);
  const preferences = useViewer((state) => effectiveWindowSettings(state));
  const [scale, setScale] = usePreviewState(context, 'text.scale', 1);
  const [wrap, setWrap] = usePreviewState(
    context,
    'text.wrap',
    preferences.previews.textWordWrap ?? false,
  );
  const textSettings = {
    ...preferences.editor,
    fontSize: (preferences.previews.textFontSize ?? 16) * scale,
    lineHeight: (preferences.previews.textLineHeight ?? 20) * scale,
  };
  // a workspace plane's text may be edited where it is; one holding unsaved edits opens editing
  const paneID = context.editing?.paneID;
  const bufferID = useViewer((state) => {
    const pane = paneID && activeWorkspace(state).panes.find((item) => item.id === paneID);
    return pane && pane.type === 'preview' ? pane.bufferID : undefined;
  });
  // asked for (Edit, a Save As going on) takes the keys; edits restored at launch do not
  const [editing, setEditing] = useState<'asked' | 'restored' | false>(() =>
    !paneID ? false : continuesEditing(paneID) ? 'asked' : bufferID ? 'restored' : false,
  );
  usePreviewScroll(context.state, markdownRef, 'markdown', {
    ready: !!data && !raw && !editing,
    restore: !context.evidence,
  });
  const onEditingChange = context.onEditingChange;
  useEffect(() => onEditingChange?.(!!editing), [editing, onEditingChange]);
  const editKeys = useShortcutGlyphs('edit-file');
  const startEditing = useCallback(() => {
    onEditingChange?.(true);
    setEditing('asked');
  }, [onEditingChange]);
  // read again after editing, which may have saved
  const [readRevision, setReading] = useState(0);
  const evidenceLine =
    context.evidence?.anchor.kind === 'text' ? context.evidence.anchor.line : undefined;

  useEffect(() => {
    // the file's grammar loads beside its text, so it shows highlighted from the first paint
    const grammar = languageFor(resource.entry)?.prism;
    void Promise.all([
      bibliographyFile(resource.entry) &&
      resource.entry.size > previewTextLimit &&
      resource.entry.size <= bibliographyBytes
        ? services.read(resource.id, bibliographyBytes)
        : services.read(resource.id),
      grammar ? loadPrismGrammar(grammar).catch(() => undefined) : undefined,
    ])
      .then(async ([value]) => {
        if (value.binary && resource.entry.extension === 'plist')
          value = await binaryPlist(resource.url, resource.entry.size, signal).then(
            (text) => ({ text, truncated: false, binary: false, decoded: true }),
            () => value,
          );
        if (!signal.aborted) setData(value);
      })
      .catch((error) => {
        if (!signal.aborted)
          setError(previewProblem(error, tr("Viewer couldn't read the text in this file.")));
      });
  }, [resource.id, resource.url, resource.entry, services, signal, readRevision]);
  const editable =
    resource.entry.size <= previewTextLimit &&
    !!paneID &&
    !!data &&
    !data.binary &&
    !data.truncated &&
    !data.decoded;
  useEffect(() => {
    if (!paneID || editing || !editable) return;
    return registerEditingPlane(paneID, {
      edit: startEditing,
      dirty: () => false,
      // saved in another app: read again in place, keeping the scroll position
      changedOnDisk: () => setReading((value) => value + 1),
    });
  }, [paneID, editing, editable, startEditing]);
  const structured = useMemo(
    () =>
      data &&
      !data.truncated &&
      resource.entry.size <= previewTextLimit &&
      isStructured(resource.entry.extension)
        ? inspectStructured(data.text, data.decoded ? 'json' : resource.entry.extension)
        : null,
    [data, resource.entry.extension, resource.entry.size],
  );
  useEffect(() => {
    if (structured?.diagnostic) reportPreviewProblem(structured.diagnostic);
  }, [structured]);
  const bibliography = useBibliography(resource.entry, data, structured?.nodes[0]?.value, signal);
  const references = !!bibliography?.entries.length;
  const [preferTree, setPreferTree] = useState(false);
  const [recordLine, setRecordLine] = useState<number>();
  const [checking, setChecking] = useState(false);
  const canCheck =
    !!context.openEvidence &&
    resource.entry.kind === 'file' &&
    !resource.derivation &&
    !!data &&
    !data.binary &&
    !data.truncated &&
    manuscriptFormats.includes(resource.entry.extension.toLowerCase());
  const showCitations = checking && canCheck;
  useEffect(() => {
    const anchor = context.evidence?.anchor;
    if (anchor?.kind !== 'text' && anchor?.kind !== 'reference') return;
    setChecking(false);
    setPreferTree(false);
    setRecordLine(undefined);
    setRaw(anchor.kind === 'text');
  }, [context.evidence, setRaw]);
  const available = context.available;
  const hasView = useMemo(
    () => !available || !!(data && !data.binary && !data.truncated && available(data.text)),
    [data, available],
  );
  const reading =
    hasView && data && !data.truncated && !data.binary
      ? (context.readingView ?? xmlView(data.text, resource.entry.extension))
      : undefined;
  const canChooseTree = (references || !!reading) && !!structured && !structured.error;
  const showReading = !!reading && !showCitations && !raw && !(preferTree && canChooseTree);
  const showReferences = references && !raw && !(preferTree && canChooseTree);
  const tree = !showReferences && !showReading && !raw && !structured?.error ? structured : null;
  const table = ['csv', 'tsv'].includes(resource.entry.extension);
  const textControls = !table && !showReading && !showReferences && !showCitations;
  usePreviewCommands(
    context,
    useMemo(
      () => [
        ...(canCheck
          ? [
              {
                id: 'check-citations',
                label: () => (showCitations ? tr('Close Citation Check') : tr('Check Citations')),
                aliases: ['bibliography', 'references'],
                available: !editing,
                run: () => setChecking((value) => !value),
              },
            ]
          : []),
        {
          id: 'view-source',
          label: () =>
            raw && !showCitations
              ? references && !(preferTree && canChooseTree)
                ? tr('Show References')
                : reading
                  ? tr('Show {value}', {
                      value: preferTree && canChooseTree ? tr('Tree') : reading.name,
                    })
                  : tr('Show Document')
              : tr('Show Source'),
          aliases: ['vs'],
          available:
            !editing &&
            !!data &&
            !data.binary &&
            (references ||
              !!reading ||
              showCitations ||
              ['md', 'markdown', 'mdx'].includes(resource.entry.extension) ||
              (!!structured && !data.truncated)),
          run: () => {
            setRecordLine(undefined);
            setChecking(false);
            setRaw((value) => showCitations || !value);
          },
        },
        ...(canChooseTree
          ? [
              {
                id: reading ? 'reading-view' : 'bibliography-view',
                label: () =>
                  showReferences || showReading
                    ? tr('Show Tree')
                    : reading
                      ? tr('Show {name}', { name: reading.name })
                      : tr('Show References'),
                available: !editing,
                run: () => {
                  setRaw(false);
                  setPreferTree(showReferences || showReading);
                },
              },
            ]
          : []),
        // the header's size and wrap buttons, which Essential leaves here
        {
          id: 'text-smaller',
          label: 'Smaller Preview Text',
          aliases: ['zoom out', 'font size'],
          available: !editing && !!data && !data.binary && textControls && scale > 0.6,
          run: () => setScale((value) => Math.max(0.6, value - 0.1)),
        },
        {
          id: 'text-larger',
          label: 'Larger Preview Text',
          aliases: ['zoom in', 'font size'],
          available: !editing && !!data && !data.binary && textControls && scale < 2.5,
          run: () => setScale((value) => Math.min(2.5, value + 0.1)),
        },
        {
          id: 'text-size-reset',
          label: 'Reset Preview Text Size',
          aliases: ['actual size', 'font size'],
          available: !editing && !!data && !data.binary && textControls && scale !== 1,
          run: () => setScale(1),
        },
        {
          id: 'text-wrap',
          label: () => (wrap ? tr('Stop Wrapping Lines') : tr('Wrap Lines')),
          aliases: ['wrap', 'word wrap'],
          available: !editing && !!data && !data.binary && textControls,
          run: () => setWrap((value) => !value),
        },
      ],
      [
        editing,
        raw,
        data,
        resource.entry.extension,
        structured,
        setRaw,
        scale,
        setScale,
        wrap,
        setWrap,
        textControls,
        showCitations,
        canCheck,
        references,
        preferTree,
        canChooseTree,
        reading,
        showReading,
        showReferences,
      ],
    ),
  );
  if (editing && paneID)
    return (
      <FileEditor
        resourceID={resource.id}
        paneID={paneID}
        bufferID={bufferID}
        header={context.commands?.header}
        focus={editing === 'asked'}
        onClose={() => {
          onEditingChange?.(false);
          setEditing(false);
          setReading((value) => value + 1);
        }}
      />
    );
  if (error)
    return (
      <PreviewFailure
        context={context}
        icon="warning"
        title={tr("Can't read this file")}
        detail={error}
      />
    );
  if (!data) return <Loading />;
  if (data.binary) return <UnknownFile {...context} />;
  const ext = resource.entry.extension;
  const markdown = ['md', 'markdown', 'mdx'].includes(ext);
  const language = languageFor(resource.entry)?.prism;
  if (bibliography === null && !raw) return <Loading label={tr('Reading references…')} />;
  // The view switch stands last in its toolbar, here and in the tree's. A plane header packs the
  // toolbar against the plane's own buttons, so what stands last keeps its place when a view's
  // own tools come and go before it: Tree and Source stay under the pointer.
  const viewControls = (
    <>
      {reading && (
        <button
          {...headerItem('reading', 5, [
            canChooseTree ? 'preview.reading-view' : 'preview.view-source',
          ])}
          aria-pressed={showReading}
          className={showReading ? 'selected' : ''}
          onClick={() => {
            setChecking(false);
            setPreferTree(false);
            setRaw(false);
          }}
        >
          {reading.name}
        </button>
      )}
      {canCheck && (
        <button
          {...headerItem('citations', 5, ['preview.check-citations'])}
          aria-pressed={showCitations}
          className={showCitations ? 'selected' : ''}
          title={tr('Check citations against bibliography files or a local Zotero library')}
          onClick={() => setChecking((value) => !value)}
        >
          {tr('Citations')}
        </button>
      )}
      {references && (
        <button
          {...headerItem('references', 5, [
            canChooseTree ? 'preview.bibliography-view' : 'preview.view-source',
          ])}
          className={showReferences ? 'selected' : ''}
          aria-pressed={showReferences}
          onClick={() => {
            setPreferTree(false);
            setRaw(false);
          }}
        >
          {tr('References')}
        </button>
      )}
      {(markdown ||
        (!!structured && !data.truncated && ((!references && !reading) || !structured?.error))) && (
        <button
          {...headerItem('document', 5, [
            canChooseTree
              ? reading
                ? 'preview.reading-view'
                : 'preview.bibliography-view'
              : 'preview.view-source',
          ])}
          className={!showCitations && !raw && !showReferences && !showReading ? 'selected' : ''}
          aria-pressed={!showCitations && !raw && !showReferences && !showReading}
          onClick={() => {
            setChecking(false);
            setPreferTree(references || !!reading);
            setRaw(false);
          }}
        >
          {markdown ? tr('Document') : tr('Tree')}
        </button>
      )}
      {(references ||
        reading ||
        markdown ||
        showCitations ||
        (!!structured && !data.truncated)) && (
        <button
          {...headerItem('source', 5, ['preview.view-source'])}
          className={raw && !showCitations ? 'selected' : ''}
          aria-pressed={raw && !showCitations}
          onClick={() => {
            setRecordLine(undefined);
            setChecking(false);
            setRaw(true);
          }}
        >
          {tr('Source')}
        </button>
      )}
      {editable && (
        <button
          {...headerItem('edit', 3, ['edit-file'])}
          title={withShortcut(tr('Edit Text'), editKeys)}
          onClick={startEditing}
        >
          {tr('Edit')}
        </button>
      )}
    </>
  );
  return (
    <div className="text-viewer">
      {!tree && (
        <PreviewToolbar context={context}>
          <span className="toolbar-spacer" />
          {/* Essential leaves the text size to "…"; a CSV or TSV table has neither size nor wrap */}
          {context.toolbar !== 'essential' && textControls && (
            <>
              <button
                {...headerItem('smaller', 8, ['preview.text-smaller'])}
                aria-label={tr('Smaller preview text')}
                disabled={scale <= 0.6}
                onClick={() => setScale((value) => Math.max(0.6, value - 0.1))}
              >
                −
              </button>
              <button
                {...headerItem('size', 8, ['preview.text-size-reset'])}
                title={tr('Reset preview text size')}
                onClick={() => setScale(1)}
              >
                {tr('{round} px', { round: Math.round(textSettings.fontSize) })}
              </button>
              <button
                {...headerItem('larger', 8, ['preview.text-larger'])}
                aria-label={tr('Larger preview text')}
                disabled={scale >= 2.5}
                onClick={() => setScale((value) => Math.min(2.5, value + 0.1))}
              >
                +
              </button>
            </>
          )}
          {textControls && (
            <button
              {...headerItem('wrap', 6, ['preview.text-wrap'])}
              aria-pressed={wrap}
              onClick={() => setWrap((value) => !value)}
            >
              {tr('Wrap')}
            </button>
          )}
          {viewControls}
        </PreviewToolbar>
      )}
      {data.truncated && (
        <p className="inline-warning">
          {tr('Showing the first 4 MB. Open in another app to read the entire file.')}
        </p>
      )}
      {bibliography?.notice && !raw && !tree && (
        <p className="inline-warning">{trMessage(bibliography.notice)}</p>
      )}
      {references && (
        <Activity mode={showReferences ? 'visible' : 'hidden'}>
          <BibliographyView
            context={context}
            entries={bibliography!.entries}
            onSource={(offset) => {
              setRecordLine(
                data.text
                  .replace(/^\uFEFF/, '')
                  .replace(/\r\n?/g, '\n')
                  .slice(0, offset)
                  .split('\n').length,
              );
              setRaw(true);
            }}
          />
        </Activity>
      )}
      {reading && (
        <Activity mode={showReading ? 'visible' : 'hidden'}>
          <Suspense fallback={<Loading />}>
            <reading.Body
              text={data.text}
              context={context}
              showLine={(line: number) => {
                setRecordLine(line);
                setChecking(false);
                setRaw(true);
              }}
            />
          </Suspense>
        </Activity>
      )}
      {showCitations ? (
        <ManuscriptCitations
          context={context}
          text={data.text}
          onLine={(line) => {
            setRecordLine(line);
            setChecking(false);
            setRaw(true);
          }}
        />
      ) : showReferences || showReading ? null : table ? (
        <DelimitedTable
          text={data.text}
          state={context.state}
          delimiter={ext === 'tsv' ? '\t' : ','}
          anchor={context.evidence?.anchor.kind === 'cells' ? context.evidence.anchor : undefined}
        />
      ) : markdown && !raw ? (
        <article className="markdown" ref={markdownRef}>
          <MarkdownContent
            text={data.text}
            path={context.resource.entry.path}
            openRelated={context.openRelated}
          />
        </article>
      ) : tree ? (
        <StructuredTree context={context} data={tree} viewControls={viewControls} />
      ) : (
        <>
          {structured?.error && !raw && (
            <p className="inline-warning">
              {/* a file too large for the tree says so alone; a broken one says where */}
              {trMessage(structured.error)}
            </p>
          )}
          <Code
            text={data.text}
            state={context.state}
            language={language}
            line={recordLine ?? evidenceLine}
            settings={textSettings}
            wordWrap={wrap}
          />
        </>
      )}
    </div>
  );
}
