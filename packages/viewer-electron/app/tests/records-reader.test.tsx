// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { show } from './support/readers';
import TextPreview from '../src/renderer/previews/modules/TextPreview';
import RecordPreview from '../src/renderer/previews/modules/RecordPreview';

it('filters an event stream and switches to the original source without evaluating formulas', async () => {
  show(RecordPreview, 'data.jsonl', '{"action":"keep","code":"=A1"}\n{"action":"omit","code":12}');
  const filter = await screen.findByLabelText('Filter table rows');
  expect(screen.getByText('=A1')).toBeTruthy();
  expect(screen.getByText('omit')).toBeTruthy();
  fireEvent.change(filter, { target: { value: 'keep' } });
  expect(screen.queryByText('omit')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Source' }));
  expect(await screen.findByLabelText('File text')).toBeTruthy();
});
it('shows full-statement totals independently of a row filter', async () => {
  show(RecordPreview, 'receipts.qif', '!Type:Bank\nPNorth\nT10\n^\nPSouth\nT-5\n^\n');
  fireEvent.change(await screen.findByLabelText('Filter table rows'), {
    target: { value: 'North' },
  });
  expect(screen.getByText(/All transactions/).textContent).toContain('No currency 5');
  expect(screen.queryByText('South')).toBeNull();
});
it('recognizes UBL in XML without taking away Tree and Source', async () => {
  show(
    TextPreview,
    'Vendor.xml',
    '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><InvoiceLine><ID>1</ID><Item><Name>Mounting plate</Name></Item></InvoiceLine></Invoice>',
  );
  expect(await screen.findByText('Mounting plate')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Tree' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Source' })).toBeTruthy();
});
