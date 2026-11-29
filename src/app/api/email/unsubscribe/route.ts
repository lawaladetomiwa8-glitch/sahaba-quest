
import { NextRequest, NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase-server";
import {
  hashUnsubscribeToken,
  isValidUnsubscribeToken,
} from "@/lib/email-unsubscribe-token";

export const runtime = "nodejs";

const AUTOMATION_KEY = "welcome_activation_v1";

function successResponse(message: string) {
  return NextResponse.json({
    success: true,
    message,
  });
}

function errorResponse(message: string, status: number) {
  return NextResponse.json(
    {
      success: false,
      message,
    },
    { status }
  );
}

async function isAlreadySuppressed(email: string): Promise<boolean> {
  const normalizedEmail = email.trim().toLowerCase();

  const { data, error } = await supabaseServer
    .from("email_suppressions")
    .select("id")
    .eq("email", normalizedEmail)
    .maybeSingle();

  if (error) {
    console.error("Suppression verification failed:", error);
    throw new Error("Suppression verification failed.");
  }

  return Boolean(data);
}

async function cancelAllAutomatedEmails(userId: string) {
  const { error } = await supabaseServer
    .from("email_automation_logs")
    .update({
      status: "skipped",
      claimed_at: null,
      last_error: "Cancelled because the recipient unsubscribed.",
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId)
    .eq("automation_key", AUTOMATION_KEY)
    .in("step_key", [
      "welcome",
      "activation_24h",
      "reengagement_72h",
    ])
    .in("status", ["pending", "processing"]);

  if (error) {
    console.error(
      "Automated email cancellation failed:",
      error
    );
  }
}

async function revokeToken(tokenId: string) {
  const now = new Date().toISOString();

  const { error } = await supabaseServer
    .from("email_unsubscribe_tokens")
    .update({
      revoked_at: now,
      last_used_at: now,
    })
    .eq("id", tokenId)
    .is("revoked_at", null);

  if (error) {
    console.error("Token revocation failed:", error);
  }
}

async function createOrUpdateSuppression(
  userId: string,
  email: string
) {
  const normalizedEmail = email.trim().toLowerCase();
  const now = new Date().toISOString();

  const { data: existing, error: lookupError } =
    await supabaseServer
      .from("email_suppressions")
      .select("id")
      .eq("email", normalizedEmail)
      .maybeSingle();

  if (lookupError) {
    console.error(
      "Suppression lookup failed:",
      lookupError
    );
    throw new Error("Suppression lookup failed.");
  }

  if (existing) {
    const { error: updateError } = await supabaseServer
      .from("email_suppressions")
      .update({
        user_id: userId,
        reason: "unsubscribe",
        source: "welcome_activation_email",
        suppressed_at: now,
        updated_at: now,
      })
      .eq("id", existing.id);

    if (updateError) {
      console.error(
        "Suppression update failed:",
        updateError
      );
      throw new Error("Suppression update failed.");
    }

    return;
  }

  const { error: insertError } = await supabaseServer
    .from("email_suppressions")
    .insert({
      user_id: userId,
      email: normalizedEmail,
      reason: "unsubscribe",
      source: "welcome_activation_email",
      suppressed_at: now,
      created_at: now,
      updated_at: now,
    });

  if (!insertError) return;

  // Handle simultaneous requests using the unique email index.
  if (insertError.code === "23505") {
    const { error: retryError } = await supabaseServer
      .from("email_suppressions")
      .update({
        user_id: userId,
        reason: "unsubscribe",
        source: "welcome_activation_email",
        suppressed_at: now,
        updated_at: now,
      })
      .eq("email", normalizedEmail);

    if (!retryError) return;

    console.error(
      "Concurrent suppression update failed:",
      retryError
    );
    throw new Error("Suppression update failed.");
  }

  console.error("Suppression insertion failed:", insertError);
  throw new Error("Suppression insertion failed.");
}

export async function POST(request: NextRequest) {
  try {
    // 1. Safely parse the request.
    const body = await request.json().catch(() => null);

    const token =
      typeof body?.token === "string"
        ? body.token.trim()
        : "";

    // 2. Validate token format.
    if (!isValidUnsubscribeToken(token)) {
      return errorResponse(
        "This unsubscribe link is invalid.",
        400
      );
    }

    // 3. Hash the supplied token.
    const tokenHash = hashUnsubscribeToken(token);

    // 4. Find the token record.
    const { data: tokenRecord, error: tokenError } =
      await supabaseServer
        .from("email_unsubscribe_tokens")
        .select("id,user_id,revoked_at")
        .eq("token_hash", tokenHash)
        .maybeSingle();

    if (tokenError) {
      console.error(
        "Unsubscribe token lookup failed:",
        tokenError
      );

      return errorResponse(
        "We couldn't process your request right now.",
        500
      );
    }

    if (!tokenRecord) {
      return errorResponse(
        "This unsubscribe link is invalid.",
        400
      );
    }

    // 5. Resolve the user's email.
    const { data: authData, error: authError } =
      await supabaseServer.auth.admin.getUserById(
        tokenRecord.user_id
      );

    const userEmail = authData?.user?.email
      ?.trim()
      .toLowerCase();

    if (authError || !userEmail) {
      console.error(
        "Unsubscribe user lookup failed:",
        authError
      );

      return errorResponse(
        "We couldn't identify this email account.",
        500
      );
    }

    // 6. Make repeated unsubscribe requests idempotent.
    if (tokenRecord.revoked_at) {
      const suppressed = await isAlreadySuppressed(userEmail);

      if (suppressed) {
        // Retry cancellation in case an earlier request
        // completed suppression but failed cancellation.
        await cancelAllAutomatedEmails(
          tokenRecord.user_id
        );

        return successResponse(
          "This email address has already been unsubscribed."
        );
      }

      return errorResponse(
        "This unsubscribe link is no longer valid.",
        400
      );
    }

    // 7. Persist suppression first.
    // This is the critical safeguard against future sends.
    await createOrUpdateSuppression(
      tokenRecord.user_id,
      userEmail
    );

    // 8. Revoke the token.
    await revokeToken(tokenRecord.id);

    // 9. Cancel all unsent automation stages.
    await cancelAllAutomatedEmails(
      tokenRecord.user_id
    );

    return successResponse(
      "You have been unsubscribed successfully."
    );
  } catch (error) {
    console.error("Unsubscribe API error:", error);

    return errorResponse(
      "An unexpected error occurred. Please try again.",
      500
    );
  }
}
