/** The feature page: one file, no network, everything in it as text the browser finds. */
import { runScript } from '@tools/review/report';
import type { TryResult } from '@tools/try/results';
import type { ManualCheck } from './catalog';
import type { ScenePicture } from './evidence';

export interface PageScene {
  id: string;
  title: string;
  picture?: ScenePicture;
  result?: TryResult;
}

export interface PageCheck extends ManualCheck {
  /** Whether `pnpm try <number>` prepares it; the others need a server of the person's. */
  prepared: boolean;
  result?: TryResult;
}

export interface PageRow {
  group?: string;
  name: string;
  key: string;
  commands: readonly { id: string; label?: string }[];
  menu: string;
  learn: string;
  behind?: string;
  planned?: { today: string; proposal: string };
  scenes: readonly PageScene[];
  checks: readonly PageCheck[];
  /** What to give `pnpm try` for it, when something shows it. */
  attempt?: string;
}

export interface PageArea {
  title: string;
  rows: readonly PageRow[];
}

export interface FeaturePage {
  areas: readonly PageArea[];
  made: string;
  /** Commands the app has and the map does not name. */
  unnamed: readonly { id: string; label: string }[];
}

const escaped = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** The Markdown the pages' cells use: bold, code and links, whose pages are beside the docs. */
export function inline(markdown: string): string {
  return escaped(markdown)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/_([^_]+)_/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, text: string, target: string) => {
      const file = target.startsWith('../') ? target.slice(3) : 'reference/' + target;
      return /^https?:/.test(target)
        ? `<a href="${target}">${text}</a>`
        : `<a href="../../../../../docs/${file}">${text}</a>`;
    });
}

/** An area's id in the page, apart from the ids of the page's own controls. */
const areaID = (title: string) =>
  'area-' +
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const copyButton = (attempt: string) =>
  `<button type="button" class="try" data-copy="pnpm try ${escaped(attempt)}"><code>pnpm try ${escaped(attempt)}</code></button>`;

function resultText(result: TryResult | undefined, none: string): string {
  if (!result) return `<span class="state">${none}</span>`;
  const day = result.at.slice(0, 10) + (result.script ? ' by a script' : '');
  const note = result.note ? ': ' + escaped(result.note) : '';
  return result.result === 'pass'
    ? `<span class="state pass">Passed ${day}${note}</span>`
    : `<span class="state fail">Failed ${day}${note}</span>`;
}

function sceneFigure(scene: PageScene): string {
  const source = scene.picture && '../review/' + scene.picture.image.split('\\').join('/');
  const picture = source
    ? `<a href="${escaped(source)}"><img loading="lazy" src="${escaped(source)}" alt="${escaped(scene.title)}"></a>`
    : '<div class="none">No picture yet</div>';
  const problems = (scene.picture?.problems ?? [])
    .map((problem) => `<span class="state fail">${escaped(problem)}</span>`)
    .join('');
  return `<figure>${picture}<figcaption>${escaped(scene.title)}${problems}${
    scene.result ? resultText(scene.result, '') : ''
  }${copyButton(scene.id)}</figcaption></figure>`;
}

function checkItem(check: PageCheck): string {
  const part = (name: string, text: string | undefined) =>
    text ? `<dt>${name}</dt><dd>${inline(text.replace(/\n```[\s\S]*?```/g, ''))}</dd>` : '';
  return `<li><h4>${check.number}. ${inline(check.title)}</h4>${resultText(check.result, 'Not checked')}${
    check.prepared ? copyButton(String(check.number)) : '<span class="state">Set up by hand</span>'
  }<dl>${part('Setup', check.setup)}${part('Do', check.steps)}${part('See', check.mustSee)}</dl></li>`;
}

function rowHTML(row: PageRow): string {
  const failed =
    row.checks.some((check) => check.result?.result === 'fail') ||
    row.scenes.some((scene) => scene.result?.result === 'fail' || scene.picture?.problems.length);
  const waiting = row.checks.filter((check) => !check.result).length;
  const pictured = row.scenes.filter((scene) => scene.picture).length;
  const facts = [
    row.behind ? `<span class="tag">Off · <code>${escaped(row.behind)}</code></span>` : '',
    row.planned ? '<span class="tag">Not built</span>' : '',
    failed ? '<span class="tag fail">Has a problem</span>' : '',
    pictured
      ? `<span class="tag">${pictured} ${pictured === 1 ? 'picture' : 'pictures'}</span>`
      : '',
    waiting ? `<span class="tag">${waiting} to check</span>` : '',
  ].join('');
  const commands = row.commands
    .map(
      (command) =>
        `${command.label ? `<strong>${escaped(command.label)}</strong> ` : ''}<code>${escaped(command.id)}</code>`,
    )
    .join(', ');
  const line = (name: string, html: string) => (html ? `<dt>${name}</dt><dd>${html}</dd>` : '');
  return `<details class="feature"${row.behind ? ' data-behind' : ''}${failed ? ' data-failed' : ''}${row.planned ? ' data-planned' : ''}${
    pictured || row.planned ? '' : ' data-unpictured'
  }${waiting ? ' data-waiting' : ''}><summary><span class="name">${inline(row.name)}</span><span class="key">${inline(
    row.key,
  )}</span><span class="facts">${facts}</span></summary><div class="body"><dl>${line('⌘K', commands)}${line(
    'Menu',
    inline(row.menu),
  )}${line('Learn', inline(row.learn))}${line('Today', inline(row.planned?.today ?? ''))}${line(
    'Plan',
    inline(row.planned?.proposal ?? ''),
  )}${line(
    'Try',
    row.attempt ? copyButton(row.attempt) : '',
  )}</dl>${row.checks.length ? `<ol class="checks">${row.checks.map(checkItem).join('')}</ol>` : ''}${
    row.scenes.length ? `<div class="scenes">${row.scenes.map(sceneFigure).join('')}</div>` : ''
  }</div></details>`;
}

function areaHTML(area: PageArea): string {
  let group: string | undefined;
  const rows = area.rows.map((row) => {
    const heading = row.group && row.group !== group ? `<h3>${escaped(row.group)}</h3>` : '';
    group = row.group;
    return heading + rowHTML(row);
  });
  return `<section id="${areaID(area.title)}"><h2>${escaped(area.title)}</h2>${rows.join('')}</section>`;
}

/** Runs in the page: the search, the filters and the copy buttons. */
function behavior(): void {
  const search = document.querySelector<HTMLInputElement>('#search')!;
  const count = document.querySelector<HTMLElement>('#count')!;
  const filters = [...document.querySelectorAll<HTMLButtonElement>('[data-filter]')];
  const features = [...document.querySelectorAll<HTMLElement>('.feature')];
  const texts = new Map(features.map((item) => [item, item.textContent.toLowerCase()]));
  let filter = '';
  const apply = () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const feature of features) {
      const text = texts.get(feature)!;
      const fits =
        (!filter || feature.hasAttribute('data-' + filter)) &&
        words.every((word) => text.includes(word));
      feature.hidden = !fits;
      if (fits) shown++;
    }
    for (const section of document.querySelectorAll<HTMLElement>('main section')) {
      section.hidden = !section.querySelector('.feature:not([hidden])');
      const link = document.querySelector<HTMLElement>(`nav a[href="#${section.id}"]`);
      if (link) link.hidden = section.hidden;
      for (const heading of section.querySelectorAll('h3')) {
        let next = heading.nextElementSibling;
        while (next instanceof HTMLElement && next.matches('.feature') && next.hidden)
          next = next.nextElementSibling;
        heading.hidden = !next?.matches('.feature');
      }
    }
    count.textContent = `${shown} of ${features.length}`;
  };
  search.addEventListener('input', apply);
  for (const button of filters)
    button.addEventListener('click', () => {
      filter = button.dataset.filter!;
      for (const other of filters) other.setAttribute('aria-pressed', String(other === button));
      apply();
    });
  document.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-copy]');
    if (!button) return;
    void navigator.clipboard.writeText(button.dataset.copy!).then(() => {
      button.classList.add('copied');
      setTimeout(() => button.classList.remove('copied'), 1200);
    });
  });
  apply();
}

export function featurePage(page: FeaturePage, styles: string): string {
  const rows = page.areas.flatMap((area) => area.rows);
  const total = (test: (row: PageRow) => unknown) => rows.filter(test).length;
  const filters: [string, string, number][] = [
    ['', 'All', rows.length],
    ['failed', 'Has a problem', total((row) => rowHTML(row).includes(' data-failed'))],
    ['waiting', 'To check', total((row) => row.checks.some((check) => !check.result))],
    ['behind', 'Off', total((row) => row.behind)],
    ['planned', 'Not built', total((row) => row.planned)],
    [
      'unpictured',
      'No picture',
      total((row) => !row.planned && !row.scenes.some((scene) => scene.picture)),
    ],
  ];
  const unnamed = page.unnamed.length
    ? `<p class="unnamed">Not in the map yet: ${page.unnamed
        .map((command) => `${escaped(command.label)} <code>${escaped(command.id)}</code>`)
        .join(', ')}</p>`
    : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Viewer features</title>
<link rel="icon" type="image/png" href="../../assets/icon.png">
<style>${styles}</style>
</head>
<body>
<header><h1>Viewer features</h1>
<input id="search" type="search" placeholder="Search features, commands and checks" aria-label="Search features" autofocus>
<div class="filters">${filters
    .map(
      ([id, label, number], index) =>
        `<button type="button" data-filter="${id}" aria-pressed="${index === 0}">${label} <span>${number}</span></button>`,
    )
    .join('')}</div>
<span id="count"></span></header>
<nav aria-label="Areas">${page.areas
    .map(
      (area) =>
        `<a href="#${areaID(area.title)}">${escaped(area.title)} <span>${area.rows.length}</span></a>`,
    )
    .join('')}</nav>
<main>${unnamed}${page.areas.map(areaHTML).join('')}</main>
<footer>Made ${escaped(page.made)} by <code>pnpm features</code></footer>
<script>${runScript(behavior)}</script>
</body>
</html>
`;
}
