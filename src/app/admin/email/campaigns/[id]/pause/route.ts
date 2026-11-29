import { NextRequest, NextResponse } from "next/server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { supabaseServer } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 30;

type RouteContext = {
  params: Promise<{ id: string }>;
};

type PauseResumeBody = {
  action?: "pause" | "resume";
};


function jsonError(error: string, status: number) {
  return NextResponse.json({ success: false, error }, { status });
}


/**
 * Campaign pause/resume control.
 * Pausing prevents future batch requests. A batch already in progress may finish.
 * This endpoint never sends email.
 */
export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requireEmailSuperAdmin(request);
  if (!auth.ok) return jsonError(auth.error, auth.status);

  const { id: campaignId } = await context.params;

  let body: PauseResumeBody;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400);
  }

  if (body.action !== "pause" && body.action !== "resume") {
    return jsonError("Action must be pause or resume.", 400);
  }

  const { data: campaign, error: campaignError } = await supabaseServer
    .from("email_campaigns")
    .select("id,name,status,recipient_snapshot_status")
    .eq("id", campaignId)
    .maybeSingle();

  if (campaignError) {
    console.error("Campaign pause/resume lookup error:", campaignError);
    return jsonError("Unable to load campaign.", 500);
  }
  if (!campaign) return jsonError("Campaign not found.", 404);

  const expectedStatus = body.action === "pause" ? "sending" : "paused";
  const nextStatus = body.action === "pause" ? "paused" : "sending";

  if (campaign.status !== expectedStatus) {
    return jsonError(
      body.action === "pause"
        ? "Only campaigns currently sending can be paused."
        : "Only paused campaigns can be resumed.",
      409
    );
  }

  if (campaign.recipient_snapshot_status !== "ready") {
    return jsonError("The campaign recipient snapshot is not ready.", 409);
  }

  // Pause/resume is only a state toggle between manual batch actions.
  // It does not interrupt a batch that is already in progress.
  const { data: updatedCampaign, error: updateError } = await supabaseServer
    .from("email_campaigns")
    .update({
      status: nextStatus,
      updated_at: new Date().toISOString(),
      updated_by: auth.userId,
    })
    .eq("id", campaignId)
    .eq("status", expectedStatus)
    .select("id,name,status,recipient_snapshot_status")
    .maybeSingle();

  if (updateError) {
    console.error("Campaign pause/resume update error:", updateError);
    return jsonError("Unable to update campaign status.", 500);
  }
  if (!updatedCampaign) {
    return jsonError("Campaign status changed during this request. Refresh and try again.", 409);
  }

  const { error: auditError } = await supabaseServer
    .from("email_audit_logs")
    .insert({
      admin_user_id: auth.userId,
      action: body.action === "pause" ? "campaign_paused" : "campaign_resumed",
      entity_type: "email_campaign",
      entity_id: campaignId,
      details: {
        campaign_name: campaign.name,
        previous_status: expectedStatus,
        new_status: nextStatus,
        note: "Pause/resume controls future batch requests; an already-running batch is not interrupted.",
      },
    });

  if (auditError) {
    // Status change succeeded; audit failure is reported separately and logged.
    console.error("Campaign pause/resume audit error:", auditError);
  }

  return NextResponse.json({
    success: true,
    campaign: updatedCampaign,
    audit_logged: !auditError,
    message: body.action === "pause"
      ? "Campaign paused. Any active batch may finish; no further batch will be started while paused."
      : "Campaign resumed. You may send the next batch when ready.",
  });
}
