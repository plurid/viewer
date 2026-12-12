// @vitest-environment jsdom
/**
 * The shared controls of the layout batch: a file name that loses its middle and keeps its
 * extension, a number field that applies a draft once, and Finder keys for lists.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { twoLineName } from '../src/domain/files/path-label';
import { FileName } from '../src/renderer/ui/FileName';
import { NumberField, numberFromText } from '../src/renderer/ui/NumberField';
import { typeAheadIndex, useListKeys } from '../src/renderer/ui/useListKeys';
import { NameDialog } from '../src/renderer/ui/primitives';
import { buttonOrder } from '../src/renderer/dialogs/DialogHost';
import { MenuButton, SegmentedControl } from '../src/renderer/ui/ChoiceMenu';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('FileName', () => {
  beforeEach(() => {
    // 7 px a character in a 70 px room: ten characters fit
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      font: '',
      measureText: (text: string) => ({ width: text.length * 7 }),
    } as unknown as CanvasRenderingContext2D);
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
      const style = computed(element);
      return element instanceof HTMLElement && element.classList.contains('file-name-label')
        ? ({
            ...style,
            width: '70px',
            fontSize: '12px',
            fontStyle: 'normal',
            fontWeight: '400',
            fontFamily: 'system-ui',
          } as CSSStyleDeclaration)
        : style;
    });
  });

  it('cuts a long name in its middle, keeps the extension, and names it whole', () => {
    const { container } = render(<FileName name="Quarterly report.xlsx" />);
    const label = container.querySelector<HTMLElement>('.file-name-label')!;
    const shown = label.querySelector('[aria-hidden="true"]')!.textContent!;
    expect(shown).toContain('…');
    expect(shown.endsWith('.xlsx')).toBe(true);
    expect(shown.length).toBeLessThanOrEqual(10);
    expect(label.dataset.fileName).toBe('Quarterly report.xlsx');
    expect(label.title).toBe('Quarterly report.xlsx');
    expect(label.querySelector('.visually-hidden')!.textContent).toBe('Quarterly report.xlsx');
  });

  it.each([70, 98, 133])('fits the thumbnail name into two measured lines at %i px', (width) => {
    const name =
      'Quarterly engineering review of the assembly clearance final approved version.jpg';
    vi.mocked(window.getComputedStyle).mockReturnValue({
      width: width + 'px',
      fontSize: '12px',
      fontWeight: '400',
      fontFamily: 'system-ui',
      fontStyle: 'normal',
    } as CSSStyleDeclaration);
    const { container } = render(
      <div className="file-tile">
        <div className="tile-preview">
          <img alt="" />
        </div>
        <span className="file-linked-label">
          <FileName name={name} fit="two-lines" />
        </span>
      </div>,
    );
    const label = container.querySelector('.file-name-label')!;
    const lines = label.querySelector('[aria-hidden="true"]')!.textContent!.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines.every((line) => line.length * 7 <= width)).toBe(true);
    expect(lines.join('')).toContain('…');
    expect(lines[1]).toMatch(/\.jpg$/);
    expect(label.getAttribute('title')).toBe(name);
  });

  it.each([
    [126, '.mobileprovision'],
    [98, '.webarchive'],
    [126, '.provisionprofile'],
  ] as const)(
    'keeps the entire suffix that fits on the second tile line at %i px for %s',
    (width, suffix) => {
      const name = 'Quarterly engineering report for approval' + suffix;
      const lines = twoLineName(name, width, (part) => part.length * 7).split('\n');
      expect(lines).toHaveLength(2);
      expect(lines[1]?.endsWith(suffix)).toBe(true);
      expect(lines.every((line) => line.length * 7 <= width)).toBe(true);
    },
  );

  it('breaks grid filenames at the last fitting word and trims the middle cut on line two', () => {
    const name = 'Quarterly engineering revision for the final approved version.jpg';
    for (let width = 14; width <= 35; width++) {
      const [first, second] = twoLineName(name, width, (text) => text.length).split('\n');
      expect(name.startsWith(first!.trimEnd() + ' '), String(width)).toBe(true);
      expect(first).not.toContain('…');
      expect(second, String(width)).toMatch(/\.jpg$/);
      expect(second).not.toMatch(/\s…|…\s/);
      expect(second!.length).toBeLessThanOrEqual(width);
    }
  });

  it('shows a name that fits as it is, with no tooltip', () => {
    const { container } = render(<FileName name="a.txt" />);
    const label = container.querySelector<HTMLElement>('.file-name-label')!;
    expect(label.textContent).toBe('a.txt');
    expect(label.hasAttribute('title')).toBe(false);
    expect(label.dataset.fileName).toBe('a.txt');
  });

  it('lets a wrapping list show the whole name', () => {
    const { container } = render(<FileName name="Quarterly report.xlsx" fit="wrap" />);
    expect(container.querySelector('.file-name-label')!.textContent).toBe('Quarterly report.xlsx');
  });
});

describe('NumberField', () => {
  const field = (initial: number, limits: { min?: number; max?: number } = {}) => {
    const commits: number[] = [];
    function Host() {
      const [value, setValue] = useState(initial);
      return (
        <NumberField
          aria-label="Scale"
          value={value}
          {...limits}
          onCommit={(next) => {
            commits.push(next);
            setValue(next);
          }}
        />
      );
    }
    render(<Host />);
    return { input: screen.getByRole('textbox', { name: 'Scale' }) as HTMLInputElement, commits };
  };

  it('takes "50" whole when the minimum is 10, and applies it on Return', () => {
    const { input, commits } = field(100, { min: 10, max: 400 });
    fireEvent.change(input, { target: { value: '5' } });
    expect(input.value).toBe('5');
    fireEvent.change(input, { target: { value: '50' } });
    expect(commits).toEqual([]);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(commits).toEqual([50]);
    expect(input.value).toBe('50');
  });

  it('clamps once on blur, goes back on Escape or a non-number, and steps with the arrows', () => {
    const { input, commits } = field(100, { min: 10, max: 400 });
    fireEvent.change(input, { target: { value: '9000' } });
    fireEvent.blur(input);
    expect(commits).toEqual([400]);
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('400');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(input.value).toBe('400');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(commits.at(-1)).toBe(399);
    expect(input.type).toBe('text');
  });

  it('reads decimals and commas only where asked', () => {
    expect(numberFromText('2,5', { kind: 'decimal' })).toBe(2.5);
    expect(numberFromText('2.6', { kind: 'integer' })).toBe(3);
    expect(numberFromText('abc', {})).toBeUndefined();
  });

  it('reads grouped thousands as the number they are, never as decimals', () => {
    expect(numberFromText('1,920', {})).toBe(1920);
    expect(numberFromText('1.920', {})).toBe(1920);
    expect(numberFromText('12,345', {})).toBe(12345);
    expect(numberFromText('1,920,000', {})).toBe(1920000);
    expect(numberFromText('-1,920', {})).toBe(-1920);
    expect(numberFromText('1 920', {})).toBe(1920);
    expect(numberFromText('1 920', {})).toBe(1920);
    expect(numberFromText("1'920", {})).toBe(1920);
    expect(numberFromText('1,920.5', { kind: 'decimal' })).toBe(1920.5);
    expect(numberFromText('1.920,5', { kind: 'decimal' })).toBe(1920.5);
    expect(numberFromText('1 920,5', { kind: 'decimal' })).toBe(1920.5);
    expect(numberFromText('1.920.000', { kind: 'decimal' })).toBe(1920000);
  });

  it('keeps a lone comma or point a decimal where it cannot group thousands', () => {
    expect(numberFromText('2,5', {})).toBe(3);
    expect(numberFromText('0,920', { kind: 'decimal' })).toBe(0.92);
    expect(numberFromText('1234,567', { kind: 'decimal' })).toBe(1234.567);
    expect(numberFromText('1.925', { kind: 'decimal', regionDecimal: ',' })).toBe(1.925);
    expect(numberFromText('.5', { kind: 'decimal' })).toBe(0.5);
    expect(numberFromText('5,', { kind: 'decimal' })).toBe(5);
    expect(numberFromText('1.5e3', { kind: 'decimal' })).toBe(1500);
  });

  it('reads "1,920" in a decimal field as the region writes numbers', () => {
    expect(numberFromText('1,920', { kind: 'decimal', regionDecimal: '.' })).toBe(1920);
    expect(numberFromText('1,920', { kind: 'decimal', regionDecimal: ',' })).toBe(1.92);
  });

  it('refuses marks that fit no number, so the field goes back', () => {
    expect(numberFromText('10 20', {})).toBeUndefined();
    expect(numberFromText('1,92,000', {})).toBeUndefined();
    expect(numberFromText('1,920.5.5', { kind: 'decimal' })).toBeUndefined();
    expect(numberFromText('1.920,5,5', { kind: 'decimal' })).toBeUndefined();
    expect(numberFromText('1,5 0', { kind: 'decimal' })).toBeUndefined();
    expect(numberFromText('12 px', {})).toBeUndefined();
    expect(numberFromText('   ', {})).toBeUndefined();
  });

  it('applies a pasted "1,920" as 1920', () => {
    const { input, commits } = field(100, { min: 1, max: 10000 });
    fireEvent.change(input, { target: { value: '1,920' } });
    fireEvent.blur(input);
    expect(commits).toEqual([1920]);
    expect(input.value).toBe('1920');
  });
});

it('selects a name stem only on opening and keeps the edited caret on return', () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  render(
    <NameDialog
      title="Rename"
      initial="First.png"
      selection="stem"
      action="Rename"
      onSubmit={() => {}}
      onClose={() => {}}
    />,
  );
  const input = screen.getByRole('textbox') as HTMLInputElement;
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5]);
  fireEvent.change(input, { target: { value: 'Longer description.png' } });
  input.setSelectionRange(10, 10);
  input.blur();
  input.focus();
  expect([input.selectionStart, input.selectionEnd]).toEqual([10, 10]);
});

describe('useListKeys', () => {
  it('cycles canonically equivalent names, then refines from the current letter', () => {
    const names = ['Alpha', 'E\u0301clair', 'Éden', 'Éclair'];
    function List() {
      const [active, select] = useState(0);
      const onKeyDown = useListKeys({ labels: names, active, select });
      return (
        <div role="listbox" tabIndex={0} onKeyDown={onKeyDown}>
          {active}
        </div>
      );
    }
    render(<List />);
    const list = screen.getByRole('listbox');
    for (const [key, index] of [
      ['é', '1'],
      ['É', '2'],
      ['c', '3'],
      ['ArrowUp', '2'],
      ['A', '0'],
    ]) {
      fireEvent.keyDown(list, { key });
      expect(list.textContent).toBe(index);
    }
  });
  it('finds the next row by its first letters, wrapping', () => {
    const labels = ['Alpha', 'Beta', 'Bravo', 'Charlie'];
    expect(typeAheadIndex(labels, 'b', 2)).toBe(2);
    expect(typeAheadIndex(labels, 'b', 3)).toBe(1);
    expect(typeAheadIndex(labels, 'br', 1)).toBe(2);
    expect(typeAheadIndex(labels, 'z', 0)).toBe(-1);
  });

  it('moves, jumps and opens as Finder does', () => {
    const opened: number[] = [];
    const parents: string[] = [];
    function List() {
      const [active, setActive] = useState(0);
      const keyDown = useListKeys({
        labels: ['Alpha', 'Beta', 'Charlie'],
        active,
        select: setActive,
        open: (index) => opened.push(index),
        parent: () => parents.push('up'),
      });
      return createElement('div', {
        role: 'listbox',
        tabIndex: 0,
        'aria-activedescendant': `row-${active}`,
        onKeyDown: keyDown,
      });
    }
    render(<List />);
    const list = screen.getByRole('listbox');
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(list.getAttribute('aria-activedescendant')).toBe('row-1');
    act(() => {
      fireEvent.keyDown(list, { key: 'c' });
    });
    expect(list.getAttribute('aria-activedescendant')).toBe('row-2');
    fireEvent.keyDown(list, { key: 'Enter' });
    fireEvent.keyDown(list, { key: 'ArrowDown', metaKey: true });
    fireEvent.keyDown(list, { key: 'ArrowUp', metaKey: true });
    expect(opened).toEqual([2, 2]);
    expect(parents).toEqual(['up']);
  });
});

describe('message dialog buttons', () => {
  it('puts the default at the right, Cancel beside it and a third choice at the left', () => {
    // asked as Save, Don't Save, Cancel
    expect(
      buttonOrder({ buttons: ['Save', 'Don’t Save', 'Cancel'], defaultId: 0, cancelId: 2 }),
    ).toEqual([1, 2, 0]);
    expect(buttonOrder({ buttons: ['OK'], defaultId: 0, cancelId: 0 })).toEqual([0]);
    expect(buttonOrder({ buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1 })).toEqual([
      0, 1,
    ]);
  });
});

describe('menu buttons and segmented controls', () => {
  it('keeps an action menu button named by its label, its rows unchecked', () => {
    const chosen: string[] = [];
    render(
      <MenuButton
        label="More"
        items={[
          { value: 'copy', label: 'Copy Table' },
          { value: 'save', label: 'Save Copy…' },
        ]}
        onChoose={(value) => chosen.push(value)}
      />,
    );
    const button = screen.getByRole('button', { name: 'More' });
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    fireEvent.click(button);
    expect(screen.queryAllByRole('menuitemradio')).toEqual([]);
    fireEvent.click(screen.getByText('Save Copy…'));
    expect(chosen).toEqual(['save']);
    expect(button.textContent).toBe('More');
  });

  it('shows every choice side by side, the current one checked, ← → moving it', () => {
    function Sort() {
      const [value, setValue] = useState('name');
      return (
        <SegmentedControl
          label="Sort"
          value={value}
          choices={[
            { value: 'name', label: 'Name' },
            { value: 'date', label: 'Date' },
          ]}
          onChoose={setValue}
        />
      );
    }
    render(<Sort />);
    const group = screen.getByRole('radiogroup', { name: 'Sort' });
    expect(screen.getByRole('radio', { name: 'Name' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    expect(screen.getByRole('radio', { name: 'Date' }).getAttribute('aria-checked')).toBe('true');
  });
});
