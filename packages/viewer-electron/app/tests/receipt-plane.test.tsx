// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, fireEvent, screen } from '@testing-library/react';
import type { ViewerAPI } from '../src/domain/contracts';
import ReceiptPlane from '../src/renderer/tasks/ReceiptPlane';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('keeps a completed command visible when its separate Trash review is declined', async () => {
  const id = crypto.randomUUID();
  const receipts = vi
    .fn<ViewerAPI['receipts']>()
    .mockResolvedValueOnce({
      kind: 'receipt',
      receipt: {
        id,
        status: 'completed',
        workspaceID: 'w',
        paneID: 'p',
        directory: '/sample',
        command: 'sample',
        output: 'The result',
        title: 'Preview',
        started: 10,
        ended: 25,
      },
    })
    .mockResolvedValueOnce({ kind: 'trash', moved: false })
    .mockRejectedValueOnce(new Error('No Trash available.'));
  vi.stubGlobal('viewer', { receipts, onEvent: () => () => {} });
  render(
    <ReceiptPlane pane={{ id: 'p', type: 'receipt', path: '/sample', receiptID: id }} active />,
  );
  const remove = await screen.findByRole('button', { name: 'Move to Trash…' });
  fireEvent.click(remove);
  expect(receipts).toHaveBeenLastCalledWith({ kind: 'trash', id });
  expect(await screen.findByText('The result')).toBeTruthy();
  fireEvent.click(remove);
  expect((await screen.findByRole('alert')).textContent).toContain('No Trash');
  expect(screen.getByText('The result')).toBeTruthy();
});
