import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { previewProblem } from '@/renderer/previews/preview-problem';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import type { DocumentData } from '@/domain/services';
import type { MailAttachment, MailMessage } from '@/domain/previews/mail/message';
import type { Mailbox } from '@/domain/previews/mail/mailbox';
import type { AttachmentDestination, PreviewContext } from '@/renderer/previews/contracts';
import { formatBytes, kindLabel } from '@/domain/files/entries';
import { anchoredLine } from '@/domain/files/inspection';
import { mailboxLimits } from '@/domain/previews/mail/mailbox';
import { PreviewToolbar, usePreviewCommands } from '@/renderer/previews/controls';
import { usePreviewState } from '@/renderer/previews/state';
import { useOfficeDocument } from '@/renderer/previews/useOfficeDocument';
import { useHtmlPreview } from '@/renderer/previews/web/useHtmlPreview';
import { Empty, Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { report } from '@/renderer/state/store';
import './mail.css';
import { FileName } from '@/renderer/ui/FileName';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { useMailFilter } from './mail-filter';

type MailView = 'html' | 'text';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const shownDate = (date: string, time?: number) =>
  time === undefined ? date : dateTime.format(time);

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={'card-field mail-field-' + label.toLowerCase()}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The message's HTML body, served from its own parts with no scripts and nothing remote. */
function MessageFrame({ context, message }: { context: PreviewContext; message?: number }) {
  const capability = useHtmlPreview(context, 0, message);
  if (capability.status === 'loading') return <Loading label={tr('Opening message…')} />;
  if (capability.status === 'closed') return null;
  if (capability.status === 'error')
    return (
      <Empty icon="warning" title={tr("Can't show this message")} detail={capability.message} />
    );
  return (
    <>
      {!!capability.preview.blocked && (
        <p className="inline-warning" role="status">
          {tr('Remote images are blocked.')}
        </p>
      )}
      <iframe
        key={capability.preview.id}
        className="html-preview-frame mail-frame"
        title={tr('Message body')}
        src={capability.preview.url}
        sandbox=""
        referrerPolicy="no-referrer"
        allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
        tabIndex={context.interactive ? 0 : -1}
        style={{ pointerEvents: context.interactive ? 'auto' : 'none' }}
      />
    </>
  );
}

// the MIME family when a name has no extension; MIME types themselves are not for people
const mimeFamilies: Readonly<Record<string, string>> = {
  image: tr('Image'),
  audio: tr('Audio'),
  video: tr('Video'),
  text: tr('Text'),
};
/** An attachment's kind as the Kind column names a file: by its extension, else its MIME family. */
function attachmentKind({ name, type }: MailAttachment): string {
  const extension = /\.([^./]+)$/.exec(name)?.[1];
  if (extension) return kindLabel({ directory: false, extension, kind: 'file' });
  return mimeFamilies[type.split('/')[0] ?? ''] ?? tr('Document');
}

/** A message's attachments, each saved beside the message or to a folder chosen, where the host
 * can save them; all at once when there are several. `index` is the message's place in a mailbox. */
function Attachments({
  context,
  attachments,
  detailsOnly,
  index,
}: {
  context: PreviewContext;
  attachments: readonly MailAttachment[];
  detailsOnly?: boolean;
  index?: number;
}) {
  const [saving, setSaving] = useState(false);
  const save = detailsOnly ? undefined : context.saveAttachments;
  const run = (parts: readonly number[], destination: AttachmentDestination) => {
    if (!save) return;
    setSaving(true);
    void save({
      message: index,
      attachments: parts.map((part) => ({ part, name: attachments[part]!.name })),
      destination,
    })
      .catch(report)
      .finally(() => setSaving(false));
  };
  const all = attachments.map((_attachment, part) => part);
  return (
    <section className="mail-attachments" aria-label={tr('Attachments')}>
      {detailsOnly && (
        <span className="muted">{tr('Attachment details only in Outlook mailboxes')}</span>
      )}
      <ul>
        {attachments.map((attachment, part) => (
          <li key={part}>
            <FileName name={attachment.name} className="mail-attachment-name" />
            <span className="muted mail-attachment-kind">
              {attachmentKind(attachment)} · {formatBytes(attachment.size)}
            </span>
            {save && (
              <span className="mail-attachment-actions">
                <button
                  type="button"
                  disabled={saving}
                  aria-label={tr('Save {name}', { name: attachment.name })}
                  onClick={() => run([part], 'beside')}
                >
                  {tr('Save')}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  aria-label={tr('Save {name} to…', { name: attachment.name })}
                  onClick={() => run([part], 'choose')}
                >
                  {tr('Save To…')}
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {save && attachments.length > 1 && (
        <div className="mail-attachments-all">
          <button type="button" disabled={saving} onClick={() => run(all, 'beside')}>
            {tr('Save All')}
          </button>
          <button type="button" disabled={saving} onClick={() => run(all, 'choose')}>
            {tr('Save All To…')}
          </button>
        </div>
      )}
    </section>
  );
}

/** The plain body with one line marked and scrolled to the middle: a text anchor's line. */
function MarkedText({ text, line }: { text: string; line: number }) {
  const body = useRef<HTMLPreElement>(null),
    marked = useRef<HTMLSpanElement>(null);
  // Only the body scrolls: scrollIntoView would also scroll the space's own containers.
  useEffect(() => {
    const element = body.current,
      target = marked.current;
    if (element && target)
      element.scrollTop = Math.max(
        0,
        target.offsetTop - element.offsetTop - element.clientHeight / 2,
      );
  }, [text, line]);
  const lines = text.split('\n');
  const before = lines.slice(0, line - 1).join('\n'),
    after = lines.slice(line).join('\n');
  return (
    <pre className="mail-text" tabIndex={0} ref={body}>
      {line > 1 && before + '\n'}
      <span ref={marked} className="evidence-line">
        {lines[line - 1]}
      </span>
      {line < lines.length && '\n' + after}
    </pre>
  );
}

/** One message: its header, attachments and body. `index` is its place in a mailbox. */
function MessageView({
  context,
  mail,
  index,
}: {
  context: PreviewContext;
  mail: MailMessage;
  index?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const fields = useId();
  const [view, setView] = usePreviewState<MailView>(context, 'mail.view', 'html');
  const evidence = context.evidence;
  const line =
    evidence?.anchor.kind === 'text' && mail.text !== undefined
      ? anchoredLine(mail.text, evidence.anchor, evidence.quote)
      : undefined;
  // A text anchor points into the plain body: show it there, whichever view was chosen.
  useEffect(() => {
    if (line !== undefined) setView('text');
  }, [line, setView]);
  const html = mail.html && (view === 'html' || mail.text === undefined);
  const save = mail.attachmentDetailsOnly ? undefined : context.saveAttachments;
  usePreviewCommands(
    context,
    useMemo(
      () => [
        {
          id: 'mail-view',
          label: () => (html ? tr('Show Plain Text') : tr('Show HTML Message')),
          available: mail.html && mail.text !== undefined,
          run: () => setView(html ? 'text' : 'html'),
        },
        {
          id: 'mail-save-attachments',
          label: mail.attachments.length === 1 ? tr('Save Attachment') : tr('Save All Attachments'),
          aliases: ['attachments', 'save attachments'],
          available: !!save && mail.attachments.length > 0,
          run: () =>
            save?.({
              message: index,
              attachments: mail.attachments.map(({ name }, part) => ({ part, name })),
              destination: 'beside',
            }),
        },
      ],
      [html, mail.html, mail.text, mail.attachments, setView, save, index],
    ),
  );
  return (
    <article className="mail-message" aria-label={mail.subject || tr('Message')}>
      <header className="mail-header" data-expanded={expanded}>
        <div className="mail-heading">
          <h2 className="mail-subject">{mail.subject || tr('No subject')}</h2>
          {(mail.to || mail.cc || mail.from || mail.date) && (
            <button
              type="button"
              className="mail-details"
              aria-label={tr('Message details')}
              aria-controls={fields}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? tr('Less') : tr('Details')}
            </button>
          )}
          {mail.html && mail.text !== undefined && (
            <div className="html-preview-tabs" role="group" aria-label={tr('Message view')}>
              <button type="button" aria-pressed={html} onClick={() => setView('html')}>
                {tr('HTML')}
              </button>
              <button type="button" aria-pressed={!html} onClick={() => setView('text')}>
                {tr('Plain text')}
              </button>
            </div>
          )}
        </div>
        <dl className="card-fields" id={fields}>
          {mail.from && <Field label={tr('From')}>{mail.from}</Field>}
          {mail.to && <Field label={tr('To{recipient}', { recipient: '' })}>{mail.to}</Field>}
          {mail.cc && <Field label={tr('Cc')}>{mail.cc}</Field>}
          {mail.date && <Field label={tr('Date')}>{shownDate(mail.date, mail.time)}</Field>}
        </dl>
        {mail.attachments.length > 0 && (
          <Attachments
            context={context}
            attachments={mail.attachments}
            detailsOnly={mail.attachmentDetailsOnly}
            index={index}
          />
        )}
      </header>
      {html ? (
        <MessageFrame context={context} message={index} />
      ) : line !== undefined && mail.text !== undefined ? (
        <MarkedText text={mail.text} line={line} />
      ) : (
        <pre className="mail-text" tabIndex={0}>
          {mail.text ?? ''}
        </pre>
      )}
      {mail.limited && (
        <p className="inline-warning">
          {trMessage(mail.warning) || tr('Parts of this message are past the reading limits.')}
        </p>
      )}
    </article>
  );
}

/** One message of a mailbox, read on its own when it is chosen. */
function useMailboxMessage(context: PreviewContext, message: number | undefined) {
  const { services, resource, signal } = context;
  const [result, setResult] = useState<{ key: string; data?: DocumentData; error?: string }>();
  const key = `${resource.id}:${message}`;
  useEffect(() => {
    if (message === undefined || signal.aborted) return;
    const requestID = crypto.randomUUID();
    let alive = true;
    services.document(resource.id, { requestID, message }).then(
      (data) => {
        if (alive && !signal.aborted) setResult({ key, data });
      },
      (error: Error) => {
        if (alive && !signal.aborted)
          setResult({
            key,
            error: previewProblem(error, tr("Viewer couldn't read this message.")),
          });
      },
    );
    return () => {
      alive = false;
      void services.cancelDocument(resource.id, requestID).catch(() => {});
    };
  }, [services, resource.id, signal, key, message]);
  return result?.key === key ? result : undefined;
}

function MailboxView({ context, mailbox }: { context: PreviewContext; mailbox: Mailbox }) {
  const [chosen, setChosen] = usePreviewState(context, 'mail.message', 0);
  const filter = useMailFilter(mailbox, chosen);
  const { positions, index, folders } = filter;
  const count = positions.length;
  const selected = positions[index];
  const message = useMailboxMessage(context, selected);
  const list = useRef<HTMLDivElement>(null);
  const rows = count + (mailbox.truncated ? 1 : 0);
  const virtual = useVirtualizer({
    count: rows,
    getScrollElement: () => list.current,
    estimateSize: () => (folders.length > 1 ? 70 : 52),
    overscan: 8,
    initialRect: { width: 260, height: 600 },
    // Keep initialRect until layout gives the list a real box (e.g., before first paint or in tests).
    observeElementRect: (instance, notify) => {
      const element = instance.scrollElement;
      if (!element) return;
      const update = () => {
        const rect = element.getBoundingClientRect();
        if (rect.height > 0 || rect.width > 0) notify({ width: rect.width, height: rect.height });
      };
      update();
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(update);
      observer.observe(element);
      return () => observer.disconnect();
    },
    rangeExtractor: (range) => {
      const items = new Set(defaultRangeExtractor(range));
      if (count > 0) items.add(index);
      return [...items].sort((a, b) => a - b);
    },
  });
  const focusFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(focusFrame.current), []);
  const choose = (next: number) => {
    const position = Math.max(0, Math.min(next, count - 1));
    cancelAnimationFrame(focusFrame.current);
    focusFrame.current = 0;
    setChosen(positions[position]!);
    virtual.scrollToIndex(position, { align: 'auto' });
    const focus = () => {
      const button = list.current?.querySelector<HTMLButtonElement>(
        `button[data-index="${position}"]`,
      );
      button?.focus();
      return Boolean(button);
    };
    if (!focus()) focusFrame.current = requestAnimationFrame(focus);
  };
  const keydown = (event: KeyboardEvent<HTMLOListElement>) => {
    const moves: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      Home: 0,
      End: count - 1,
    };
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    choose(next);
  };
  usePreviewCommands(
    context,
    useMemo(
      () => [
        {
          id: 'mail-next',
          label: 'Next Message',
          available: index < count - 1,
          run: () => {
            const next = Math.min(index + 1, count - 1);
            setChosen(positions[next]!);
            virtual.scrollToIndex(next, { align: 'auto' });
          },
        },
        {
          id: 'mail-previous',
          label: 'Previous Message',
          available: index > 0,
          run: () => {
            const next = Math.max(index - 1, 0);
            setChosen(positions[next]!);
            virtual.scrollToIndex(next, { align: 'auto' });
          },
        },
      ],
      [index, count, positions, setChosen, virtual],
    ),
  );
  useEffect(() => {
    if (count) virtual.scrollToIndex(index, { align: 'auto' });
  }, [positions, count, index, virtual]);
  if (!mailbox.messages.length)
    return (
      <Empty
        icon="mail"
        title={tr('No messages')}
        detail={tr('Viewer found no messages in this mailbox file.')}
      />
    );
  return (
    <div className="mailbox">
      <PreviewToolbar context={context}>
        <span className="muted tabular">
          {(count ? index + 1 : 0).toLocaleString(currentLanguage())} /{' '}
          {count.toLocaleString(currentLanguage())}
          {mailbox.truncated ? '+' : ''}
        </span>
      </PreviewToolbar>
      <div className="mailbox-filters">
        {folders.length > 1 && (
          <ChoiceButton
            label={tr('Mailbox folder')}
            choices={folders}
            value={filter.folder}
            onChoose={filter.setFolder}
          />
        )}
        <input
          type="search"
          value={filter.query}
          onChange={(event) => filter.setQuery(event.currentTarget.value)}
          aria-label={tr('Filter messages')}
          placeholder={tr('Filter sender or subject')}
        />
        {(filter.query || filter.folder) && (
          <button type="button" onClick={filter.clear}>
            {tr('Clear filters')}
          </button>
        )}
      </div>
      {!count ? (
        <Empty
          icon="mail"
          title={tr('No matching messages')}
          detail={tr('Try another sender, subject or folder.')}
        />
      ) : (
        <div className="mailbox-layout">
          <div ref={list} className="mailbox-messages">
            <ol
              className="mailbox-list"
              aria-label={tr('Messages')}
              onKeyDown={keydown}
              style={{ height: virtual.getTotalSize() }}
            >
              {virtual.getVirtualItems().map((item) => {
                const source = positions[item.index];
                const row = source === undefined ? undefined : mailbox.messages[source];
                return row ? (
                  <li
                    key={item.key}
                    style={{ height: item.size, transform: `translateY(${item.start}px)` }}
                  >
                    <button
                      type="button"
                      data-index={item.index}
                      aria-current={item.index === index}
                      tabIndex={item.index === index ? 0 : -1}
                      onClick={() => choose(item.index)}
                    >
                      <span className="mailbox-from">{row.from || tr('Unknown sender')}</span>
                      <span className="muted tabular">{shownDate(row.date, row.time)}</span>
                      <span className="mailbox-subject">{row.subject || tr('No subject')}</span>
                      {row.folder && (
                        <span className="mailbox-subject muted" title={row.folder}>
                          {row.folder}
                        </span>
                      )}
                    </button>
                  </li>
                ) : (
                  <li
                    key="truncated"
                    className="muted mail-notice"
                    style={{ height: item.size, transform: `translateY(${item.start}px)` }}
                  >
                    {trMessage(mailbox.warning) ||
                      tr('The first {messages} messages are listed.', {
                        messages: mailboxLimits.messages.toLocaleString(currentLanguage()),
                      })}
                  </li>
                );
              })}
            </ol>
          </div>
          <div className="mailbox-message">
            {!message ? (
              <Loading label={tr('Reading message…')} />
            ) : message.error ? (
              <Empty icon="warning" title={tr("Can't read this message")} detail={message.error} />
            ) : message.data?.mail ? (
              <MessageView
                key={selected}
                context={context}
                mail={message.data.mail}
                index={selected}
              />
            ) : (
              <Empty icon="warning" title={tr("Can't read this message")} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SingleMessage({ context, mail }: { context: PreviewContext; mail: MailMessage }) {
  const [selected, setSelected] = useState<number>();
  const previous = useRef<number | undefined>(undefined);
  const links = useRef<HTMLDivElement>(null);
  const open = selected === undefined ? undefined : mail.attached?.[selected];
  useLayoutEffect(() => {
    const focus = selected === undefined ? previous.current : 0;
    previous.current = selected;
    if (focus !== undefined) links.current?.querySelectorAll('button')[focus]?.focus();
  }, [selected]);
  return (
    <div className="mail-single">
      {!!mail.attached?.length && (
        <div className="mail-related" ref={links} role="group" aria-label={tr('Attached messages')}>
          {open ? (
            <button type="button" onClick={() => setSelected(undefined)}>
              {tr('Back to original message')}
            </button>
          ) : (
            mail.attached.map((message, index) => {
              const subject = message.subject || tr('No subject');
              return (
                <button
                  type="button"
                  key={index}
                  onClick={() => setSelected(index)}
                  title={subject}
                  aria-label={tr('Read attached message {subject}', { subject })}
                >
                  <span className="muted">{tr('Attached message')}</span>
                  <span>{subject}</span>
                </button>
              );
            })
          )}
        </div>
      )}
      <MessageView key={selected ?? 'original'} context={context} mail={open ?? mail} />
    </div>
  );
}

/** Email and mailbox files. */
export default function MailPreview(context: PreviewContext) {
  const { document, error, retry } = useOfficeDocument(context);
  if (error)
    return (
      <PreviewFailure
        context={context}
        icon="warning"
        title={tr("Can't read this email")}
        detail={error}
        onRetry={context.retry ?? retry}
      />
    );
  if (!document) return <Loading label={tr('Reading email…')} />;
  if (document.mailbox) return <MailboxView context={context} mailbox={document.mailbox} />;
  if (document.mail) return <SingleMessage context={context} mail={document.mail} />;
  return (
    <PreviewFailure
      context={context}
      icon="warning"
      title={tr('No email message')}
      detail={tr('Viewer found no email message in this file.')}
    />
  );
}
