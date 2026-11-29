import "server-only";

import { supabaseServer } from "@/lib/supabase-server";
import { generateUnsubscribeToken } from "@/lib/email-unsubscribe-token";

/**
 * Creates a new unsubscribe token for a user.
 *
 * Only the token hash is stored in Supabase.
 * The raw token is returned only to the server caller
 * so it can be embedded in the email.
 */
export async function createUnsubscribeLink(
  userId: string
): Promise<string> {
  const { rawToken, tokenHash } = generateUnsubscribeToken();

  const { error } = await supabaseServer
    .from("email_unsubscribe_tokens")
    .insert({
      user_id: userId,
      token_hash: tokenHash,
    });

  if (error) {
    console.error("Failed to create unsubscribe token:", error);

    throw new Error(
      "Unable to create unsubscribe link."
    );
  }

  const baseUrl = (
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://www.sahabaquest.com.ng"
  ).replace(/\/+$/, "");

  return `${baseUrl}/unsubscribe?token=${rawToken}`;
}