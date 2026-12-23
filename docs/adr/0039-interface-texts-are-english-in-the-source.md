# Interface texts are English in the source and translated where they are shown

Status: accepted. Date: 2026-12-22.

## Context

Every label and message was English, written where it is used. Viewer has about 7,000 such texts.
Many cross a process, are thrown as errors, are saved with a record or are read by an agent, and
code compares some of them. Romanian was the first other language; Arabic, Chinese (Simplified),
French, German, Hindi, Italian, Japanese, Norwegian (Bokmål), Spanish and Ukrainian followed.

## Decision

1. **The English text is the key.** `tr('Open {name}', { name })` looks the sentence up in the
   catalog of the current language and shows the English when it is missing. There are no invented
   ids to keep in step.
2. **A label is translated where it is written.** A message that is thrown, saved, compared or sent
   to another process stays English there, and `trMessage` translates it where a person reads it.
   Logs, records and agents therefore read the same words in every language.
3. **A sentence is whole.** Its parts are not joined from translated words, since another language
   orders and inflects them differently. `countedText` takes a count, with the plural forms of
   `Intl.PluralRules`.
4. **The language is chosen once, as Viewer starts.** Texts made while the modules load can then be
   plain constants, and no window mixes two languages.
5. **A translation is TypeScript** in `src/domain/language`, loaded only when its language is used.
   The packaged app holds each one once, as a file that the windows, their workers and the desktop
   all import (`tools/language-files.ts`); each is built apart and would otherwise bundle its own
   copy. `pnpm language` and a test fail on a text without a translation, a translation nothing
   uses, and one that lost a value.
6. **One English word that needs two words elsewhere** gets a key with an empty value:
   `tr('Done{state}', { state: '' })` is the state, `tr('Done')` the button.
7. **A value put into a sentence is a name, a number or a translated text**, never a bare English
   word. Where a word would change with the language, there is one sentence for each case. A name
   that stands inside a sentence goes through `inSentence`, which lowers its capitals except in
   German.
8. **Arabic reads from the right.** The root carries `data-reading="rtl"` and
   `src/renderer/styles/right-to-left.css` turns planes, the sidebar, menus, dialogs and Settings.
   Styles name `inline-start` and `inline-end` instead of left and right. The 3D space, the title
   bar, code, paths, maps and media keep their direction.

## Consequences

- Changing an English text drops its translation until the catalog follows; the test names it.
- A command keeps its English label in its definition, as a plain text or a function that puts one
  together. The registry translates it for menus, and typed lines and agents still know the command
  by its English name.
- A worker has its own copy of every module, so it is told the language when it starts:
  `receiveMessages` in `src/renderer/worker-language.ts` for the window's workers,
  `loadWorkerLanguage` in `src/desktop/workers/worker-language.ts` for the one that reads previews.
  Other desktop workers answer in English, because what they return is saved or searched.
- A question the desktop asks before it acts is translated whole, its buttons too, where it is
  written: the person decides on that text. `confirmNatively` gets it translated, so a button name
  passed on in a variable cannot escape `pnpm language`.
- Files reached from `forge.config.ts` cannot import the catalog. What they name is translated where
  it is shown.
- The translations were made with a model and checked by reading samples. A native reader has not
  gone through each one, so a language is not advertised until one has.
- The Help pages stay English: they are whole documents, not interface texts.
- PDF reports drawn with the standard PDF fonts stay English, because those fonts have only the
  Western European letters.

## Alternatives considered

- **Translations as JSON that each part fetches or reads.** The windows, the workers and the desktop
  would each need their own way to load it, and the tests and the development server another.
- **Ids such as `files.trash.empty`.** The source would no longer say what the screen says, and a
  missing text would show an id.
- **A library with its own message format.** Values and plurals are all the texts need, and `Intl`
  has the plural rules.
- **Changing language without a restart.** Every text made at load would have to become a function.
