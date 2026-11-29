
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

  // Send sequentially for controlled initial throughput.
  for (const recipient of recipients) {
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

  const skippedRecipientCount = rows.filter(
    (row) => row.status === "skipped"
  ).length;

  const isComplete =
    pendingCount === 0 &&
    processingCount === 0;

  const campaignUpdate: Record<string, unknown> = {
    sent_count: sentCount,
    failed_count: failedCount,
    updated_at: new Date().toISOString(),
    updated_by: adminUserId,
  };

  // Use the existing campaign status "sent" for completed campaigns.
  // Failed recipients are tracked separately by failed_count.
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
    totalSent: sentCount,
    totalFailed: failedCount,
    pending: pendingCount,
    processing: processingCount,
    skipped: skippedRecipientCount,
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
      mode !== "process"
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

    // Initialization mode.
    if (mode === "initialize") {
      if (campaign.status !== "draft") {
        return jsonError(
          "This campaign is not a draft and cannot be initialized for sending.",
          409
        );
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
      },
      totals: {
        sent: result.totalSent,
        failed: result.totalFailed,
        pending: result.pending,
        processing: result.processing,
        skipped: result.skipped,
      },
      completed: result.completed,
      next_batch_available:
        !result.completed &&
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
