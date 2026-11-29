import { NextRequest, NextResponse } from "next/server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { supabaseServer } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 30;

const STUCK_AFTER_MINUTES = 30;

const RECOVERY_ACTION = "mark_uncertain";

type RouteContext = {
  params: Promise<{ id: string }>;
};


function jsonError(error: string, status: number) {
  return NextResponse.json({ success: false, error }, { status });
}


function getCutoffIso() {
  return new Date(Date.now() - STUCK_AFTER_MINUTES * 60 * 1000).toISOString();
}


/**
 * Read-only list of recipients in processing for at least 30 minutes.
 * GET never changes recipient or campaign records.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await requireEmailSuperAdmin(request);
  if (!auth.ok) return jsonError(auth.error, auth.status);

  const { id: campaignId } = await context.params;
  const cutoff = getCutoffIso();

  const { data: campaign, error: campaignError } = await supabaseServer
    .from("email_campaigns")
    .select("id,name,status,total_recipients,sent_count,failed_count,skipped_count,recipient_snapshot_status")
    .eq("id", campaignId)
    .maybeSingle();

  if (campaignError) {
    console.error("Campaign recovery lookup error:", campaignError);
    return jsonError("Unable to load campaign.", 500);
  }
  if (!campaign) return jsonError("Campaign not found.", 404);

  const { data: staleRecipients, error: recipientsError } = await supabaseServer
    .from("email_campaign_recipients")
    .select("id,campaign_id,email,recipient_name,status,attempts,resend_id,last_error,updated_at,created_at")
    .eq("campaign_id", campaignId)
    .eq("status", "processing")
    .lt("updated_at", cutoff)
    .order("updated_at", { ascending: true })
    .limit(500);

  if (recipientsError) {
    console.error("Stuck recipient lookup error:", recipientsError);
    return jsonError("Unable to load stuck recipients.", 500);
  }

  return NextResponse.json({
    success: true,
    campaign,
    recovery: {
      action: RECOVERY_ACTION,
      stuck_after_minutes: STUCK_AFTER_MINUTES,
      cutoff,
      count: staleRecipients?.length ?? 0,
      recipients: staleRecipients ?? [],
      note: "Read-only report. No emails were sent and no recipient statuses were changed.",
    },
  });
}


/**
 * Marks explicitly selected stale processing recipients as uncertain.
 * It does not resend them. Recovery is allowed only when the campaign is paused,
 * and only IDs supplied by the authenticated admin are updated.
 */
export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requireEmailSuperAdmin(request);
  if (!auth.ok) return jsonError(auth.error, auth.status);

  const { id: campaignId } = await context.params;

  let body: { action?: string; recipient_ids?: unknown; confirmation?: string };
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400);
  }

  if (body.action !== RECOVERY_ACTION) {
    return jsonError("Unsupported recovery action.", 400);
  }
  if (body.confirmation !== "MARK SELECTED RECIPIENTS UNCERTAIN") {
    return jsonError("Explicit recovery confirmation is required.", 400);
  }
  if (!Array.isArray(body.recipient_ids) || body.recipient_ids.length === 0) {
    return jsonError("Select at least one recipient ID.", 400);
  }
  if (body.recipient_ids.length > 100) {
    return jsonError("A maximum of 100 recipients may be recovered per request.", 400);
  }

  if (body.recipient_ids.some((value) => typeof value !== "string" || value.length > 100)) {
    return jsonError("Recipient IDs must be valid strings.", 400);
  }
  const recipientIds = [...new Set(body.recipient_ids as string[])];

  const { data: campaign, error: campaignError } = await supabaseServer
    .from("email_campaigns")
    .select("id,name,status")
    .eq("id", campaignId)
    .maybeSingle();

  if (campaignError) {
    console.error("Campaign recovery status lookup error:", campaignError);
    return jsonError("Unable to verify campaign status.", 500);
  }
  if (!campaign) return jsonError("Campaign not found.", 404);
  if (campaign.status !== "paused") {
    return jsonError("Recovery is permitted only while the campaign is paused. Pause the campaign and review the selected recipients first.", 409);
  }

  const cutoff = getCutoffIso();
  const { data: updatedRecipients, error: updateError } = await supabaseServer
    .from("email_campaign_recipients")
    .update({
      status: "uncertain",
      last_error: "Moved to uncertain during admin recovery review. Sending outcome requires manual verification.",
      updated_at: new Date().toISOString(),
    })
    .eq("campaign_id", campaignId)
    .eq("status", "processing")
    .lt("updated_at", cutoff)
    .in("id", recipientIds)
    .select("id,email,status,attempts,resend_id,last_error,updated_at");

  if (updateError) {
    console.error("Stuck recipient recovery update error:", updateError);
    return jsonError("Unable to mark selected recipients as uncertain.", 500);
  }

  const { error: auditError } = await supabaseServer
    .from("email_audit_logs")
    .insert({
      admin_user_id: auth.userId,
      action: "campaign_recipients_marked_uncertain",
      entity_type: "email_campaign",
      entity_id: campaignId,
      details: {
        campaign_name: campaign.name,
        requested_recipient_ids: recipientIds,
        updated_recipient_ids: (updatedRecipients ?? []).map((recipient) => recipient.id),
        updated_count: updatedRecipients?.length ?? 0,
        stuck_after_minutes: STUCK_AFTER_MINUTES,
        cutoff,
        reason: "Manual recovery review; no resend performed.",
      },
    });

  if (auditError) {
    // Recovery already succeeded. Report the audit issue without implying the status update failed.
    console.error("Campaign recovery audit log error:", auditError);
  }

  return NextResponse.json({
    success: true,
    campaign_id: campaignId,
    action: RECOVERY_ACTION,
    updated_count: updatedRecipients?.length ?? 0,
    recipients: updatedRecipients ?? [],
    audit_logged: !auditError,
    message: "Selected stale recipients were marked uncertain. No emails were resent.",
  });
}
