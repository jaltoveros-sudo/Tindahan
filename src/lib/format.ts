import type { SaleUnit } from '@/types/pos';

const phpFormatter = new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const qtyFormatter = new Intl.NumberFormat('en-PH', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const dateTimeFormatter = new Intl.DateTimeFormat('en-PH', {
  timeZone: 'Asia/Manila',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

export function formatPeso(amount: number): string {
  return phpFormatter.format(Number.isFinite(amount) ? amount : 0);
}

export function formatQty(qty: number): string {
  return qtyFormatter.format(Number.isFinite(qty) ? qty : 0);
}

export function formatDateTime(iso: string): string {
  try {
    return dateTimeFormatter.format(new Date(iso));
  } catch {
    return iso;
  }
}

export function formatUnitLabel(unit: SaleUnit, qty = 1): string {
  switch (unit) {
    case 'sack':
      return qty === 1 ? 'sack' : 'sacks';
    case 'half_sack':
      return qty === 1 ? '½ sack' : '½ sacks';
    case 'kg':
      return 'kg';
    case 'bundle':
      return qty === 1 ? 'bundle' : 'bundles';
    case 'piece':
      return qty === 1 ? 'pc' : 'pcs';
  }
}

export function isSameManilaDay(iso: string, reference = new Date()): boolean {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(new Date(iso)) === fmt.format(reference);
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function round3(n: number): number {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

/**
 * Generates realistic Philippine Peso quick-tender bills strictly >= total
 * so cashiers never see useless preset buttons smaller than the amount due.
 */
export function getSmartCashPresets(total: number): Array<{ label: string; value: number }> {
  const cleanTotal = round2(Math.max(0, total));
  if (cleanTotal <= 0) {
    return [
      { label: '₱100', value: 100 },
      { label: '₱500', value: 500 },
      { label: '₱1,000', value: 1000 },
    ];
  }

  const candidates = new Set<number>();
  const steps = [50, 100, 200, 500, 1000];
  for (const step of steps) {
    const next = Math.ceil(cleanTotal / step) * step;
    if (next > cleanTotal) candidates.add(next);
  }
  for (const bill of [100, 200, 500, 1000, 2000, 5000, 10000]) {
    if (bill > cleanTotal) candidates.add(bill);
  }

  const sorted = Array.from(candidates)
    .sort((a, b) => a - b)
    .slice(0, 3);

  return [
    { label: 'Exact', value: cleanTotal },
    ...sorted.map((v) => ({ label: `₱${v.toLocaleString('en-PH')}`, value: v })),
  ];
}

export function exportRowsToCsv(filename: string, rows: Record<string, unknown>[]) {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const escape = (val: unknown) => {
    const str = val == null ? '' : String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => escape(r[h])).join(',')),
  ].join('\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
