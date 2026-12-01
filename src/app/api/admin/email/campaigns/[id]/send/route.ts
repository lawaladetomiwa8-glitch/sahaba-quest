
import { NextRequest, NextResponse } from "next/server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { supabaseServer } from "@/lib/supabase-server";
import { resolveEmailCampaignAudience } from "@/lib/email-campaign-audience";
import { sendEmail } from "@/lib/resend";

export const runtime = "nodejs";
export const maxDuration = 60;

type RouteContext = {
  params: Promise<{ id: string }>;
};

const BATCH_SIZE = 10;
const INSERT_BATCH_SIZE = 500;
const HIGH_VOLUME_CONFIRMATION_THRESHOLD = 100;
const MAX_CAMPAIGN_RECIPIENTS = 1000;

const SUPPORTED_AUDIENCES = [
  "all",
  "free",
  "individual",
  "family",
  "school",
] as const;

type SupportedAudience =
  (typeof SUPPORTED_AUDIENCES)[number];

type CampaignRecipient = {
  id: string;
  campaign_id: string;
  user_id: string | null;
  email: string;
  recipient_name: string | null;
  status: string;
  resend_id: string | null;
  attempts: number;
  last_error: string | null;
};

type CampaignContent = {
  subject: string;
  html_content: string;
  text_content: string | null;
  reply_to: string | null;
};

function jsonError(error: string, status: number) {
  return NextResponse.json(
    {
      success: false,
      error,
    },
    { status }
  );
}

function isSupportedAudience(
  value: string
): value is SupportedAudience {
  return SUPPORTED_AUDIENCES.includes(
    value as SupportedAudience
  );
}

/**
 * Initializes a campaign recipient snapshot.
 *
 * Atomically claims the campaign by transitioning:
 * draft + pending snapshot
 * into:
 * sending + initializing snapshot.
 */
async function initializeCampaign(
  campaignId: string,
  adminUserId: string
) {
  const { data: claimedCampaign, error: claimError } =
    await supabaseServer
      .from("email_campaigns")
      .update({
        status: "sending",
        recipient_snapshot_status: "initializing",
        started_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        updated_by: adminUserId,
        total_recipients: 0,
        sent_count: 0,
        failed_count: 0,
        skipped_count: 0,
      })
      .eq("id", campaignId)
      .eq("status", "draft")
      .eq("recipient_snapshot_status", "pending")
      .select("*")
      .maybeSingle();

  if (claimError) {
    console.error(
      "Campaign initialization claim error:",
      claimError
    );

    throw new Error(
      "Unable to claim campaign initialization."
    );
  }

  if (!claimedCampaign) {
    return {
      claimed: false as const,
    };
  }

  try {
    const audienceType =
      claimedCampaign.audience_type as string;

    if (!isSupportedAudience(audienceType)) {
      throw new Error(
        `Unsupported audience type: ${audienceType}. Custom audiences are not yet supported for campaign sending.`
      );
    }

    // Resolve the audience again immediately before sending.
    const audience =
      await resolveEmailCampaignAudience(
        audienceType
      );

    const recipientRows = audience.recipients.map(
      (recipient) => ({
        campaign_id: campaignId,
        user_id: recipient.userId,
        email: recipient.email,
        recipient_name: recipient.name || null,
        status: "pending",
        attempts: 0,
      })
    );

    // ZERO-RECIPIENT SAFETY GUARD:
    // Never prepare an empty campaign for sending. Throwing here invokes
    // the fail-closed handler below, which cancels the campaign and marks
    // the recipient snapshot as failed.
    if (recipientRows.length === 0 || audience.total <= 0) {
      throw new Error(
        "Campaign initialization blocked: no eligible recipients were found. The campaign was cancelled and no emails were sent."
      );
    }

    // Insert snapshot in manageable chunks.
    for (
      let i = 0;
      i < recipientRows.length;
      i += INSERT_BATCH_SIZE
    ) {
      const batch = recipientRows.slice(
        i,
        i + INSERT_BATCH_SIZE
      );

      const { error: insertError } =
        await supabaseServer
          .from("email_campaign_recipients")
          .insert(batch);

      if (insertError) {
        throw new Error(
          `Failed to save recipient snapshot: ${insertError.message}`
        );
      }
    }

    // Mark snapshot ready only after all rows have been saved.
    const { data: readyCampaign, error: readyError } =
      await supabaseServer
        .from("email_campaigns")
        .update({
          recipient_snapshot_status: "ready",
          total_recipients: audience.total,
          skipped_count:
            audience.excluded.missingEmail +
            audience.excluded.missingProfile +
            audience.excluded.suppressed +
            audience.excluded.duplicateEmails,
          updated_at: new Date().toISOString(),
          updated_by: adminUserId,
        })
        .eq("id", campaignId)
        .eq("status", "sending")
        .eq("recipient_snapshot_status", "initializing")
        .select("id")
        .maybeSingle();

    if (readyError || !readyCampaign) {
      throw new Error(
        "Unable to finalize recipient snapshot."
      );
    }

    // Audit initialization.
    const { error: auditError } =
      await supabaseServer
        .from("email_audit_logs")
        .insert({
          admin_user_id: adminUserId,
          action: "campaign_sending_initialized",
          entity_type: "email_campaign",
          entity_id: campaignId,
          details: {
            audience_type: audienceType,
            total_recipients: audience.total,
            excluded: audience.excluded,
            batch_size: BATCH_SIZE,
          },
        });

    if (auditError) {
      console.error(
        "Campaign initialization audit error:",
        auditError
      );
    }

    return {
      claimed: true as const,
      total: audience.total,
      excluded: audience.excluded,
    };
  } catch (error) {
    console.error(
      "Campaign initialization failed:",
      error
    );

    // Fail closed: never send from an incomplete snapshot.
    await supabaseServer
      .from("email_campaigns")
      .update({
        status: "cancelled",
        recipient_snapshot_status: "failed",
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        updated_by: adminUserId,
      })
      .eq("id", campaignId)
      .eq("recipient_snapshot_status", "initializing");

    await supabaseServer
      .from("email_audit_logs")
      .insert({
        admin_user_id: adminUserId,
        action: "campaign_sending_initialization_failed",
        entity_type: "email_campaign",
        entity_id: campaignId,
        details: {
          error:
            error instanceof Error
              ? error.message
              : "Unknown initialization error",
        },
      });

    throw error;
  }
}

/**
 * Processes one batch of campaign recipients.
 */
async function processCampaignBatch(
  campaignId: string,
  adminUserId: string,
  campaignContent: CampaignContent
) {
  // Claim pending recipients atomically.
  const { data: claimedRecipients, error: claimError } =
    await supabaseServer.rpc(
      "claim_email_campaign_recipients",
      {
        p_campaign_id: campaignId,
        p_batch_size: BATCH_SIZE,
      }
    );

  if (claimError) {
    console.error(
      "Recipient claim error:",
      claimError
    );

    throw new Error(
      "Unable to claim recipients for sending."
    );
  }

  const recipients =
    (claimedRecipients ?? []) as CampaignRecipient[];

  let batchSent = 0;
  let batchFailed = 0;
  let batchUncertain = 0;

  // Send sequentially for controlled initial throughput.
  for (let recipientIndex = 0; recipientIndex < recipients.length; recipientIndex++) {
    const recipient = recipients[recipientIndex];

    // Before starting another recipient, respect an administrative pause.
    // A send already in-flight cannot be recalled, but subsequent sends stop.
    const { data: campaignState, error: campaignStateError } = await supabaseServer
      .from("email_campaigns")
      .select("status")
      .eq("id", campaignId)
      .maybeSingle();

    if (campaignStateError || campaignState?.status !== "sending") {
      if (campaignStateError) console.error("Campaign status check failed before recipient send:", campaignStateError);
      for (const remaining of recipients.slice(recipientIndex)) {
        const { error: releaseError } = await supabaseServer
          .from("email_campaign_recipients")
          .update({ status: "pending", updated_at: new Date().toISOString() })
          .eq("id", remaining.id)
          .eq("status", "processing");
        if (releaseError) console.error("Recipient release after pause failed:", releaseError);
      }
      break;
    }

    const result = await sendEmail({
      to: recipient.email,
      subject: campaignContent.subject,
      html: campaignContent.html_content,
      text:
        campaignContent.text_content || undefined,
      replyTo:
        campaignContent.reply_to || undefined,
    });

    if (result.success) {
      const { error: updateError } =
        await supabaseServer
          .from("email_campaign_recipients")
          .update({
            status: "sent",
            resend_id: result.id ?? null,
            last_error: null,
            sent_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", recipient.id)
          .eq("status", "processing");

      if (updateError) {
        console.error(
          "Recipient success update error:",
          updateError
        );

        batchFailed++;
      } else {
        batchSent++;
      }
    } else if (result.outcome === "uncertain" || result.uncertain) {
      const { error: updateError } =
        await supabaseServer
          .from("email_campaign_recipients")
          .update({
            status: "uncertain",
            last_error:
              result.error || "Email delivery outcome is uncertain. Manual review required before retry.",
            updated_at: new Date().toISOString(),
          })
          .eq("id", recipient.id)
          .eq("status", "processing");

      if (updateError) {
        console.error("Recipient uncertain-status update error:", updateError);
      }

      batchUncertain++;

      // Stop this batch immediately. Return recipients not yet attempted
      // from processing to pending so they can resume after manual review.
      for (const remainingRecipient of recipients.slice(recipientIndex + 1)) {
        const { error: releaseError } = await supabaseServer
          .from("email_campaign_recipients")
          .update({
            status: "pending",
            updated_at: new Date().toISOString(),
          })
          .eq("id", remainingRecipient.id)
          .eq("status", "processing");

        if (releaseError) {
          console.error("Unattempted recipient release error:", releaseError);
        }
      }

      break;
    } else {
      const { error: updateError } =
        await supabaseServer
          .from("email_campaign_recipients")
          .update({
            status: "failed",
            last_error:
              result.error || "Email send failed.",
            updated_at: new Date().toISOString(),
          })
          .eq("id", recipient.id)
          .eq("status", "processing");

      if (updateError) {
        console.error(
          "Recipient failure update error:",
          updateError
        );
      }

      batchFailed++;
    }
  }

  // Recalculate counters from persisted recipient statuses.
  const { data: statusRows, error: statusError } =
    await supabaseServer
      .from("email_campaign_recipients")
      .select("status")
      .eq("campaign_id", campaignId);

  if (statusError) {
    throw new Error(
      "Unable to recalculate campaign counters."
    );
  }

  const rows = statusRows ?? [];

  // Defensive zero-recipient guard for legacy, corrupted, or manually altered
  // campaigns. An empty recipient table must never be interpreted as a completed
  // campaign and must never result in status "sent".
  if (rows.length === 0) {
    const now = new Date().toISOString();

    const { error: zeroRecipientUpdateError } =
      await supabaseServer
        .from("email_campaigns")
        .update({
          status: "cancelled",
          recipient_snapshot_status: "failed",
          completed_at: now,
          updated_at: now,
          updated_by: adminUserId,
        })
        .eq("id", campaignId)
        .eq("status", "sending");

    if (zeroRecipientUpdateError) {
      console.error(
        "Zero-recipient campaign cancellation error:",
        zeroRecipientUpdateError
      );
    }

    await supabaseServer
      .from("email_audit_logs")
      .insert({
        admin_user_id: adminUserId,
        action: "campaign_zero_recipient_blocked",
        entity_type: "email_campaign",
        entity_id: campaignId,
        details: {
          reason: "Recipient table contained zero rows during batch processing.",
          campaign_cancelled: !zeroRecipientUpdateError,
        },
      });

    throw new Error(
      "Campaign sending blocked: this campaign has zero recipients. It was cancelled and no emails were sent."
    );
  }


  const sentCount = rows.filter((row) =>
    ["sent", "delivered", "opened", "clicked"].includes(
      row.status
    )
  ).length;

  const failedCount = rows.filter((row) =>
    ["failed", "bounced", "complained"].includes(
      row.status
    )
  ).length;

  const pendingCount = rows.filter(
    (row) => row.status === "pending"
  ).length;

  const processingCount = rows.filter(
    (row) => row.status === "processing"
  ).length;

  const uncertainCount = rows.filter(
    (row) => row.status === "uncertain"
  ).length;

  const skippedRecipientCount = rows.filter(
    (row) => row.status === "skipped"
  ).length;

  const isComplete =
    pendingCount === 0 &&
    processingCount === 0 &&
    uncertainCount === 0;

  const campaignUpdate: Record<string, unknown> = {
    sent_count: sentCount,
    failed_count: failedCount,
    updated_at: new Date().toISOString(),
    updated_by: adminUserId,
  };

  // Pause the campaign when delivery outcome is uncertain. Manual review
  // is required before any uncertain recipient can be retried.
  if (uncertainCount > 0 || batchUncertain > 0) {
    campaignUpdate.status = "paused";
    campaignUpdate.completed_at = null;
  }

  // Use the existing campaign status "sent" only when every recipient
  // has a terminal, confirmed outcome and none remain uncertain.
  if (isComplete) {
    campaignUpdate.status = "sent";
    campaignUpdate.completed_at =
      new Date().toISOString();
  }

  const { error: campaignUpdateError } =
    await supabaseServer
      .from("email_campaigns")
      .update(campaignUpdate)
      .eq("id", campaignId)
      .eq("status", "sending");

  if (campaignUpdateError) {
    console.error(
      "Campaign counters update error:",
      campaignUpdateError
    );

    throw new Error(
      "Emails were processed, but campaign counters could not be updated."
    );
  }

  // Audit batch.
  const { error: auditError } =
    await supabaseServer
      .from("email_audit_logs")
      .insert({
        admin_user_id: adminUserId,
        action: "campaign_batch_processed",
        entity_type: "email_campaign",
        entity_id: campaignId,
        details: {
          batch_size: recipients.length,
          batch_sent: batchSent,
          batch_failed: batchFailed,
          batch_uncertain: batchUncertain,
          total_uncertain: uncertainCount,
          total_sent: sentCount,
          total_failed: failedCount,
          pending: pendingCount,
          processing: processingCount,
          skipped: skippedRecipientCount,
          completed: isComplete,
        },
      });

  if (auditError) {
    console.error(
      "Campaign batch audit error:",
      auditError
    );
  }

  return {
    batchProcessed: recipients.length,
    batchSent,
    batchFailed,
    batchUncertain,
    totalUncertain: uncertainCount,
    totalSent: sentCount,
    totalFailed: failedCount,
    pending: pendingCount,
    processing: processingCount,
    skipped: skippedRecipientCount,
    uncertain: uncertainCount,
    pausedForUncertain: uncertainCount > 0 || batchUncertain > 0,
    completed: isComplete,
  };
}

/**
 * POST modes:
 *
 * initialize:
 *   Prepare the recipient snapshot and lock campaign.
 *
 * process:
 *   Send one batch of recipients.
 */
export async function POST(
  request: NextRequest,
  context: RouteContext
) {
  try {
    const auth =
      await requireEmailSuperAdmin(request);

    if (!auth.ok) {
      return NextResponse.json(
        {
          success: false,
          error: auth.error,
        },
        { status: auth.status }
      );
    }

    const { id: campaignId } =
      await context.params;

    const body = await request
      .json()
      .catch(() => ({}));

    const mode =
      typeof body.mode === "string"
        ? body.mode
        : "initialize";

    if (
      mode !== "initialize" &&
      mode !== "process" &&
      mode !== "pause" &&
      mode !== "resume" &&
      mode !== "recover"
    ) {
      return jsonError(
        "Invalid mode. Use initialize or process.",
        400
      );
    }

    // Load campaign.
    const { data: campaign, error: campaignError } =
      await supabaseServer
        .from("email_campaigns")
        .select("*")
        .eq("id", campaignId)
        .maybeSingle();

    if (campaignError || !campaign) {
      return jsonError(
        "Campaign not found.",
        404
      );
    }

    // Pause/resume campaign controls.
    if (mode === "pause") {
      if (campaign.status !== "sending") return jsonError("Only a sending campaign can be paused.", 409);
      const { data: paused, error: pauseError } = await supabaseServer
        .from("email_campaigns")
        .update({ status: "paused", completed_at: null, updated_at: new Date().toISOString(), updated_by: auth.userId })
        .eq("id", campaignId)
        .eq("status", "sending")
        .select("id")
        .maybeSingle();
      if (pauseError || !paused) return jsonError("Pause failed or campaign state changed. Refresh and try again.", 409);
      await supabaseServer.from("email_audit_logs").insert({
        admin_user_id: auth.userId, action: "campaign_paused_by_admin", entity_type: "email_campaign", entity_id: campaignId,
        details: { note: "Any email already in-flight may finish; no new recipient should start after pause is observed." },
      });
      return NextResponse.json({ success: true, mode: "pause", message: "Campaign paused. An already in-flight email may finish; subsequent recipients will stop." });
    }

    if (mode === "resume") {
      if (campaign.status !== "paused") return jsonError("Only a paused campaign can be resumed.", 409);
      const { count: uncertainCount, error: uncertainError } = await supabaseServer
        .from("email_campaign_recipients")
        .select("id", { count: "exact", head: true })
        .eq("campaign_id", campaignId)
        .eq("status", "uncertain");
      if (uncertainError) return jsonError("Unable to check uncertain recipients. Campaign remains paused.", 500);
      if ((uncertainCount ?? 0) > 0) return jsonError("Cannot resume: uncertain recipient outcomes must be resolved first.", 409);

      const { count: processingCount, error: processingError } = await supabaseServer
        .from("email_campaign_recipients")
        .select("id", { count: "exact", head: true })
        .eq("campaign_id", campaignId)
        .eq("status", "processing");
      if (processingError) return jsonError("Unable to check processing recipients. Campaign remains paused.", 500);
      if ((processingCount ?? 0) > 0) return jsonError("Cannot resume while recipient records are still processing. Wait and refresh.", 409);

      const { data: resumed, error: resumeError } = await supabaseServer
        .from("email_campaigns")
        .update({ status: "sending", completed_at: null, updated_at: new Date().toISOString(), updated_by: auth.userId })
        .eq("id", campaignId)
        .eq("status", "paused")
        .select("id")
        .maybeSingle();
      if (resumeError || !resumed) return jsonError("Resume failed or campaign state changed. Refresh and try again.", 409);
      await supabaseServer.from("email_audit_logs").insert({
        admin_user_id: auth.userId, action: "campaign_resumed_by_admin", entity_type: "email_campaign", entity_id: campaignId,
        details: { pending_recipients_only: true },
      });
      return NextResponse.json({ success: true, mode: "resume", message: "Campaign resumed. Continue with the next batch." });
    }


    // Recovery mode: only recover stale processing records while the campaign is paused.
    // Stale records are marked uncertain (never pending) because an interrupted send
    // may already have been accepted by the provider. This avoids duplicate emails.
    if (mode === "recover") {
      if (campaign.status !== "paused") {
        return jsonError("Pause the campaign before recovering an interrupted batch.", 409);
      }

      const RECOVERY_STALE_MINUTES = 15;
      const staleBefore = new Date(Date.now() - RECOVERY_STALE_MINUTES * 60 * 1000).toISOString();
      const { data: staleRecipients, error: staleSelectError } = await supabaseServer
        .from("email_campaign_recipients")
        .select("id")
        .eq("campaign_id", campaignId)
        .eq("status", "processing")
        .lt("updated_at", staleBefore);

      if (staleSelectError) {
        return jsonError("Unable to identify stale processing recipients. Campaign remains paused.", 500);
      }

      const staleIds = (staleRecipients ?? []).map((recipient) => recipient.id);
      let recoveredCount = 0;
      if (staleIds.length > 0) {
        const { data: recoveredRows, error: recoverError } = await supabaseServer
          .from("email_campaign_recipients")
          .update({
            status: "uncertain",
            last_error: `Recovery review required: recipient remained processing for more than ${RECOVERY_STALE_MINUTES} minutes. Delivery may already have occurred; do not retry automatically.`,
            updated_at: new Date().toISOString(),
          })
          .in("id", staleIds)
          .eq("campaign_id", campaignId)
          .eq("status", "processing")
          .select("id");
        if (recoverError) {
          return jsonError("Recovery update failed. Campaign remains paused; refresh and inspect recipient statuses.", 500);
        }
        recoveredCount = recoveredRows?.length ?? 0;
      }

      await supabaseServer.from("email_audit_logs").insert({
        admin_user_id: auth.userId,
        action: "campaign_interrupted_batch_recovery_review",
        entity_type: "email_campaign",
        entity_id: campaignId,
        details: { recovered_to_uncertain: recoveredCount, stale_threshold_minutes: RECOVERY_STALE_MINUTES, auto_retry: false },
      });

      return NextResponse.json({
        success: true,
        mode: "recover",
        recovered_to_uncertain: recoveredCount,
        message: recoveredCount > 0
          ? `${recoveredCount} stale processing recipient(s) moved to uncertain for manual review. No emails were resent. Campaign remains paused.`
          : `No processing recipients older than ${RECOVERY_STALE_MINUTES} minutes were found. Campaign remains paused.`,
      });
    }

    // Initialization mode.
    if (mode === "initialize") {
      if (campaign.status !== "draft") {
        return jsonError(
          "This campaign is not a draft and cannot be initialized for sending.",
          409
        );
      }

      // Server-side audience preflight is authoritative. This blocks very large
      // campaigns and requires explicit recipient-count confirmation for high volume.
      if (!isSupportedAudience(campaign.audience_type)) {
        return jsonError("Unsupported audience type. Custom audiences are not yet supported for sending.", 400);
      }
      const preflightAudience = await resolveEmailCampaignAudience(campaign.audience_type);
      const preflightCount = preflightAudience.total;
      if (!Number.isFinite(preflightCount) || preflightCount <= 0) {
        return jsonError("Campaign initialization blocked: no eligible recipients were found.", 400);
      }
      if (preflightCount > MAX_CAMPAIGN_RECIPIENTS) {
        return jsonError(`Campaign initialization blocked: ${preflightCount.toLocaleString()} recipients exceeds the hard limit of ${MAX_CAMPAIGN_RECIPIENTS.toLocaleString()}. Split the audience into smaller campaigns.`, 413);
      }
      if (preflightCount > HIGH_VOLUME_CONFIRMATION_THRESHOLD && body.confirm_recipient_count !== preflightCount) {
        return jsonError(`High-volume campaign confirmation required. Preview shows ${preflightCount.toLocaleString()} recipients. Review the audience and confirm the exact recipient count before initializing.`, 409);
      }

      const initialization =
        await initializeCampaign(
          campaignId,
          auth.userId
        );

      if (!initialization.claimed) {
        return jsonError(
          "Another request already claimed this campaign, or it is no longer eligible for initialization.",
          409
        );
      }

      return NextResponse.json({
        success: true,
        mode: "initialize",
        message:
          "Recipient snapshot prepared successfully. The campaign is ready for batch processing.",
        campaign_id: campaignId,
        total_recipients: initialization.total,
        excluded: initialization.excluded,
        batch_size: BATCH_SIZE,
      });
    }

    // Process mode.
    if (campaign.status !== "sending") {
      return jsonError(
        "Campaign is not in sending status.",
        409
      );
    }

    if (
      campaign.recipient_snapshot_status !== "ready"
    ) {
      return jsonError(
        "Recipient snapshot is not ready.",
        409
      );
    }

    const campaignContent: CampaignContent = {
      subject: campaign.subject,
      html_content: campaign.html_content,
      text_content: campaign.text_content,
      reply_to: campaign.reply_to,
    };

    const result = await processCampaignBatch(
      campaignId,
      auth.userId,
      campaignContent
    );

    return NextResponse.json({
      success: true,
      mode: "process",
      campaign_id: campaignId,
      message: result.completed
        ? "Campaign sending is complete."
        : "Campaign batch processed successfully.",
      batch: {
        processed: result.batchProcessed,
        sent: result.batchSent,
        failed: result.batchFailed,
        uncertain: result.batchUncertain,
      },
      totals: {
        sent: result.totalSent,
        failed: result.totalFailed,
        pending: result.pending,
        processing: result.processing,
        skipped: result.skipped,
        uncertain: result.totalUncertain,
      },
      completed: result.completed,
      paused_for_uncertain_delivery: result.pausedForUncertain,
      next_batch_available:
        !result.completed &&
        result.uncertain === 0 &&
        result.pending > 0,
    });
  } catch (error) {
    console.error(
      "Campaign send endpoint error:",
      error
    );

    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Unexpected campaign sending error.",
      },
      { status: 500 }
    );
  }
}
