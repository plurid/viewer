import { tr } from '@/domain/language/text';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HelpPane } from '@/domain/contracts';
import { helpHome, helpLink, helpPicture, sourceAddress } from '@/domain/help/pages';
import { useCommandSource } from '@/renderer/commands/context';
import type { CommandDefinition } from '@/renderer/commands/registry';
import { MarkdownContent } from '@/renderer/previews/Markdown';
import type { MarkdownLink } from '@/renderer/previews/Markdown';
import { activeWorkspace, report, updatePane, useViewer } from '@/renderer/state/store';
import { Button, Empty, IconButton } from '@/renderer/ui/primitives';
import { helpPictureAddress, helpText, helpTitle } from './pages';
import './help.css';

/** The pages gone through in this plane, nearest last. Kept while the plane is open. */
interface Trail {
  back: string[];
  forward: string[];
}
const trailLength = 50;

/** What a Help plane offers by name; Back and Forward answer the keys a folder gives them. */
export function helpCommands(actions: {
  /** The plane these are for: a key's label asks every command by its name about any plane. */
  paneID: string;
  page(): string;
  trail(): Trail;
  step(direction: -1 | 1): void;
  contents(): void;
}): CommandDefinition[] {
  const mine = (context: { paneID?: string }) => context.paneID === actions.paneID;
  return [
    {
      id: 'back',
      label: tr('Back'),
      group: 'Navigation',
      icon: 'left',
      when: (context) => mine(context) && actions.trail().back.length > 0,
      run: () => actions.step(-1),
    },
    {
      id: 'forward',
      label: tr('Forward'),
      group: 'Navigation',
      icon: 'right',
      when: (context) => mine(context) && actions.trail().forward.length > 0,
      run: () => actions.step(1),
    },
    {
      id: 'help-contents',
      label: tr('Help Contents'),
      group: 'Help',
      icon: 'list',
      aliases: ['guides', 'index', 'table of contents'],
      when: (context) => mine(context) && actions.page() !== helpHome,
      run: actions.contents,
    },
  ];
}

/**
 * Viewer's guides and reference, read from this copy of Viewer: no network. A link to another page
 * opens it here, a link to a heading scrolls to it, and anything else opens in the browser.
 */
export default function HelpPlane({ pane }: { pane: HelpPane }) {
  const page = pane.page;
  const text = helpText(page);
  const release = useViewer((state) => state.bootstrap.release);
  const [trail, setTrail] = useState<Trail>({ back: [], forward: [] });
  const scroller = useRef<HTMLDivElement>(null);
  // the page this plane drew last: a change made elsewhere, such as Help → Keyboard Shortcuts,
  // joins the trail as a link chosen here does
  const drawn = useRef(page);
  const stepping = useRef(false);
  // the heading to land on once the page it is on is drawn
  const landing = useRef<{ page: string; anchor: string } | undefined>(undefined);

  const land = (anchor?: string) => {
    const box = scroller.current;
    if (!box) return;
    const heading = anchor
      ? [...box.querySelectorAll<HTMLElement>('[data-anchor]')].find(
          (item) => item.dataset.anchor === anchor,
        )
      : undefined;
    box.scrollTop = heading ? heading.offsetTop : 0;
  };
  useEffect(() => {
    if (drawn.current === page) return;
    const from = drawn.current;
    drawn.current = page;
    if (stepping.current) {
      stepping.current = false;
      return;
    }
    setTrail((value) => ({ back: [...value.back, from].slice(-trailLength), forward: [] }));
  }, [page]);
  useLayoutEffect(() => {
    const anchor = landing.current?.page === page ? landing.current.anchor : undefined;
    landing.current = undefined;
    land(anchor);
  }, [page]);

  const go = (next: string, anchor?: string) => {
    if (next === page) {
      land(anchor);
      return;
    }
    landing.current = anchor ? { page: next, anchor } : undefined;
    updatePane(pane.id, { page: next });
  };
  const step = (direction: -1 | 1) => {
    const next = (direction < 0 ? trail.back : trail.forward).at(-1);
    if (!next) return;
    stepping.current = true;
    setTrail(
      direction < 0
        ? { back: trail.back.slice(0, -1), forward: [...trail.forward, page] }
        : { back: [...trail.back, page].slice(-trailLength), forward: trail.forward.slice(0, -1) },
    );
    updatePane(pane.id, { page: next });
  };
  const contents = () => go(helpHome);

  const link = (href: string | undefined): MarkdownLink | undefined => {
    const target = helpLink(page, href);
    if (!target) return undefined;
    if (target.kind === 'anchor') return { open: () => land(target.anchor) };
    if (target.kind === 'page' && helpText(target.page) !== undefined)
      return { title: helpTitle(target.page), open: () => go(target.page, target.anchor) };
    // a page this copy does not hold, or a file of the source that is not Help: the web has it
    const address =
      target.kind === 'address'
        ? target.address
        : sourceAddress(
            target.kind === 'page' ? `docs/${target.page}` : target.path,
            release ?? { version: '' },
            target.anchor,
          );
    return {
      title: address,
      open: () => void window.viewer.openAddress(address).catch(report),
    };
  };
  const picture = (source: string) => {
    const name = helpPicture(page, source);
    return name ? helpPictureAddress(name) : undefined;
  };

  useCommandSource(
    `help:${pane.id}`,
    {
      context: () => ({
        scope: 'window',
        workspaceID: activeWorkspace().id,
        paneID: pane.id,
        selection: [],
        clipboard: null,
        jobs: [],
      }),
      definitions: () =>
        helpCommands({
          paneID: pane.id,
          page: () => page,
          trail: () => trail,
          step,
          contents,
        }),
    },
    [pane.id, page, trail],
  );

  return (
    <section className="help-plane" aria-label={tr('Help')}>
      <header className="help-toolbar">
        <IconButton
          icon="left"
          label={tr('Back')}
          disabled={!trail.back.length}
          onClick={() => step(-1)}
        />
        <IconButton
          icon="right"
          label={tr('Forward')}
          disabled={!trail.forward.length}
          onClick={() => step(1)}
        />
        <Button variant="quiet" disabled={page === helpHome} onClick={contents}>
          {tr('Contents')}
        </Button>
      </header>
      <div className="help-page" ref={scroller} tabIndex={0}>
        {text === undefined ? (
          <Empty
            icon="help"
            title={tr('This page is not in this version of Viewer')}
            detail={tr('It may have been renamed or removed.')}
          >
            <Button variant="primary" onClick={contents}>
              {tr('Contents')}
            </Button>
          </Empty>
        ) : (
          <article className="markdown">
            <MarkdownContent text={text} path={page} link={link} picture={picture} anchors />
          </article>
        )}
      </div>
    </section>
  );
}
