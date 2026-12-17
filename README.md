# AgriPOS Unified — Panay Feeds • Bodega Warehouse • Ponte Vegetables

One connected Point of Sale & Inventory web system built with **Next.js (App Router)**, **TypeScript**, **Tailwind CSS**, and **Supabase (PostgreSQL + Auth + Realtime + RLS)**.

## Operations Included
1. **Panay — Feeds Store POS**:
   - Sell feeds by **Full Sack**, **Half-Sack**, or **Repacked Kilo (kg)**.
   - Automatic **Sack-to-Kilo Conversion**: manually open sacks for repacking OR let checkout auto-open sealed sacks when loose kilos run out.
   - Receive and confirm feed transfers coming from Bodega.
2. **Bodega — Feeds Warehouse**:
   - Manage bulk sealed sacks, record supplier deliveries (Stock-In), monitor Panay counter levels side-by-side, and dispatch tracked transfers to Panay.
3. **Ponte — Vegetables Market POS**:
   - Quick weight (`0.25kg`, `0.5kg`, `1kg`, `2kg`, custom) & bundle (*tali*) / piece POS checkout.
   - Inline daily market price editor, fresh produce restocking, and spoilage/shrinkage logging.
4. **Unified Owner Dashboard & Controls**:
   - Combined sales, estimated gross profit, Bodega valuation, unpaid *utang* (credit) register, low-stock alerts across all 3 locations, 58mm/80mm thermal receipt printing, CSV export, and role-based access control.

## Run Locally Right Now (Interactive Demo Mode)
```bash
npm install
npm run dev
```
Open `http://localhost:3000`. Without `.env.local` keys, the app automatically runs in **Interactive Demo Mode** with sample stock, sales, and 1-click role switching (**Owner**, **Panay Cashier**, **Bodega Keeper**, **Ponte Cashier**).

## Connect to Live Supabase Cloud (Cross-Device Sync)
1. Create a project at [supabase.com](https://supabase.com).
2. In the Supabase **SQL Editor**, run:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/seed.sql` (optional starter feeds & vegetables catalog)
3. Copy `.env.example` to `.env.local` and paste your project's URL and Publishable Key (`Settings -> API Keys`):
   ```env
   NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_YOUR_KEY_HERE
   ```
4. Restart `npm run dev` (or deploy to Vercel). The very first account you sign up is automatically promoted to **Owner**; additional staff sign up and can be assigned to `Panay Cashier`, `Bodega Keeper`, or `Ponte Cashier` in **Staff & Roles**.
