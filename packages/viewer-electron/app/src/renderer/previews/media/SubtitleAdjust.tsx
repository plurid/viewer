import { currentLanguage, tr } from '@/domain/language/text';
import { useState } from 'react';
import { plural } from '@/domain/plural';
import { Button } from '@/renderer/ui/primitives';
import type { SubtitleDraft } from './subtitle-drafts';

/** Seconds as a person types them, with a point or a comma. */
function seconds(text: string): number | undefined {
  const value = Number(text.trim().replace('−', '-').replace(',', '.'));
  return text.trim() && Number.isFinite(value) && Math.abs(value) <= 86_400 ? value : undefined;
}

/** What changes every line at once: their time, a word in them, and whether speakers are named. */
export function SubtitleAdjust({
  draft,
  speakers,
  setSpeakers,
}: {
  draft: SubtitleDraft;
  speakers: boolean;
  setSpeakers(shown: boolean): void;
}) {
  const [by, setBy] = useState('');
  const [find, setFind] = useState('');
  const [replacement, setReplacement] = useState('');
  const [wholeWords, setWholeWords] = useState(true);
  const [told, tell] = useState('');
  const move = seconds(by);
  return (
    <div className="subtitle-adjust" role="group" aria-label={tr('Adjust every line')}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!move) return;
          draft.shift(Math.round(move * 1000));
          tell(
            move > 0
              ? tr('Every line now starts {seconds} s later.', {
                  seconds: move.toLocaleString(currentLanguage()),
                })
              : tr('Every line now starts {seconds} s earlier.', {
                  seconds: (-move).toLocaleString(currentLanguage()),
                }),
          );
        }}
      >
        <label>
          {tr('Move every line by')}
          <input
            className="subtitle-seconds tabular"
            inputMode="decimal"
            value={by}
            placeholder="0.5"
            aria-label={tr('Seconds, below zero for earlier')}
            onChange={(event) => setBy(event.target.value)}
          />
          {tr('seconds')}
        </label>
        <Button variant="secondary" type="submit" disabled={!move}>
          {tr('Move')}
        </Button>
      </form>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!find.trim()) return;
          const places = draft.replace(find, replacement, wholeWords);
          tell(
            places
              ? tr('Replaced in {places}.', { places: plural(places, 'place') })
              : tr('“{words}” is in no line.', { words: find.trim() }),
          );
        }}
      >
        <label>
          {tr('Replace')}
          <input
            value={find}
            aria-label={tr('Words to replace')}
            onChange={(event) => setFind(event.target.value)}
          />
        </label>
        <label>
          {tr('with')}
          <input
            value={replacement}
            aria-label={tr('Words to put there')}
            onChange={(event) => setReplacement(event.target.value)}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={wholeWords}
            onChange={(event) => setWholeWords(event.target.checked)}
          />
          {tr('Whole words')}
        </label>
        <Button variant="secondary" type="submit" disabled={!find.trim()}>
          {tr('Replace All')}
        </Button>
      </form>
      <label>
        <input
          type="checkbox"
          checked={speakers}
          onChange={(event) => setSpeakers(event.target.checked)}
        />
        {tr('Name the speakers')}
      </label>
      <span className="muted" role="status">
        {told}
      </span>
    </div>
  );
}
