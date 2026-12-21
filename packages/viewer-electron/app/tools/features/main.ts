/** `pnpm features`: writes the feature page to out/features/index.html and says where it is. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { featureMap } from './map';
import { featurePage } from './page';

const folder = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(folder, '../..');
const page = await featureMap(appRoot, path.resolve(appRoot, '../../../docs'));
const target = path.join(appRoot, 'out/features/index.html');
await mkdir(path.dirname(target), { recursive: true });
await writeFile(target, featurePage(page, await readFile(path.join(folder, 'page.css'), 'utf8')));
const rows = page.areas.flatMap((area) => area.rows);
const pictured = rows.filter((row) => row.scenes.some((scene) => scene.picture)).length;
const unchecked = rows.flatMap((row) => row.checks).filter((check) => !check.result).length;
console.log(
  `${rows.length} features and screens, ${pictured} with a picture, ${unchecked} manual checks to make.`,
);
if (page.unnamed.length)
  console.log('Not in the map: ' + page.unnamed.map((command) => command.id).join(', '));
console.log(target);
