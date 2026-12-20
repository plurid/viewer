/**
 * The files a review run shows: generated into the run's own sample home, never the owner's. The
 * names carry the cases that break layouts: a 180-character name, twenty levels of long folder
 * names, spaces and non-Latin scripts.
 */
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { strToU8, zipSync } from 'fflate';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chooseFilePreview, filePreviewModules } from '../../src/domain/previews/formats';
import type { BuiltInPreviewKind } from '../../src/domain/previews/formats';
import type { FileEntry } from '../../src/domain/contracts';
import type { ActionInput, CustomAction } from '../../src/domain/automation/actions';
import { lensFolder, lensSchema, lensSubfolder, lensSuffix } from '../../src/domain/files/lenses';
import { projectDefinitionSchema } from '../../src/domain/workspaces/project';
import { fieldNotesPDF } from '../docs/sample';
import { localSamples } from '../playground/catalog';
import { nestingParts } from '../playground/samples/nesting';
import { modelSamples } from '../playground/samples/models';
import { encodePNG } from './png';
import { encodeQR } from '../../src/domain/barcodes/qr';

/** Relative to the sample home. */
export const sampleFolders = {
  /** The everyday folder most scenes open. */
  samples: 'Review samples',
  /** A second folder, so Recent and the switcher have something to list. */
  projects: 'Projects',
  /** Files named as copies, so the folder shows its insight card. */
  copies: 'Copies',
  /** One file for each preview kind. */
  kinds: 'Kinds',
  research: 'Research',
  drawings: 'Sheet drawings',
  /** A model for each axis convention, and one that cannot be read. */
  models: 'Models',
} as const;

export const workspaceName = 'Field work';

/**
 * The servers a scene with `servers` has saved. The stand-in for ssh answers by host name: it
 * connects to `build-box`, refuses a connection to `unreachable-box` and presents a changed host
 * key for `changed-box` (tests/support/fake-ssh.ts). None of them is on a network.
 */
export const sampleServers = [
  {
    id: 'reviewbuild1',
    name: 'Build box',
    host: 'build-box',
    user: 'al',
    startPath: '/srv/site',
    autoConnect: false,
    sshConfig: 'not-asked',
  },
  {
    id: 'reviewarchiv',
    name: 'Archive',
    host: 'unreachable-box',
    user: 'al',
    port: 2222,
    autoConnect: false,
    sshConfig: 'not-asked',
  },
  {
    id: 'reviewstagin',
    name: 'Staging',
    host: 'changed-box',
    jump: ['bastion.example.com'],
    autoConnect: false,
    sshConfig: 'not-asked',
  },
] as const;

const serverDay = (day: number, hour: number) => Date.UTC(2026, 10, day, hour, 15) / 1000;

/** What the stand-in server holds: a deployed site, with a link that leads somewhere and one that
 * does not. */
/** The sample server's README, as a file opened from it shows. */
const serverReadme = [
  '# Site',
  '',
  'The static site this box serves. Each release is a folder under `releases/`, and `current` links to the one that is live.',
  '',
  '## Deploy',
  '',
  '1. Build on your Mac with `pnpm build`.',
  '2. Copy the archive here, then run `./deploy.sh 2026-11-27`. It unpacks into `releases/` and moves `current`.',
  '3. Open the site and check the footer shows the new date.',
  '',
  '## Logs',
  '',
  '`logs/` holds one file a day, kept for 30 days.',
  '',
].join('\n');
export const serverTree = [
  { path: '/srv', kind: 'directory', modified: serverDay(2, 8) },
  { path: '/srv/site', kind: 'directory', modified: serverDay(28, 9) },
  { path: '/srv/site/assets', kind: 'directory', modified: serverDay(21, 14) },
  { path: '/srv/site/logs', kind: 'directory', modified: serverDay(28, 9) },
  { path: '/srv/site/releases', kind: 'directory', modified: serverDay(27, 17) },
  { path: '/srv/site/releases/2026-11-27', kind: 'directory', modified: serverDay(27, 17) },
  { path: '/srv/site/.git', kind: 'directory', modified: serverDay(27, 16) },
  {
    path: '/srv/site/current',
    kind: 'link',
    target: '/srv/site/releases/2026-11-27',
    modified: serverDay(27, 17),
  },
  { path: '/srv/site/shared', kind: 'link', target: '/mnt/shared', modified: serverDay(2, 8) },
  { path: '/srv/site/index.html', kind: 'file', bytes: 4212, modified: serverDay(27, 17) },
  { path: '/srv/site/robots.txt', kind: 'file', bytes: 96, modified: serverDay(3, 10) },
  { path: '/srv/site/deploy.sh', kind: 'file', bytes: 1840, modified: serverDay(20, 11) },
  { path: '/srv/site/README.md', kind: 'file', text: serverReadme, modified: serverDay(12, 15) },
  {
    path: '/srv/site/site-2026-11-27.tar.gz',
    kind: 'file',
    bytes: 2_412_544,
    modified: serverDay(27, 17),
  },
  { path: '/srv/site/.env.example', kind: 'file', bytes: 310, modified: serverDay(3, 10) },
] as const;
export const lensSample = {
  folder: path.join(sampleFolders.projects, 'Lens sample'),
  name: 'Field notes by kind',
  groupID: 'gnotes',
} as const;
export const gitSample = path.join(sampleFolders.projects, 'Git sample');
/** A JSON file, which opens as a tree and as its source. */
export const dataSample = {
  folder: path.join(sampleFolders.projects, 'Data sample'),
  name: 'Stations.json',
} as const;
export const branchSample = path.join(sampleFolders.projects, 'Branch sample');
/** A folder of its own for the scene that makes a disk image, which adds a file beside it. */
export const diskImageSample = {
  folder: path.join(sampleFolders.projects, 'Disk image sample'),
  name: 'Field survey',
} as const;
/** A folder that declares commands, for the terminal that starts with one. */
/** A folder whose items carry Finder tags, for the dots in folder views and the menu's colors. */
export const tagSample = {
  folder: path.join(sampleFolders.projects, 'Tag sample'),
  /** One red tag: the file whose menu the color row is shown for. */
  red: 'Survey plan.txt',
  /** An untagged file in the tagged folder below: the scene that adds a tag changes only it. */
  changed: path.join('Site photographs', 'Photo list.txt'),
  /** Each item's tags as Finder stores them: a name, then a color number on a second line. */
  items: {
    'Survey plan.txt': ['Red\n6'],
    'Site photographs': ['Green\n2'],
    'Costs 2026.csv': ['Blue\n4', 'Orange\n7'],
    'Field notes.md': ['Field work'],
    'Final report.md': ['Purple\n3', 'Yellow\n5', 'Gray\n1', 'Reviewed'],
    'Untagged draft.txt': [],
  },
} as const;
/** An item's tags as the property list Finder keeps in the item's extended attribute. */
function tagList(tags: readonly string[]): string {
  const escape = (text: string) =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<plist version="1.0"><array>',
    ...tags.map((tag) => `<string>${escape(tag)}</string>`),
    '</array></plist>',
  ].join('');
}
/** A folder for the scenes about archives Viewer opens in part, or not at all. */
export const archiveSample = {
  folder: path.join(sampleFolders.projects, 'Archive sample'),
  /** A ZIP holding two encrypted files, one over 32 MB and one in a compression Viewer skips. */
  closed: 'Site backup.zip',
  /** The second part of an archive cut by size. */
  part: 'Site backup.7z.002',
} as const;
/**
 * The ZIP of `archiveSample.closed`. Its directory marks two files encrypted, gives one a size
 * over 32 MB and one the bzip2 method: the list is all the archive preview reads of them.
 */
function closedArchive(text: string): Buffer {
  const data = Buffer.from(
    zipSync({
      'Site/index.html': strToU8('<h1>Field notes</h1>'),
      'Site/notes.txt': strToU8(text),
      'Site/private/accounts.csv': strToU8('name,amount\n'),
      'Site/private/contacts.csv': strToU8('name,telephone\n'),
      'Site/media/Morning walk.mov': strToU8('movie'),
      'Site/media/Survey map.tiff': strToU8('map'),
    }),
  );
  const encrypted = (record: Buffer) => record.writeUInt16LE(record.readUInt16LE(8) | 1, 8);
  const changes: Record<string, (record: Buffer) => void> = {
    'Site/private/accounts.csv': encrypted,
    'Site/private/contacts.csv': encrypted,
    'Site/media/Morning walk.mov': (record) => record.writeUInt32LE(48_000_000, 24),
    'Site/media/Survey map.tiff': (record) => record.writeUInt16LE(12, 10),
  };
  const mark = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
  for (let at = data.indexOf(mark); at >= 0; at = data.indexOf(mark, at + 4)) {
    const record = data.subarray(at);
    const name = record.subarray(46, 46 + record.readUInt16LE(28)).toString('utf8');
    changes[name]?.(record);
  }
  return data;
}
/** A folder for the scenes about codes: a picture of four labels, and room for a new code. */
export const codeSample = {
  folder: path.join(sampleFolders.projects, 'Code sample'),
  picture: 'Shelf labels.png',
  /** What the labels hold, in reading order. */
  labels: [
    'https://example.com/field-notes',
    'WIFI:T:WPA;S:Field office;P:river-levels-2026;;',
    'Shelf B4, bin 12',
    'https://ana:secret@example.com/',
  ],
  made: 'QR code.svg',
} as const;
export const serviceSample = path.join(sampleFolders.projects, 'Service sample');
export const journalSample = path.join(sampleFolders.projects, 'Journal events');

export function sampleProject(bindings: Record<string, string>) {
  return projectDefinitionSchema.parse({
    version: 1,
    id: '6f1f0f5e-6b1a-4e3c-9d4e-2f6a1c0b7d21',
    name: workspaceName,
    bindings: Object.entries(bindings).map(([name, relative]) => ({
      name,
      label: path.basename(relative),
    })),
    planes: [],
    folders: [],
    layout: { placements: [] },
    arrangements: {},
  });
}

/** The wide picture the preview checklists name: 2400 × 900 pixels. */
export const widePicture = path.join('Pictures', 'Wide picture 2400x900.png');

/** A picture whose name has a 200-character stem, for the output form checklist. */
export const longStemPicture = path.join(
  'Pictures',
  (
    'Wedding party at the lake photographed from the north shore at sunset with the whole family ' +
    'and friends gathered by the boathouse before the evening meal and the fireworks over water'
  )
    .padEnd(200, ' x')
    .slice(0, 200) + '.jpg',
);

/** A system font, copied as the font preview's sample: the playground makes none. */
const systemFont = '/System/Library/Fonts/Supplemental/Arial.ttf';

/** The sample file of each preview kind, by name inside the Kinds folder. */
export type KindSamples = Partial<Record<BuiltInPreviewKind, string>>;

/** Which preview kind the app picks for a file name, as formats.ts decides it. */
function previewKind(name: string): BuiltInPreviewKind {
  const extension = name.includes('.') ? name.split('.').at(-1)! : '';
  const entry: FileEntry = {
    name,
    path: '/' + name,
    parent: '/',
    extension,
    mime: '',
    kind: 'file',
    directory: false,
    size: 1,
    identity: '',
    modified: 0,
    created: 0,
    hidden: false,
  };
  return chooseFilePreview(entry, filePreviewModules).id;
}

/** A picture of the given size: a soft diagonal gradient, so scaling shows. */
function gradient(width: number, height: number): Buffer {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      pixels[index] = 60 + Math.round((150 * x) / width);
      pixels[index + 1] = 90 + Math.round((120 * y) / height);
      pixels[index + 2] = 160;
      pixels[index + 3] = 255;
    }
  return encodePNG({ width, height, pixels });
}

/** Four labels on a white sheet, two to a row, each a QR code with room around it. */
function codeLabels(): Buffer {
  const width = 1200;
  const height = 800;
  const pixels = new Uint8Array(width * height * 4).fill(255);
  codeSample.labels.forEach((text, index) => {
    const code = encodeQR(text);
    const scale = 7;
    const left = 150 + (index % 2) * 600;
    const top = 90 + Math.floor(index / 2) * 370;
    for (let y = 0; y < code.size * scale; y++)
      for (let x = 0; x < code.size * scale; x++) {
        if (!code.modules[Math.floor(y / scale) * code.size + Math.floor(x / scale)]) continue;
        pixels.fill(0, ((top + y) * width + left + x) * 4, ((top + y) * width + left + x) * 4 + 3);
      }
  });
  return encodePNG({ width, height, pixels });
}

/** File names inside the sample folders. */
export const sampleFiles = {
  picture: 'Forest.jpg',
  pdf: 'Field notes.pdf',
  text: 'Notes.txt',
  model: 'Reference block.stl',
  movie: 'Motion.mp4',
  spaced: 'Plan for the spring exhibition.md',
} as const;

export type SampleKind = keyof typeof sampleFiles;

function sampleCommand(
  kind: string,
  name: string,
  executor: CustomAction['executor'],
  inputs?: ActionInput[],
): CustomAction {
  return {
    id: 'review-' + kind,
    name,
    aliases: [],
    icon: 'command',
    shortcut: '',
    order: 0,
    pinned: false,
    when: { target: 'any', extensions: [], min: 0, max: 10000 },
    executor,
    ...(inputs ? { inputs } : {}),
  };
}

/** Harmless commands for Settings. The scenes open editors and parameter forms. */
export const reviewActions = [
  sampleCommand('refresh', 'Refresh Files', { kind: 'builtin', command: 'refresh' }),
  sampleCommand('sequence', 'Refresh and Select', {
    kind: 'sequence',
    commands: ['refresh', 'select-all'],
    command: 'RefreshFiles',
  }),
  sampleCommand('workflow', 'Review Workflow', {
    kind: 'workflow',
    steps: [
      { kind: 'command', line: 'refresh' },
      { kind: 'action', actionID: 'review-program' },
    ],
  }),
  sampleCommand('recipe', 'Rename Field Notes', { kind: 'recipe', recipeID: 'batch-rename' }),
  sampleCommand('terminal', 'Open Login Shell', { kind: 'terminal', profileID: 'login' }),
  sampleCommand('program', 'Print a Caption', {
    kind: 'executable',
    executable: '/usr/bin/printf',
    args: ['%s\\n', 'Field work'],
    perItem: false,
  }),
  sampleCommand(
    'shell',
    'Print a Folder Label',
    {
      kind: 'shell',
      executable: '/bin/zsh',
      script: 'printf "%s\\n" "$VIEWER_INPUT_LABEL"',
      perItem: false,
    },
    [{ name: 'label', label: 'Folder label', kind: 'text', required: true, initial: 'Field work' }],
  ),
];

/** Names in scripts that are not Latin, each with its own file. */
export const scriptNames = [
  '日本語のメモ.txt',
  'Ελληνικές σημειώσεις.txt',
  'Отчёт о проверке.txt',
  'تقرير المراجعة.txt',
] as const;

const longNameLength = 180;

/** A file name of exactly 180 characters with this extension, readable at both ends. */
export function longName(extension: string): string {
  const start = 'Quarterly engineering review of the assembly clearance and manufacturing drawings';
  const end = ' final approved version';
  const filler = ' for the second production batch of the north workshop extension';
  let stem = start;
  while (stem.length + end.length + extension.length + 1 < longNameLength) stem += filler;
  stem = stem.slice(0, longNameLength - end.length - extension.length - 1) + end;
  return stem + '.' + extension;
}

/** Twenty folder levels with long names, ending in the folder a job keeps its models in. */
export const deepLevels: readonly string[] = [
  'Clients and partners',
  'Northwind Engineering Group',
  'Manufacturing contracts 2026',
  'Offer for automated screw feeders',
  'Revision 4 after site visit',
  'Mechanical design package',
  'Assemblies and subassemblies',
  'Feeder frame and supports',
  'Welded structure drawings',
  'Approved by the client',
  'Production release candidates',
  'Workshop north building',
  'Line 3 conveyor section',
  'Tooling and fixtures',
  'Laser cut parts for batch 2',
  'Sheet metal 3 mm aluminium',
  'Checked by quality control',
  'Delivered to the customer',
  'Job 1042',
  '3D',
];

/** The deepest folder, relative to the sample home. */
export const deepFolder = path.join(sampleFolders.samples, ...deepLevels);

/** The everyday files of one folder: one per preview kind the scenes open, plus names that are
 * long, spaced or in other scripts. */
async function fill(folder: string, sources: SampleSources): Promise<void> {
  await mkdir(folder, { recursive: true });
  const write = (name: string, bytes: Uint8Array | string) =>
    writeFile(path.join(folder, name), bytes, { flag: 'wx' });
  await write(sampleFiles.picture, sources.picture);
  await write(sampleFiles.pdf, sources.pdf);
  await write(sampleFiles.text, sources.text);
  await write(sampleFiles.model, sources.model);
  await write(sampleFiles.movie, sources.movie);
  await write(sampleFiles.spaced, '# Spring exhibition\n\n- Print the field notes.\n');
  await write(longName('jpg'), sources.picture);
  await write(longName('pdf'), sources.pdf);
  await write(longName('txt'), sources.text);
  await write(longName('mp4'), sources.movie);
  for (const name of scriptNames) await write(name, sources.text);
}

interface SampleSources {
  picture: Uint8Array;
  pdf: Uint8Array;
  text: string;
  model: Uint8Array | string;
  movie: Uint8Array;
}

/** Creates the sample home. Every file is new; nothing outside `home` is written. */
export async function createSamples(home: string, appRoot: string): Promise<void> {
  const repositoryRoot = path.resolve(appRoot, '../../..');
  // the documentation's public sample photograph, so captures show a real picture
  const picture = await readFile(path.join(repositoryRoot, 'docs/media/source.jpg'));
  const model = (await modelSamples()).find((sample) => sample.path.endsWith('.stl'));
  if (!model) throw new Error('The playground no longer makes an STL sample.');
  const sources: SampleSources = {
    picture,
    pdf: fieldNotesPDF(picture),
    text:
      'Field notes\n\nA short walk, a few photographs and time to look around.\n' +
      'Follow the woodland trail. Photograph the morning light.\n',
    model: model.bytes,
    movie: await readFile(path.join(appRoot, 'tools/playground/assets/motion.mp4')),
  };
  const drawings = path.join(home, sampleFolders.drawings);
  await mkdir(drawings, { recursive: true });
  await writeFile(
    path.join(drawings, 'Bracket with holes.dxf'),
    nestingParts['Bracket with holes'](),
    { flag: 'wx' },
  );
  const research = path.join(home, sampleFolders.research);
  await mkdir(research, { recursive: true });
  for (const [name, source] of Object.entries({
    'Field report.md': [
      '# Reading the floodplain',
      '',
      'Bank deposits reveal how far the flood reached [@river2025, p. 18].',
      'We compared three willow surveys [@willow2024].',
      'Earlier water levels appear in the regional atlas [@atlas2021].',
      'A second visit confirmed the deposits described by @river2025.',
    ].join('\n'),
    'Sources.bib': [
      '@article{river2025,title={Reading a river from its floodplain},author={Mira Patel and Eli Rhodes},year=2025,journal={Field Studies},doi={10.5555/floodplain.2025},eprint={2503.01234},archivePrefix={arXiv},related={atlas2021}}',
      '@book{atlas2021,title={A field atlas of urban waterways},author={Samira Chen},year=2021}',
    ].join('\n'),
    'Archive.bib': [
      '@book{atlas2021,title={An atlas of river basins},author={Ana Pop},year=2021}',
      '@article{delta2019,title={Life in a tidal delta},author={Imani Baker},year=2019}',
    ].join('\n'),
  }))
    await writeFile(path.join(research, name), source, { flag: 'wx' });
  const studies = path.join(research, 'Studies');
  await mkdir(studies);
  await writeFile(path.join(studies, 'river2025.pdf'), sources.pdf, { flag: 'wx' });
  await writeFile(
    path.join(studies, 'Sources.bib'),
    [
      '@article{bank2022,title={Mapping changes in river banks},author={Mira Patel},year=2022,related={river2025}}',
      '@book{willow2024,title={A survey of riparian willows},author={Eli Rhodes},year=2024}',
    ].join('\n'),
    { flag: 'wx' },
  );
  await writeFile(path.join(studies, 'Survey.tex'), 'River survey\n\\cite{bank2022,willow2024}', {
    flag: 'wx',
  });
  await fill(path.join(home, sampleFolders.samples), sources);
  await fill(path.join(home, deepFolder), sources);
  const projects = path.join(home, sampleFolders.projects);
  await mkdir(projects);
  const data = path.join(home, dataSample.folder);
  await mkdir(data);
  await writeFile(
    path.join(data, dataSample.name),
    JSON.stringify(
      {
        survey: 'River levels',
        updated: '2026-03-14',
        stations: [
          { name: 'Upper weir', level: 1.42, flow: 18.6, online: true },
          { name: 'Mill bridge', level: 0.97, flow: 21.3, online: true },
          { name: 'Lower ford', level: 0.61, flow: null, online: false },
        ],
        units: { level: 'm', flow: 'm³/s' },
      },
      null,
      2,
    ) + '\n',
    { flag: 'wx' },
  );
  await copyFile(
    path.join(home, sampleFolders.samples, sampleFiles.text),
    path.join(projects, 'Brief.txt'),
  );
  await writeFile(
    path.join(projects, workspaceName + '.viewer-project'),
    JSON.stringify(sampleProject({})),
    { flag: 'wx' },
  );
  const lensDirectory = path.join(home, lensSample.folder, lensFolder, lensSubfolder);
  await mkdir(lensDirectory, { recursive: true });
  await writeFile(
    path.join(lensDirectory, 'field-notes' + lensSuffix),
    JSON.stringify(
      lensSchema.parse({
        version: 1,
        kind: 'viewer-lens',
        id: '3c0afc67-cc91-499d-8736-c176cf8bce58',
        name: lensSample.name,
        order: 0,
        groups: [
          {
            id: lensSample.groupID,
            name: 'Notes',
            order: 0,
            rules: [{ kind: 'extension', values: ['txt'] }],
          },
        ],
        members: [],
      }),
    ),
    { flag: 'wx' },
  );
  await writeFile(path.join(home, lensSample.folder, sampleFiles.text), sources.text, {
    flag: 'wx',
  });
  const git = path.join(home, gitSample, '.git');
  // A repository with an unborn branch is enough to list its worktree and open the commit form.
  await mkdir(path.join(git, 'objects'), { recursive: true });
  await mkdir(path.join(git, 'refs', 'heads'), { recursive: true });
  await writeFile(path.join(git, 'HEAD'), 'ref: refs/heads/main\n', { flag: 'wx' });
  await writeFile(path.join(home, gitSample, sampleFiles.text), sources.text, { flag: 'wx' });
  // An empty committed tree gives the branch form a base without relying on a user's Git setup.
  const branchGit = path.join(home, branchSample, '.git');
  const object = async (kind: string, body: string) => {
    const bytes = Buffer.from(kind + ' ' + Buffer.byteLength(body) + '\0' + body);
    const hash = createHash('sha1').update(bytes).digest('hex');
    const folder = path.join(branchGit, 'objects', hash.slice(0, 2));
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, hash.slice(2)), deflateSync(bytes), { flag: 'wx' });
    return hash;
  };
  const tree = await object('tree', '');
  const author = 'Viewer Review <review@example.invalid> 1700000000 +0000';
  const commit = await object(
    'commit',
    ['tree ' + tree, 'author ' + author, 'committer ' + author, '', 'Sample', ''].join('\n'),
  );
  await mkdir(path.join(branchGit, 'refs', 'heads'), { recursive: true });
  await writeFile(path.join(branchGit, 'HEAD'), 'ref: refs/heads/main\n', { flag: 'wx' });
  await writeFile(path.join(branchGit, 'refs', 'heads', 'main'), commit + '\n', { flag: 'wx' });
  for (const color of ['red', 'blue']) {
    await writeFile(
      path.join(home, branchSample, color + '.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4" fill="' + color + '"/></svg>\n',
      { flag: 'wx' },
    );
  }
  const survey = path.join(home, diskImageSample.folder, diskImageSample.name);
  await mkdir(path.join(home, diskImageSample.folder));
  await mkdir(survey);
  await writeFile(path.join(survey, 'Levels.csv'), 'station,level\nNorth bank,2.4\n', {
    flag: 'wx',
  });
  await writeFile(path.join(survey, sampleFiles.text), sources.text, { flag: 'wx' });
  const tagged = path.join(home, tagSample.folder);
  await mkdir(tagged);
  for (const [name, tags] of Object.entries(tagSample.items)) {
    const item = path.join(tagged, name);
    if (name.includes('.')) await writeFile(item, sources.text, { flag: 'wx' });
    else await mkdir(item);
    // the attribute Finder writes: only a Mac keeps it, and only there are the scenes run
    if (tags.length && process.platform === 'darwin')
      execFileSync('/usr/bin/xattr', [
        '-w',
        'com.apple.metadata:_kMDItemUserTags',
        tagList(tags),
        item,
      ]);
  }
  await writeFile(path.join(tagged, tagSample.changed), sources.text, { flag: 'wx' });
  await mkdir(path.join(home, archiveSample.folder));
  await writeFile(
    path.join(home, archiveSample.folder, archiveSample.closed),
    closedArchive(sources.text),
    { flag: 'wx' },
  );
  await writeFile(
    path.join(home, archiveSample.folder, archiveSample.part),
    // packed data, as the middle of an archive is: no text and no signature
    Buffer.from(Array.from({ length: 4096 }, (_, index) => (index * 73 + 41) & 0xff)),
    { flag: 'wx' },
  );
  await mkdir(path.join(home, codeSample.folder));
  await writeFile(path.join(home, codeSample.folder, codeSample.picture), codeLabels(), {
    flag: 'wx',
  });
  await mkdir(path.join(home, serviceSample));
  await writeFile(
    path.join(home, serviceSample, 'package.json'),
    JSON.stringify(
      {
        name: 'service-sample',
        private: true,
        packageManager: 'pnpm@10.0.0',
        scripts: { dev: 'vite', test: 'vitest run', build: 'vite build' },
      },
      null,
      2,
    ) + '\n',
    { flag: 'wx' },
  );
  await writeFile(
    path.join(home, serviceSample, 'Makefile'),
    '.PHONY: deploy\n# Upload the built site\ndeploy:\n\trsync -a dist/ sample.invalid:/srv/site/\n',
    { flag: 'wx' },
  );
  await mkdir(path.join(home, journalSample));
  await writeFile(path.join(home, journalSample, sampleFiles.text), sources.text, { flag: 'wx' });
  const copies = path.join(home, sampleFolders.copies);
  await mkdir(copies);
  for (const name of [
    sampleFiles.pdf,
    'Field notes copy.pdf',
    longName('pdf').replace(/\.pdf$/, ' copy.pdf'),
    longName('jpg').replace(/\.jpg$/, ' copy.jpg'),
  ])
    await writeFile(
      path.join(copies, name),
      name.endsWith('.jpg') ? sources.picture : sources.pdf,
      {
        flag: 'wx',
      },
    );
  // the folders macOS gives every home, so the sidebar's Locations lead somewhere
  for (const folder of ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Movies', 'Music'])
    await mkdir(path.join(home, folder));
  await writeFile(path.join(home, widePicture), gradient(2400, 900), { flag: 'wx' });
  await writeFile(path.join(home, longStemPicture), picture, { flag: 'wx' });
  const models = path.join(home, sampleFolders.models);
  await mkdir(models);
  for (const sample of await modelSamples())
    if (/Reference block\.(stl|gltf|obj|mtl)$|reference-block\.bin$/.test(sample.path))
      await writeFile(path.join(models, path.basename(sample.path)), sample.bytes, { flag: 'wx' });
  await writeFile(path.join(models, 'Broken model.stl'), 'solid broken\nfacet normal x\n', {
    flag: 'wx',
  });
  // the review run's own Trash: a QA build lists only this one (src/desktop/operations/trash.ts)
  const trash = path.join(home, '.Trash');
  await mkdir(trash, { mode: 0o700 });
  await mkdir(path.join(trash, 'Project archive'));
  await writeFile(path.join(trash, 'Project archive', 'Brief.txt'), sources.text, { flag: 'wx' });
  await writeFile(path.join(trash, sampleFiles.text), sources.text, { flag: 'wx' });
  await writeFile(path.join(trash, longName('txt')), sources.text, { flag: 'wx' });
}

/** The run's file of each preview kind, filled in by createKindSamples before any scene runs. */
export const kindSamples: KindSamples = {};

/** One sample file for each preview kind, from the playground, in `Kinds`. */
export async function createKindSamples(home: string): Promise<KindSamples> {
  const folder = path.join(home, sampleFolders.kinds);
  await mkdir(folder, { recursive: true });
  const chosen = kindSamples;
  // the playground's first file of a kind is its plainest; nested and malformed ones are skipped
  for (const sample of await localSamples()) {
    if (!sample.path.startsWith('previews/') || sample.path.split('/').length !== 3) continue;
    const name = path.basename(sample.path);
    const kind = previewKind(name);
    if (
      chosen[kind] &&
      ![
        'Courtyard.ifczip',
        'CAD cube.step',
        'Indicators.kicad_sch',
        'Indicators.gbr',
        'Indicators.drl',
        'Daylight.psd',
        'Image study.apng',
        'Image study.heic',
        'Motion study.mov',
        'Motion study.en.srt',
        'Soft tone.wav',
        'Soft tone.lrc',
        'Harbor survey.msg',
        'Coastal study.mhtml',
        'Field team.mbox',
        'Field notes.xps',
        'Field notes.key',
      ].includes(name)
    )
      continue;
    await writeFile(path.join(folder, name), sample.bytes, { flag: 'wx' });
    chosen[kind] ??= name;
    if (name === 'Motion study.mov')
      await writeFile(path.join(folder, 'Image study.mov'), sample.bytes, { flag: 'wx' });
  }
  const font = await readFile(systemFont).catch(() => undefined);
  if (font && !chosen.font) {
    await writeFile(path.join(folder, 'Arial.ttf'), font, { flag: 'wx' });
    chosen.font = 'Arial.ttf';
  }
  return chosen;
}
