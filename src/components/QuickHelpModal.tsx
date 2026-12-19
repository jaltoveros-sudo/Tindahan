'use client';

import React from 'react';
import {
  CheckCircle2,
  HelpCircle,
  Leaf,
  Printer,
  Truck,
  Wheat,
  WifiOff,
  X,
} from 'lucide-react';
import type { UserRole } from '@/types/pos';

interface QuickHelpModalProps {
  open: boolean;
  role: UserRole;
  onClose: () => void;
}

const GUIDES: Record<
  UserRole,
  {
    title: string;
    subtitle: string;
    steps: Array<{ title: string; desc: string }>;
  }
> = {
  owner: {
    title: 'Quick Guide for Store Owner',
    subtitle: 'Everything you need to run Panay, Bodega, and Ponte in one place.',
    steps: [
      {
        title: 'Check Home every morning',
        desc: 'See today’s combined sales, profit, unpaid Utang, and which items are running low in any branch.',
      },
      {
        title: 'Move feeds from Bodega to Panay',
        desc: 'Open Bodega Stock → tap "Send to Panay" on any feed. Panay confirms when sacks arrive.',
      },
      {
        title: 'Edit prices or void mistakes anytime',
        desc: 'Update feed/veggie prices in Products & Prices, or void a wrong receipt in Sales & Utang (stock returns automatically).',
      },
      {
        title: 'Review Daily Cash Count at closing',
        desc: 'Check each branch’s saved cash drawer counts to make sure physical cash matches sales.',
      },
    ],
  },
  panay_cashier: {
    title: 'Quick Guide — Panay Feeds Counter',
    subtitle: 'Sell sacks, half-sacks, or per-kilo feeds in 3 quick taps.',
    steps: [
      {
        title: '1. Tap a feed to add to order',
        desc: 'Choose Sack, ½ Sack, +1kg / +2kg / +5kg, or tap "Weigh kg" for any custom weight. Sealed sacks auto-open if loose kg runs low.',
      },
      {
        title: '2. Pick Cash, GCash, or Utang',
        desc: 'For Cash, tap Exact or a bill preset (₱500, ₱1,000, etc.) to see the customer’s change automatically. For Utang, enter the customer’s name.',
      },
      {
        title: '3. Tap the green Complete Sale button',
        desc: 'The receipt pops up ready to print. You can also receive incoming sacks from Bodega under "Incoming from Bodega".',
      },
    ],
  },
  bodega_keeper: {
    title: 'Quick Guide — Bodega Stock',
    subtitle: 'Track bulk sacks, supplier deliveries, and Panay restocking.',
    steps: [
      {
        title: '1. Log new supplier deliveries',
        desc: 'Tap "+ Receive" on any feed brand when a supplier truck unloads new sealed sacks.',
      },
      {
        title: '2. Send sacks to Panay store',
        desc: 'Tap "Send to Panay" and enter how many sacks are going out. Panay confirms when received—or tap Cancel if a trip is postponed.',
      },
      {
        title: '3. Count sacks or report torn bags',
        desc: 'Tap "Count / Damage" during weekly inventory counts or when a sack tears so usable kilos move to Panay.',
      },
    ],
  },
  ponte_cashier: {
    title: 'Quick Guide — Ponte Vegetables Counter',
    subtitle: 'Weigh produce, update morning prices, and log spoilage easily.',
    steps: [
      {
        title: '1. Tap any vegetable to add to basket',
        desc: 'Use quick buttons (+¼ kg, +½ kg, +1 kg, or +1 bundle) or tap "Weigh" to enter exact kilos from the scale.',
      },
      {
        title: '2. Choose Cash, GCash, or Utang & Charge',
        desc: 'Tap Exact or the bill the buyer gave to see exact change, then tap the green Complete Sale button.',
      },
      {
        title: '3. Update morning prices & afternoon markdowns',
        desc: 'Open "Prices & Stock" to edit today’s market price, tap "-20% Sale" in the afternoon to clear veggies fast, or log spoilage.',
      },
    ],
  },
};

export function QuickHelpModal({ open, role, onClose }: QuickHelpModalProps) {
  if (!open) return null;
  const guide = GUIDES[role];

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <HelpCircle className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-slate-950">
                {guide.title}
              </h2>
              <p className="text-xs text-slate-500">{guide.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close guide"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {guide.steps.map((step, i) => (
            <div
              key={step.title}
              className="flex items-start gap-3 rounded-xl border border-slate-200/80 bg-[#FAFBFD] p-3.5"
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">
                {i + 1}
              </span>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {step.title}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                  {step.desc}
                </p>
              </div>
            </div>
          ))}

          <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/50 p-3.5 text-xs text-emerald-950">
            <p className="flex items-center gap-1.5 font-semibold text-emerald-800">
              <WifiOff className="h-3.5 w-3.5" />
              No Internet? Keep Selling!
            </p>
            <p className="mt-1 leading-relaxed text-emerald-900/80">
              Even if Wi-Fi or data goes out, your sales save safely on this
              device and upload automatically once signal returns.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-1 text-center text-[11px] text-slate-500">
            <div className="rounded-lg border border-slate-100 p-2">
              <Wheat className="mx-auto h-4 w-4 text-amber-500" />
              <p className="mt-1 font-medium text-slate-700">Panay</p>
              <p>Feeds POS</p>
            </div>
            <div className="rounded-lg border border-slate-100 p-2">
              <Truck className="mx-auto h-4 w-4 text-blue-600" />
              <p className="mt-1 font-medium text-slate-700">Bodega</p>
              <p>Warehouse</p>
            </div>
            <div className="rounded-lg border border-slate-100 p-2">
              <Leaf className="mx-auto h-4 w-4 text-emerald-600" />
              <p className="mt-1 font-medium text-slate-700">Ponte</p>
              <p>Vegetables</p>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-[#FAFBFD] px-5 py-3.5">
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <Printer className="h-3.5 w-3.5" />
            Tip: Use A+ in menu for bigger text
          </span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-600 px-5 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <CheckCircle2 className="h-4 w-4" />
            Got It
          </button>
        </div>
      </div>
    </div>
  );
}
