import './renderer/native-api';
import { loadCatalog } from './domain/language/languages';
import { diagnosticFailure } from './domain/diagnostics/failure';
import { setCatalog } from './domain/language/text';
import { readsRightToLeft } from './renderer/ui/reading-direction';
import './renderer/styles.css';
// Failures reach the local diagnostic log; each window reports at most 50.
let reports = 0;
const diagnose = (value: unknown) => {
  if (++reports > 50) return;
  void window.viewer?.diagnosticReport?.(diagnosticFailure(value)).catch(() => {});
};
window.addEventListener('error', (event) => diagnose(event.error ?? event.message));
window.addEventListener('unhandledrejection', (event) => diagnose(event.reason));
// The language comes first: modules name their buttons and rows as they load.
const page = new URLSearchParams(location.search);
const language = page.get('language') ?? 'en';
void loadCatalog(language)
  .then((catalog) => {
    setCatalog(catalog);
    if (!catalog) return;
    document.documentElement.lang = catalog.language;
    if (readsRightToLeft()) document.documentElement.dataset.reading = 'rtl';
  })
  .catch(diagnose)
  .then(() => {
    const start = import('./renderer/start');
    // A workspace window needs its interface next: asked for now, it loads beside the start's own
    // code, not after it. `start` imports the same module and reports a failure to load it.
    if (page.get('window') !== 'settings') import('./renderer/App').catch(() => {});
    return start;
  })
  .catch(diagnose);
