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
const language = new URLSearchParams(location.search).get('language') ?? 'en';
void loadCatalog(language)
  .then((catalog) => {
    setCatalog(catalog);
    if (!catalog) return;
    document.documentElement.lang = catalog.language;
    if (readsRightToLeft()) document.documentElement.dataset.reading = 'rtl';
  })
  .catch(diagnose)
  .then(() => import('./renderer/start'))
  .catch(diagnose);
