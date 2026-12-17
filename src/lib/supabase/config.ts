export function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? '';
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    '';

  const isConfigured =
    Boolean(url && key) &&
    !url.includes('YOUR_PROJECT_REF') &&
    !key.includes('YOUR_KEY_HERE');

  return { url, key, isConfigured };
}
