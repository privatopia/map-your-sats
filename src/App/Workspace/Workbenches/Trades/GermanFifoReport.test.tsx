// @vitest-environment jsdom
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { FifoYear } from '../../../../Core/Workspace/Trades/germanFifo';
import { GermanFifoReport } from './GermanFifoReport';

afterEach(cleanup);

const year: FifoYear = {
  year: 2025,
  review: [],
  slices: [],
  within: 0,
  over: 0,
  unresolvedSats: 0,
};

it('offers the annual calculation for a complete year and switches the tax year', () => {
  const selectYear = vi.fn();
  render(
    <GermanFifoReport
      reports={[year, { ...year, year: 2024 }]}
      report={year}
      selectYear={selectYear}
      location={(id) => id}
    />,
  );
  expect(screen.queryByText(/Open questions/)).toBeNull();
  expect(screen.getByText('Annual calculation under §23')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Tax year'), { target: { value: '2024' } });
  expect(selectYear).toHaveBeenCalledWith(2024);
});

const downloads = vi.hoisted(() => [] as string[]);
const downloadNames = vi.hoisted(() => [] as string[]);
vi.mock('../../../../Core/Browser/download', () => ({
  download: (name: string, content: string) => {
    downloadNames.push(name);
    downloads.push(content);
  },
}));

it('keeps other §23 gains per tax year when switching away and back before export', () => {
  const y2025: FifoYear = { ...year, within: 900 };
  const y2024: FifoYear = { ...year, year: 2024 };
  const reports = [y2025, y2024];
  const view = (report: FifoYear) => (
    <GermanFifoReport
      reports={reports}
      report={report}
      selectYear={() => {}}
      location={(id) => id}
    />
  );
  const { rerender } = render(view(y2025));
  const other = () => screen.getByLabelText(/Other net §23 gains or losses/) as HTMLInputElement;
  fireEvent.change(other(), { target: { value: '200' } });
  expect(screen.getByText(/1,100\.00|1\.100,00/)).toBeTruthy();
  rerender(view(y2024));
  expect(other().value).toBe('');
  rerender(view(y2025));
  expect(other().value).toBe('200');
  fireEvent.click(screen.getByRole('button', { name: /Export unencrypted FIFO CSV/ }));
  expect(downloads.at(-1)).toContain('Other net §23 gains or losses,,,200');
  expect(downloads.at(-1)).toContain('before loss carryovers",,,1100');
});

it('shows a net §23 loss as a loss, a gain below the Freigrenze as tax-free and one reaching it as taxable', () => {
  const result = (within: number) => {
    cleanup();
    const report = { ...year, within };
    render(
      <GermanFifoReport
        reports={[report]}
        report={report}
        selectYear={() => {}}
        location={(id) => id}
      />,
    );
    const annual = screen.getByText('Annual calculation under §23');
    fireEvent.click(annual);
    return annual.closest('details')!;
  };
  const strong = (details: HTMLElement) => details.querySelector('strong')!.textContent;
  const loss = result(-200);
  // The loss keeps its amount and sign instead of becoming €0 after the Freigrenze.
  expect(strong(loss)).toMatch(/loss.*-€200\.00/i);
  expect(loss.textContent).toMatch(/§10d/);
  const exempt = result(500);
  expect(strong(exempt)).toMatch(/tax-free.*€500\.00/i);
  expect(exempt.textContent).not.toMatch(/§10d/);
  const taxable = result(1500);
  expect(strong(taxable)).toMatch(/taxable.*€1,500\.00/i);
  // Other private sales offset the BTC loss before the Freigrenze applies.
  const offset = result(-200);
  fireEvent.change(screen.getByLabelText(/Other net §23/), { target: { value: '1500' } });
  expect(strong(offset)).toMatch(/taxable.*€1,300\.00/i);
});

it('downloads every tax year in one CSV, each with the other §23 gains entered for it', () => {
  const reports = [2025, 2024, 2023].map((y) => ({ ...year, year: y, within: y - 2000 }));
  const view = (report: FifoYear) => (
    <GermanFifoReport
      reports={reports}
      report={report}
      selectYear={() => {}}
      location={(id) => id}
    />
  );
  const { rerender } = render(view(reports[1]));
  fireEvent.change(screen.getByLabelText(/Other net §23 gains or losses/), {
    target: { value: '1000' },
  });
  rerender(view(reports[0]));
  fireEvent.click(screen.getByRole('button', { name: /all years/i }));
  expect(downloadNames.at(-1)).toBe('german-fifo-2023-2025.csv');
  const lines = downloads.at(-1)!.split('\r\n');
  for (const y of [2023, 2024, 2025])
    expect(lines.some((line) => line.startsWith(y + ',,,,,,,Status,'))).toBe(true);
  expect(lines).toContain('2024,,,,,,,Other net §23 gains or losses,,,1000,,,');
  expect(lines).toContain('2024,,,,,,,"Gain after Freigrenze, before loss carryovers",,,1024,,,');
});

it('disables the download of all years while there is no tax year', () => {
  render(<GermanFifoReport reports={[]} selectYear={() => {}} location={(id) => id} />);
  const button = screen.getByRole('button', { name: /all years/i }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(button.getAttribute('aria-describedby')).toBeTruthy();
});
