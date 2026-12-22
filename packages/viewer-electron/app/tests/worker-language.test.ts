import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  process.argv = process.argv.filter((argument) => !argument.startsWith('--viewer-language='));
});

describe('a renderer worker', () => {
  it('answers in the interface’s language from its first message, in order', async () => {
    const worker: { name: string; onmessage?: (event: { data: string }) => void } = { name: 'ro' };
    vi.stubGlobal('self', worker);
    const { receiveMessages } = await import('@/renderer/worker-language');
    const text = await import('@/domain/language/text');
    const answers: string[] = [];
    receiveMessages<string>((event) => answers.push(event.data + ' ' + text.tr('Cancel')));
    worker.onmessage!({ data: '1' });
    worker.onmessage!({ data: '2' });
    await vi.waitFor(() => expect(answers).toEqual(['1 Renunță', '2 Renunță']));
  });
});

describe('a desktop worker', () => {
  it('is told the language only when it is not English', async () => {
    const { languageArguments, loadWorkerLanguage } =
      await import('@/desktop/workers/worker-language');
    const { loadCatalog } = await import('@/domain/language/languages');
    const { setCatalog, tr } = await import('@/domain/language/text');
    expect(languageArguments()).toEqual([]);
    setCatalog(await loadCatalog('ro'));
    const told = languageArguments();
    expect(told).toEqual(['--viewer-language=ro']);
    setCatalog();
    process.argv.push(...told);
    await loadWorkerLanguage();
    expect(tr('Cancel')).toBe('Renunță');
  });
});
