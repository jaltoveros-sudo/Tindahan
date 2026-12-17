'use client';

import React, { useState } from 'react';
import { ArrowRight, Sprout } from 'lucide-react';
import { usePos } from '@/components/PosProvider';
import type { UserRole } from '@/types/pos';

const DEMO_ROLES: Array<{
  role: UserRole;
  name: string;
  roleTitle: string;
  scope: string;
  dot: string;
}> = [
  {
    role: 'owner',
    name: 'Ate Liza',
    roleTitle: 'Owner / Admin',
    scope: 'All branches, analytics, catalog & staff',
    dot: 'bg-slate-900',
  },
  {
    role: 'panay_cashier',
    name: 'Maricel',
    roleTitle: 'Panay Cashier',
    scope: 'Feeds POS (sack, ½ sack, kilo), repacking & receiving',
    dot: 'bg-amber-500',
  },
  {
    role: 'bodega_keeper',
    name: 'Kuya Jun',
    roleTitle: 'Bodega Keeper',
    scope: 'Warehouse bulk sacks, deliveries & Panay transfers',
    dot: 'bg-blue-600',
  },
  {
    role: 'ponte_cashier',
    name: 'Nene',
    roleTitle: 'Ponte Cashier',
    scope: 'Fresh vegetables POS, daily pricing & spoilage',
    dot: 'bg-emerald-600',
  },
];

export function LoginScreen() {
  const {
    mode,
    signInDemoRole,
    signInWithSupabase,
    signUpWithSupabase,
    pushToast,
  } = usePos();

  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSupabaseSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (authTab === 'signin') {
        await signInWithSupabase(email, password);
      } else {
        await signUpWithSupabase(email, password, fullName);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Authentication error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F8FA] px-4 py-12">
      <div className="w-full max-w-md">
        {/* Clean Brand Header */}
        <div className="mb-8 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white shadow-xs">
            <Sprout className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-slate-950">
            AgriPOS Unified
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Panay Feeds · Bodega Warehouse · Ponte Vegetables
          </p>
        </div>

        {/* Main Card */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-2xs">
          {mode === 'supabase' ? (
            <div>
              <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-1 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setAuthTab('signin')}
                  className={`rounded-md py-1.5 transition ${
                    authTab === 'signin'
                      ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                      : 'text-slate-500'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => setAuthTab('signup')}
                  className={`rounded-md py-1.5 transition ${
                    authTab === 'signup'
                      ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                      : 'text-slate-500'
                  }`}
                >
                  Create Account
                </button>
              </div>

              <form onSubmit={handleSupabaseSubmit} className="mt-5 space-y-4">
                {authTab === 'signup' ? (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Ate Liza"
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-slate-900"
                    />
                  </div>
                ) : null}
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">
                    Email
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="staff@yourstore.ph"
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-slate-900 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
                >
                  {busy
                    ? 'Please wait...'
                    : authTab === 'signin'
                      ? 'Continue'
                      : 'Create Staff Account'}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>
          ) : (
            <div>
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  Select a staff role
                </h2>
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                  Interactive Demo
                </span>
              </div>

              <div className="divide-y divide-slate-100">
                {DEMO_ROLES.map((item) => (
                  <button
                    key={item.role}
                    type="button"
                    onClick={() => signInDemoRole(item.role)}
                    className="group flex w-full items-center justify-between gap-3 py-3.5 text-left transition first:pt-1 last:pb-1"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.dot}`}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 group-hover:text-slate-950">
                          {item.name}{' '}
                          <span className="font-normal text-slate-400">
                            · {item.roleTitle}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {item.scope}
                        </p>
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-900" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <p className="mt-5 text-center text-[11px] text-slate-400">
          {mode === 'supabase'
            ? 'Protected by Supabase Auth & PostgreSQL Row Level Security'
            : 'Add Supabase keys in .env.local anytime to enable live cloud sync'}
        </p>
      </div>
    </div>
  );
}
