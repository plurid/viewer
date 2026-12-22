/**
 * `pnpm language`: the interface texts a language still lacks, and those the code no longer has.
 * With `--sentences`, also every sentence of the code that would show in English: those only an
 * agent, a log or a developer reads belong on that list, any other is a gap.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { interfaceLanguages, loadCatalog } from '@/domain/language/languages';
import { catalogGaps } from './gaps';
import { setCatalog, trMessage } from '@/domain/language/text';
import { interfaceTexts } from './texts';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const english = interfaceTexts(appRoot);
console.log(`${english.texts.size + english.counted.size} texts in English.`);
for (const language of interfaceLanguages) {
  const catalog = await loadCatalog(language);
  if (!catalog) continue;
  const { missing, unused } = catalogGaps(catalog, english);
  console.log(`${language}: ${missing.length} to translate, ${unused.length} no longer used.`);
  for (const text of missing) console.log(`  + ${JSON.stringify(text)}`);
  for (const text of unused) console.log(`  - ${JSON.stringify(text)}`);
  if (!process.argv.includes('--sentences')) continue;
  setCatalog(catalog);
  const shown = [...english.sentences].filter(([text]) => {
    if (english.texts.has(text) || english.counted.has(text)) return false;
    const said = text.replace(/\{(\w+)\}/g, '$1');
    return trMessage(said) === said;
  });
  console.log(`${language}: ${shown.length} sentences would show in English.`);
  for (const [text, file] of shown) console.log(`  ${file}: ${JSON.stringify(text)}`);
}
