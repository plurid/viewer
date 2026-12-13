// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { show } from './support/readers';
import MathPreview from '../src/renderer/previews/modules/MathPreview';
import NotebookPreview from '../src/renderer/previews/modules/NotebookPreview';

it('typesets a selected equation, optionally plots a function and jumps to its source line', async () => {
  const text = '\\section{Curves}\n$\\frac{1}{3}$\n\\[y=x^2+2x\\]';
  const view = show(MathPreview, 'Lecture.tex', text);
  const list = await screen.findByRole('button', { name: /^Equation 1/ });
  expect(view.container.querySelector('math mfrac')).toBeTruthy();
  fireEvent.click(list);
  fireEvent.click(screen.getByRole('menuitemradio', { name: /^2 ·/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Plot' }));
  expect(screen.getByRole('img', { name: 'Function plot' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Domain −5 to 5' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: '−10 to 10' }));
  expect(screen.getByRole('button', { name: 'Domain −10 to 10' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Line 3' }));
  expect((await screen.findByLabelText('File text')).textContent).toContain('Curves');
  expect(view.container.querySelector('.evidence-line')?.textContent).toContain('y=x');
});
it('keeps a plain TeX document in its existing source view', async () => {
  show(MathPreview, 'Note.tex', '\\section{Introduction}\nA paragraph.');
  expect(await screen.findByLabelText('File text')).toBeTruthy();
});
it('renders a saved notebook equation without running the cell', async () => {
  const source = JSON.stringify({
    nbformat: 4,
    cells: [
      {
        cell_type: 'code',
        source: '1/3',
        outputs: [
          {
            output_type: 'display_data',
            data: { 'text/latex': '$\\frac{1}{3}$', 'text/plain': '0.333' },
          },
        ],
      },
    ],
  });
  const view = show(NotebookPreview, 'Results.ipynb', source);
  await screen.findByLabelText('Saved equation');
  expect(view.container.querySelector('math mfrac')).toBeTruthy();
});
