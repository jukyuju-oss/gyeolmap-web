import { config } from "./site-config.js";

export const policyVersion = "2026-12-15-draft";
export const memberLoginAvailable = config.memberLoginEnabled &&
  /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.supabaseUrl) &&
  /^sb_publishable_[a-zA-Z0-9_-]+$/.test(config.supabasePublishableKey);

let clientPromise;
export function getSupabase() {
  if (!memberLoginAvailable) return Promise.resolve(null);
  clientPromise ??= import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm")
    .then(({ createClient }) => createClient(config.supabaseUrl, config.supabasePublishableKey, {
      auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    }));
  return clientPromise;
}
