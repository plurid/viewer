import { afterEach, describe, expect, it } from 'vitest';
import { interfaceLanguage, loadCatalog } from '@/domain/language/languages';
import { catalogProblems, setCatalog } from '@/domain/language/text';
import { errorText } from '@/renderer/ui/error-text';

afterEach(() => setCatalog());

describe('the interface language', () => {
  it('is the chosen one, or the first of the system’s that Viewer has', () => {
    expect(interfaceLanguage('ro', ['en-GB'])).toBe('ro');
    expect(interfaceLanguage('en', ['ro-RO'])).toBe('en');
    expect(interfaceLanguage('system', ['ro-RO', 'en-GB'])).toBe('ro');
    expect(interfaceLanguage('system', ['de-DE', 'ro', 'en'])).toBe('ro');
    expect(interfaceLanguage('system', ['de-DE', 'en-US', 'ro'])).toBe('en');
    expect(interfaceLanguage('system', ['de-DE'])).toBe('en');
    expect(interfaceLanguage('system', [])).toBe('en');
  });

  it('loads Romanian, and nothing for English or a language Viewer lacks', async () => {
    const romanian = await loadCatalog('ro');
    expect(romanian?.language).toBe('ro');
    expect(catalogProblems(romanian!)).toEqual([]);
    expect(await loadCatalog('en')).toBeUndefined();
    expect(await loadCatalog('xx')).toBeUndefined();
  });

  it('shows an error in that language and leaves an unknown one as it is', () => {
    setCatalog({
      language: 'ro',
      texts: { 'The file is locked.': 'Fișierul este blocat.' },
      counted: {},
    });
    expect(errorText(new Error('The file is locked.'))).toBe('Fișierul este blocat.');
    expect(errorText(new Error('EPERM: rename'))).toBe('EPERM: rename');
  });
});
