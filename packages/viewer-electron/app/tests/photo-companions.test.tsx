// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { context } from './support/readers';
import { photoCompanions } from '../src/domain/previews/images/companions';
import { PhotoCompanions } from '../src/renderer/previews/images/PhotoCompanions';

const file = (name: string) => {
  const item = context(name, '').resource.entry;
  return { ...item, extension: item.extension.toLowerCase(), identity: 'fixture:' + name };
};

it('looks for exact companion stems, excludes hidden, linked or unrelated files and allows different casing', () => {
  const items = [
    file('DSC_0189.JPG'),
    file('DSC_0189.mov'),
    file('dsc_0189.NEF'),
    file('DSC_0189-new.jpg'),
    { ...file('DSC_0189.ARW'), hidden: true },
    { ...file('DSC_0189.dng'), kind: 'symlink' as const },
    { ...file('DSC_0189.cr3'), parent: '/other' },
    file('DSC_0189.txt'),
  ];
  expect(
    photoCompanions(items[0]!, items)
      .map((item) => item.name)
      .sort(),
  ).toEqual(['DSC_0189.mov', 'dsc_0189.NEF']);
  expect(photoCompanions(items[2]!, items).map((item) => item.name)).toEqual(['DSC_0189.JPG']);
});

it('does not read companion bytes and rechecks the file before opening it alongside the photo', async () => {
  const view = context('IMG_32.heic', '');
  const movie = file('IMG_32.MOV');
  const list = vi.fn(async () => ({ path: movie.parent, parent: '/', entries: [movie] }));
  const stat = vi.fn(async () => movie);
  const grant = vi.fn();
  const openRelated = vi.fn();
  const services = { ...view.services, list, stat, resource: grant };
  const ctx = { ...view, services, openRelated };
  render(<PhotoCompanions context={ctx} />);
  const button = await screen.findByRole('button', { name: /IMG_32.MOV/ });
  expect(grant).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(openRelated).toHaveBeenCalledWith(movie.path));
  stat.mockResolvedValueOnce({ ...movie, modified: movie.modified + 1 });
  fireEvent.click(button);
  expect(await screen.findByText(/changed/i)).toBeTruthy();
  expect(openRelated).toHaveBeenCalledTimes(1);
});

it('does not scan for companions in galleries, inactive planes or archive entries', () => {
  const view = context('IMG_33.jpg', '');
  const list = vi.fn();
  const services = { ...view.services, list, stat: vi.fn() };
  const ctx = { ...view, services, openRelated: vi.fn() };
  render(
    <>
      <PhotoCompanions context={{ ...ctx, active: false }} />
      <PhotoCompanions context={{ ...ctx, openRelated: undefined }} />
      <PhotoCompanions
        context={{
          ...ctx,
          resource: {
            ...view.resource,
            entry: { ...view.resource.entry, path: 'container → Image.jpg' },
          },
        }}
      />
    </>,
  );
  expect(list).not.toHaveBeenCalled();
});
