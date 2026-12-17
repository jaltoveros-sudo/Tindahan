'use client';

import React, { useState } from 'react';
import { CheckCircle2, RefreshCw, ShieldCheck } from 'lucide-react';
import { usePos } from '@/components/PosProvider';
import { ConfirmDialog } from '@/components/PosPrimitives';
import { ROLE_META, type UserRole } from '@/types/pos';

export function StaffRolesPanel() {
  const { snapshot, user, updateStaffRole, pushToast } = usePos();

  async function handleRoleChange(
    staffId: string,
    role: UserRole,
    isActive: boolean
  ) {
    try {
      await updateStaffRole(staffId, role, isActive);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Update failed');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-[-0.02em] text-slate-950">
          Staff &amp; Roles
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Manage staff accounts and control which branch each person can access.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-slate-200/80 bg-slate-100 sm:grid-cols-2 lg:grid-cols-4">
        {(['owner', 'panay_cashier', 'bodega_keeper', 'ponte_cashier'] as const).map(
          (role) => (
            <div key={role} className="bg-white p-4 text-xs">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ${ROLE_META[role].accentClass}`}
                />
                <span className="font-semibold text-slate-900">
                  {ROLE_META[role].label}
                </span>
              </div>
              <p className="mt-1.5 text-slate-500">
                {ROLE_META[role].branchLabel}
              </p>
            </div>
          )
        )}
      </div>

      {/* Mobile Staff Cards */}
      <div className="space-y-3 md:hidden">
        {snapshot.staff.map((member) => {
          const isSelf = member.id === user?.id;
          return (
            <div
              key={member.id}
              className="rounded-xl border border-slate-200/80 bg-white p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {member.full_name}
                    {isSelf ? (
                      <span className="ml-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                        You
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {member.email}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isSelf}
                  onClick={() =>
                    handleRoleChange(
                      member.id,
                      member.role,
                      !member.is_active
                    )
                  }
                  className={`min-h-8 shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold uppercase disabled:opacity-50 ${
                    member.is_active
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  {member.is_active ? 'Active' : 'Disabled'}
                </button>
              </div>
              <div className="mt-3 border-t border-slate-100 pt-3">
                <label className="mb-1 block text-[11px] font-medium text-slate-500">
                  Assigned Role
                </label>
                <select
                  disabled={isSelf}
                  value={member.role}
                  onChange={(e) =>
                    handleRoleChange(
                      member.id,
                      e.target.value as UserRole,
                      member.is_active
                    )
                  }
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-base font-medium text-slate-800 outline-none focus:border-slate-900 disabled:opacity-50 sm:text-xs"
                >
                  <option value="owner">Owner / Admin</option>
                  <option value="panay_cashier">Panay Cashier</option>
                  <option value="bodega_keeper">Bodega Keeper</option>
                  <option value="ponte_cashier">Ponte Cashier</option>
                </select>
              </div>
            </div>
          );
        })}
      </div>

      {/* Tablet & Desktop Staff Table */}
      <div className="hidden rounded-xl border border-slate-200/80 bg-white p-5 md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                <th className="pb-2.5 pr-3">Staff Member</th>
                <th className="pb-2.5 pr-3">Email</th>
                <th className="pb-2.5 pr-3">Role</th>
                <th className="pb-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {snapshot.staff.map((member) => {
                const isSelf = member.id === user?.id;
                return (
                  <tr key={member.id}>
                    <td className="py-3.5 pr-3 font-medium text-slate-900">
                      {member.full_name}{' '}
                      {isSelf ? (
                        <span className="ml-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                          You
                        </span>
                      ) : null}
                    </td>
                    <td className="py-3.5 pr-3 text-slate-500">{member.email}</td>
                    <td className="py-3.5 pr-3">
                      <select
                        disabled={isSelf}
                        value={member.role}
                        onChange={(e) =>
                          handleRoleChange(
                            member.id,
                            e.target.value as UserRole,
                            member.is_active
                          )
                        }
                        className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 outline-none focus:border-slate-900 disabled:opacity-50"
                      >
                        <option value="owner">Owner / Admin</option>
                        <option value="panay_cashier">Panay Cashier</option>
                        <option value="bodega_keeper">Bodega Keeper</option>
                        <option value="ponte_cashier">Ponte Cashier</option>
                      </select>
                    </td>
                    <td className="py-3.5 text-right">
                      <button
                        type="button"
                        disabled={isSelf}
                        onClick={() =>
                          handleRoleChange(
                            member.id,
                            member.role,
                            !member.is_active
                          )
                        }
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase disabled:opacity-50 ${
                          member.is_active
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {member.is_active ? 'Active' : 'Disabled'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function SupabaseSetupPanel() {
  const { mode, realtimeConnected, resetDemoData } = usePos();
  const [confirmReset, setConfirmReset] = useState(false);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-slate-950">
            Cloud Sync
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Connect Supabase so Panay, Bodega, and Ponte stay synced live across devices.
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 self-start rounded-full border px-3 py-1 text-xs font-medium ${
            mode === 'supabase'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : 'border-slate-200 bg-white text-slate-700'
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              mode === 'supabase' ? 'bg-emerald-500' : 'bg-amber-400'
            }`}
          />
          {mode === 'supabase'
            ? realtimeConnected
              ? 'Supabase Realtime Live'
              : 'Supabase Connected'
            : 'Interactive Demo Mode'}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <span className="text-[11px] font-semibold text-slate-400">STEP 01</span>
          <h2 className="mt-1.5 text-sm font-semibold text-slate-900">
            Run SQL Migration &amp; Seed
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            In your Supabase project&apos;s SQL Editor, execute:
          </p>
          <ul className="mt-3 space-y-1.5 font-mono text-[11px] text-slate-700">
            <li className="rounded-lg border border-slate-100 bg-[#FAFBFD] px-2.5 py-1.5">
              supabase/migrations/001_initial_schema.sql
            </li>
            <li className="rounded-lg border border-slate-100 bg-[#FAFBFD] px-2.5 py-1.5">
              supabase/seed.sql
            </li>
          </ul>
        </div>

        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <span className="text-[11px] font-semibold text-slate-400">STEP 02</span>
          <h2 className="mt-1.5 text-sm font-semibold text-slate-900">
            Add Keys to .env.local
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            Copy your URL and Publishable Key from Settings → API Keys:
          </p>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-900 p-3 text-[10px] text-slate-200">
{`NEXT_PUBLIC_SUPABASE_URL=https://xxx.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...`}
          </pre>
        </div>

        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <span className="text-[11px] font-semibold text-slate-400">STEP 03</span>
          <h2 className="mt-1.5 text-sm font-semibold text-slate-900">
            Sign Up &amp; Assign Roles
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            Restart the server. The first registered account is promoted to{' '}
            <strong className="text-slate-900">Owner</strong> automatically, and staff accounts can be assigned to Panay, Bodega, or Ponte.
          </p>
          <div className="mt-3.5 flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
            <ShieldCheck className="h-4 w-4" />
            RLS &amp; atomic stock RPCs included
          </div>
        </div>
      </div>

      {mode === 'demo' ? (
        <div className="flex flex-col items-start justify-between gap-3 rounded-xl border border-slate-200/80 bg-white p-5 sm:flex-row sm:items-center">
          <div>
            <p className="text-sm font-semibold text-slate-900">
              Reset Demo Sandbox
            </p>
            <p className="text-xs text-slate-500">
              Restore the starter feeds, Bodega sacks, Ponte produce, and sample receipts.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:border-rose-300 hover:text-rose-600"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reset Demo Data
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4" />
          Connected live to Supabase Cloud.
        </div>
      )}

      <ConfirmDialog
        open={confirmReset}
        title="Reset All Demo Data?"
        description="This will erase any test sales, stock transfers, and price edits in your browser's Demo Sandbox and restore the original sample inventory."
        confirmLabel="Yes, Reset Demo Sandbox"
        tone="danger"
        onConfirm={() => {
          setConfirmReset(false);
          resetDemoData();
        }}
        onCancel={() => setConfirmReset(false)}
      />
    </div>
  );
}
