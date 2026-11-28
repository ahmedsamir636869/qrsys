import { createServerClient } from "@supabase/ssr";
import {
  createClient as createSupabaseJsClient,
  type SupabaseClient,
} from "@supabase/supabase-js";
import type { cookies } from "next/headers";

export interface SupabaseEnvConfig {
  url: string;
  key: string;
}

export function getSupabaseConfig(): SupabaseEnvConfig | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();

  if (!url || !key) {
    return null;
  }

  return { url, key };
}

/**
 * Create a cookie-aware Supabase SSR server client for Next.js App Router
 * Server Components, Route Handlers, and Server Actions.
 */
export function createClient(
  cookieStore: Awaited<ReturnType<typeof cookies>>,
) {
  const config = getSupabaseConfig();
  if (!config) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY environment variables.",
    );
  }

  return createServerClient(config.url, config.key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // The `setAll` method was called from a Server Component.
          // This can be safely ignored when session refresh is handled in proxy.ts.
        }
      },
    },
  });
}

/**
 * Create a cookie-less server Supabase client for storage queries in API routes
 * and Server Components. Returns `null` when Supabase env vars are not configured.
 */
export function createDbClient(): SupabaseClient | null {
  const config = getSupabaseConfig();
  if (!config) {
    return null;
  }

  return createSupabaseJsClient(config.url, config.key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
