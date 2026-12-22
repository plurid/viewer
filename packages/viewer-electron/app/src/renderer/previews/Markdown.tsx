import { tr } from '@/domain/language/text';
import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import Prism from 'prismjs';
import type { Components, UrlTransform } from 'react-markdown';
import { headingSlugs } from '@/domain/help/pages';
import { highlightedLines } from './highlight';
import { languageByID, languageFor, loadPrismGrammar } from './languages';
import { relativeLinkTarget } from '@/domain/workspaces/planes';

/** A Prism grammar, loaded on first use: the component renders again once it is ready. */
export function usePrismGrammar(id: string | undefined): Prism.Grammar | undefined {
  const [, setLoaded] = useState(0);
  useEffect(() => {
    if (!id || Prism.languages[id]) return;
    let live = true;
    void loadPrismGrammar(id).then(() => {
      if (live) setLoaded((count) => count + 1);
    });
    return () => {
      live = false;
    };
  }, [id]);
  return id ? Prism.languages[id] : undefined;
}

/** Code highlighted in the language it names (`rust`, `ts`, `sh`): a fence, a notebook cell. */
export function HighlightedCode({ language, text }: { language: string; text: string }) {
  const id =
    languageByID(language)?.prism ??
    languageFor({ name: '', extension: language })?.prism ??
    language;
  const grammar = usePrismGrammar(id);
  const lines = useMemo(
    () => (grammar && text.length <= 1_000_000 ? highlightedLines(text, grammar) : null),
    [grammar, text],
  );
  if (!lines) return <code className={`language-${language}`}>{text}</code>;
  return (
    <code className={`language-${language}`}>
      {lines.map((segments, line) => (
        <span key={line}>
          {line > 0 && '\n'}
          {segments.map((segment, index) =>
            segment.className ? (
              <span key={index} className={segment.className}>
                {segment.text}
              </span>
            ) : (
              segment.text
            ),
          )}
        </span>
      ))}
    </code>
  );
}

/** What choosing a link does, and what its tooltip says. */
export interface MarkdownLink {
  title?: string;
  open(): void;
}
export interface MarkdownContentProps {
  text: string;
  /** The document's own path: its relative links open beside its plane. */
  path: string;
  openRelated?(path: string): void;
  /** Images the document embeds, by the URL its text names them with: `data:` URIs only. */
  images?: Readonly<Record<string, string>>;
  /** Decides every link in place of the relative-file rule; a link it leaves out stays text. */
  link?(href: string | undefined): MarkdownLink | undefined;
  /** The address of a picture the document names, for documents that ship with Viewer. */
  picture?(source: string): string | undefined;
  /** Headings carry the names the web copy of the document gives them, as `data-anchor`, so a
   * link can land on one. Not as `id`: a heading named Viewer would repeat the window's own. */
  anchors?: boolean;
}

interface TreeNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: TreeNode[];
}
const nodeText = (node: TreeNode): string =>
  node.type === 'text' ? (node.value ?? '') : (node.children ?? []).map(nodeText).join('');
/** Names each heading of the rendered tree, in document order. */
function headingAnchors() {
  return (tree: TreeNode) => {
    const slug = headingSlugs();
    const visit = (node: TreeNode) => {
      if (node.type === 'element' && /^h[1-6]$/.test(node.tagName ?? ''))
        node.properties = { ...node.properties, dataAnchor: slug(nodeText(node)) };
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}

/** Markdown without its raw HTML. Local links act, other images are only named, and a fence
 * that names its language is highlighted in it. */
export function MarkdownContent({
  text,
  path,
  openRelated,
  images,
  link,
  picture,
  anchors,
}: MarkdownContentProps) {
  const embedded = (url: string | undefined) =>
    url && images && Object.hasOwn(images, url)
      ? images[url]
      : url && picture
        ? picture(url)
        : undefined;
  // an embedded image keeps its name through the URL check; everything else is checked as usual
  const urlTransform: UrlTransform | undefined = images
    ? (url) => (embedded(url) ? url : defaultUrlTransform(url))
    : undefined;
  const components: Components = {
    // Only relative links to local files act, opening them beside this plane.
    a: ({ children, href }) => {
      if (link) {
        const decided = link(href);
        return decided ? (
          <button
            type="button"
            className="markdown-link"
            title={decided.title}
            onClick={() => decided.open()}
          >
            {children}
          </button>
        ) : (
          <span className="markdown-link">{children}</span>
        );
      }
      const target = openRelated && relativeLinkTarget(path, href);
      return target ? (
        <button
          type="button"
          className="markdown-link"
          title={target}
          onClick={() => openRelated?.(target)}
        >
          {children}
        </button>
      ) : (
        <span className="markdown-link">{children}</span>
      );
    },
    img: ({ alt, src }) => {
      const source = embedded(typeof src === 'string' ? src : undefined);
      return source ? (
        <img className="markdown-image" src={source} alt={alt ?? ''} />
      ) : (
        <span className="muted">
          {tr('[Image:')} {alt || tr('external image')}]
        </span>
      );
    },
    code: ({ className, children }) => {
      const fence = /language-([\w+#-]+)/.exec(className ?? '');
      return fence ? (
        <HighlightedCode language={fence[1]!} text={String(children).replace(/\n$/, '')} />
      ) : (
        <code className={className}>{children}</code>
      );
    },
  };
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={anchors ? [headingAnchors] : undefined}
      skipHtml
      urlTransform={urlTransform}
      components={components}
    >
      {text}
    </ReactMarkdown>
  );
}
