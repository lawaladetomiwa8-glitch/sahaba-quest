
import "server-only";

import { supabaseServer } from "@/lib/supabase-server";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function isEmailSuppressed(
  email: string
): Promise<boolean> {
  const normalizedEmail = normalizeEmail(email);

  const { data, error } = await supabaseServer
    .from("email_suppressions")
    .select("id")
    .eq("email", normalizedEmail)
    .maybeSingle();

  if (error) {
    console.error("Suppression lookup failed:", error);
    throw new Error(
      "Unable to verify email suppression status."
    );
  }

  return Boolean(data);
}