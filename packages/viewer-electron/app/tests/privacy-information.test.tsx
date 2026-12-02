// @vitest-environment jsdom
/**
 * Settings → Privacy states where a person's data can go. Each service that can receive it has its
 * own sentence: a model, a hosted speech provider and fal.ai for a 3D model from a photo.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PrivacyInformation } from '../src/renderer/ui/settings/PrivacyInformation';

afterEach(cleanup);

const sentences = (showLicense = false): string[] =>
  [...render(<PrivacyInformation showLicense={showLicense} />).container.querySelectorAll('p')].map(
    (paragraph) => paragraph.textContent ?? '',
  );

describe('Settings → Privacy', () => {
  it('names each service that can receive what a person sends', () => {
    const text = sentences();
    expect(
      text.some((sentence) => /^A model receives only the file data you approve/.test(sentence)),
    ).toBe(true);
    expect(
      text.some((sentence) =>
        /hosted provider sends each recording to the provider you allow in Speech/.test(sentence),
      ),
    ).toBe(true);
    expect(
      text.some((sentence) =>
        /sends the reviewed photo and its object mask to fal\.ai/.test(sentence),
      ),
    ).toBe(true);
  });

  it('does not say that everything stays on this Mac', () => {
    const [first] = sentences();
    expect(first).toContain('apart from what you send to the services below');
  });

  it('mentions the license key only in a build that has one', () => {
    expect(sentences().some((sentence) => sentence.includes('license key'))).toBe(false);
    expect(sentences(true).some((sentence) => sentence.includes('license key'))).toBe(true);
  });
});
