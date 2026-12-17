'use client';

import React from 'react';
import { Printer, X, CheckCircle2, Clock } from 'lucide-react';
import { formatDateTime, formatPeso, formatQty, formatUnitLabel } from '@/lib/format';
import type { Sale } from '@/types/pos';

interface ReceiptModalProps {
  sale: Sale | null;
  onClose: () => void;
}

export function ReceiptModal({ sale, onClose }: ReceiptModalProps) {
  if (!sale) return null;

  const branchTitle =
    sale.branch_code === 'panay'
      ? 'PANAY — FEEDS STORE'
      : 'PONTE — VEGETABLES MARKET';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs print:static print:inset-auto print:block print:bg-white print:p-0 print:backdrop-blur-none">
      <div className="relative w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl print:max-w-none print:overflow-visible print:rounded-none print:border-0 print:shadow-none">
        <div className="no-print flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div className="flex items-center gap-2">
            {sale.payment_status === 'paid' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            ) : (
              <Clock className="h-4 w-4 text-amber-600" />
            )}
            <span className="text-sm font-semibold text-slate-900">
              Official Sales Receipt
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close receipt"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="printable-receipt max-h-[70vh] overflow-y-auto px-6 py-5 font-mono text-xs text-slate-800">
          <div className="text-center">
            <p className="text-sm font-bold tracking-wide text-slate-950">
              AGRIPOS UNIFIED TRADING
            </p>
            <p className="mt-0.5 text-slate-600">{branchTitle}</p>
            <p className="mt-1 text-[11px] text-slate-400">
              Receipt #: {sale.receipt_no}
            </p>
            <p className="text-[11px] text-slate-400">
              {formatDateTime(sale.created_at)}
            </p>
          </div>

          <div className="my-3.5 border-t border-dashed border-slate-200" />

          <div className="space-y-1 text-[11px]">
            <div className="flex justify-between">
              <span className="text-slate-400">Cashier</span>
              <span className="text-slate-900">{sale.cashier_name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Customer</span>
              <span className="text-slate-900">
                {sale.customer_name || 'Walk-in'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Payment</span>
              <span className="font-semibold uppercase text-slate-900">
                {sale.payment_method === 'credit'
                  ? 'Credit / Utang'
                  : sale.payment_method}{' '}
                ({sale.payment_status})
              </span>
            </div>
          </div>

          <div className="my-3.5 border-t border-dashed border-slate-200" />

          <div className="space-y-2.5 tabular-nums">
            {sale.items.map((item) => (
              <div key={item.id} className="space-y-0.5">
                <div className="font-semibold text-slate-900">
                  {item.product_name}
                </div>
                <div className="flex justify-between text-[11px] text-slate-500">
                  <span>
                    {formatQty(item.qty)} {formatUnitLabel(item.sale_unit, item.qty)} ×{' '}
                    {formatPeso(item.unit_price)}
                  </span>
                  <span className="font-semibold text-slate-900">
                    {formatPeso(item.line_total)}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="my-3.5 border-t border-dashed border-slate-200" />

          <div className="space-y-1 text-[11px] tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-400">Subtotal</span>
              <span>{formatPeso(sale.subtotal)}</span>
            </div>
            {sale.discount > 0 ? (
              <div className="flex justify-between text-rose-600">
                <span>Discount</span>
                <span>-{formatPeso(sale.discount)}</span>
              </div>
            ) : null}
            <div className="flex justify-between pt-1.5 text-sm font-bold text-slate-950">
              <span>TOTAL</span>
              <span>{formatPeso(sale.total)}</span>
            </div>

            {sale.payment_status === 'paid' ? (
              <>
                <div className="flex justify-between pt-1">
                  <span className="text-slate-400">Tendered</span>
                  <span>{formatPeso(sale.amount_tendered)}</span>
                </div>
                <div className="flex justify-between font-semibold text-emerald-700">
                  <span>Change</span>
                  <span>{formatPeso(sale.change_amount)}</span>
                </div>
              </>
            ) : (
              <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-center font-semibold text-amber-800">
                UNPAID UTANG: {formatPeso(sale.total)}
              </div>
            )}
          </div>

          {sale.notes ? (
            <p className="mt-3 rounded-lg bg-[#F7F8FA] p-2 text-[11px] text-slate-500">
              Note: {sale.notes}
            </p>
          ) : null}

          <div className="my-4 border-t border-dashed border-slate-200" />
          <p className="text-center text-[11px] text-slate-400">
            Salamat sa inyong pagbili!
          </p>
        </div>

        <div className="no-print flex items-center gap-2.5 border-t border-slate-100 bg-[#F7F8FA] px-5 py-3.5">
          <button
            type="button"
            onClick={() => window.print()}
            className="flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Printer className="h-3.5 w-3.5" />
            Print Receipt
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
