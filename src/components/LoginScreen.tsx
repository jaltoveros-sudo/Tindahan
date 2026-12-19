'use client';

import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Sprout } from 'lucide-react';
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
  const { mode, signInDemoRole, signInWithSupabase, pushToast } = usePos();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSupabaseSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      await signInWithSupabase(email, password);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Invalid email or password';
      setErrorMsg(message);
      pushToast('error', message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[#F7F8FA] px-4 py-10">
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
              <div className="mb-5">
                <h2 className="text-sm font-semibold text-slate-900">
                  Staff Sign In
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Enter your assigned store credentials to open your branch workspace.
                </p>
              </div>

              <form onSubmit={handleSupabaseSubmit} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">
                    Email
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    inputMode="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder="owner@tindahan.ph"
                    className="h-11 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:h-10 sm:text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      minLength={6}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (errorMsg) setErrorMsg(null);
                      }}
                      placeholder="Enter your password"
                      className="h-11 w-full rounded-lg border border-slate-200 pr-11 pl-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:h-10 sm:text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute top-1/2 right-2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
                {errorMsg ? (
                  <p
                    role="alert"
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                  >
                    {errorMsg}
                  </p>
                ) : null}
                <button
                  type="submit"
                  disabled={busy}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  {busy ? 'Signing in...' : 'Sign In to Store'}
                  <ArrowRight className="h-4 w-4" />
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
      </div>
    </div>
  );
}
