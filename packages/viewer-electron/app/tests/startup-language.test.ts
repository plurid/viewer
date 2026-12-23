/** The main process's language: an unreadable language file leaves Viewer in English. */
import { afterEach, expect, it, vi } from 'vitest';
import type * as Languages from '@/domain/language/languages';
import { loadCatalog } from '@/domain/language/languages';
import { currentLanguage, setCatalog } from '@/domain/language/text';
import { chooseInterfaceLanguage } from '@/desktop/windows/interface-language';

vi.mock('@/domain/language/languages', async (original) => {
  const actual = await original<typeof Languages>();
  return { ...actual, loadCatalog: vi.fn(actual.loadCatalog) };
});
afterEach(() => setCatalog(undefined));

it('takes the chosen language, or the first of macOS’s that Viewer has', async () => {
  const failed = vi.fn();
  await chooseInterfaceLanguage('de', ['fr-FR'], failed);
  expect(currentLanguage()).toBe('de');
  await chooseInterfaceLanguage('system', ['xx', 'fr-FR'], failed);
  expect(currentLanguage()).toBe('fr');
  expect(failed).not.toHaveBeenCalled();
});

it('starts in English and says why when the language file cannot be read', async () => {
  const failure = new Error('Unexpected end of file');
  vi.mocked(loadCatalog).mockRejectedValueOnce(failure);
  const failed = vi.fn();
  await chooseInterfaceLanguage('ro', [], failed);
  expect(currentLanguage()).toBe('en-US');
  expect(failed).toHaveBeenCalledExactlyOnceWith(failure, 'ro');
});
