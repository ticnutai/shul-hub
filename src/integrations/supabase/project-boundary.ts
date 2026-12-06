const SHUL_HUB_PROJECT_REF = "bfiayuuhjtyccqobsjvl";

/**
 * The hosts that reach this synagogue's database, and no other: the project
 * itself, and Lovable Cloud's address in front of it. Lovable moved the
 * site's address to its own (6.12.2026, ".env" changed on its side) - the
 * same project behind it - and the site, refusing it, came up blank.
 */
const SHUL_HUB_HOSTS = new Set([
  `${SHUL_HUB_PROJECT_REF}.supabase.co`,
  "c--98edffe8-1f40-451c-8059-db50a3d69f83-prod.lovable.cloud",
]);

export function assertShulHubSupabase(rawUrl: string | undefined): asserts rawUrl is string {
  if (!rawUrl) {
    throw new Error("Missing VITE_SUPABASE_URL for the Shul Hub integration");
  }

  let host: string;
  try {
    host = new URL(rawUrl).host;
  } catch {
    throw new Error("Invalid VITE_SUPABASE_URL for the Shul Hub integration");
  }

  if (!SHUL_HUB_HOSTS.has(host)) {
    throw new Error(`Refusing unexpected Supabase project: ${host}`);
  }
}
