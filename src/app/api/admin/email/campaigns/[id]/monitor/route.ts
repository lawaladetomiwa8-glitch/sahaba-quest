
import { NextRequest, NextResponse } from "next/server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { supabaseServer } from "@/lib/supabase-server";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ id: string }>;
};

const RECIPIENT_STATUSES = [
  "pending",
  "processing",
  "sent",
  "delivered",
  "opened",
  "clicked",
  "bounced",
  "complained",
  "failed",
  "skipped",
  "uncertain",
] as const;

export async function GET(
  request: NextRequest,
  context: RouteContext
) {
  try {
    const auth = await requireEmailSuperAdmin(request);

    if (!auth.ok) {
      return NextResponse.json(
        {
          success: false,
          error: auth.error,
        },
        { status: auth.status }
      );
    }

    const { id: campaignId } = await context.params;

    // Retrieve campaign details
    const { data: campaign, error: campaignError } =
      await supabaseServer
        .from("email_campaigns")
        .select(
          "id, name, subject, status, audience_type, recipient_snapshot_status, total_recipients, sent_count, failed_count, skipped_count, started_at, completed_at, updated_at"
        )
        .eq("id", campaignId)
        .maybeSingle();

    if (campaignError) {
      console.error("Campaign monitor lookup error:", campaignError);

      return NextResponse.json(
        {
          success: false,
          error: "Unable to retrieve campaign monitoring information.",
        },
        { status: 500 }
      );
    }

    if (!campaign) {
      return NextResponse.json(
        {
          success: false,
          error: "Campaign not found.",
        },
        { status: 404 }
      );
    }

    // Retrieve recipient counts for every supported status
    const countResults = await Promise.all(
      RECIPIENT_STATUSES.map(async (status) => {
        const { count, error } = await supabaseServer
          .from("email_campaign_recipients")
          .select("id", { count: "exact", head: true })
          .eq("campaign_id", campaignId)
          .eq("status", status);

        if (error) {
          throw new Error(
            `Unable to count ${status} recipients.`
          );
        }

        return [status, count ?? 0] as const;
      })
    );

    const counts = Object.fromEntries(countResults);

    const totalFromStatuses = Object.values(counts).reduce(
      (sum, value) => sum + Number(value),
      0
    );

    // Retrieve the latest 50 recipient records
    const { data: recentRecipients, error: recipientsError } =
      await supabaseServer
        .from("email_campaign_recipients")
        .select(
          "id, email, recipient_name, status, attempts, last_error, resend_id, sent_at, delivered_at, opened_at, clicked_at, updated_at"
        )
        .eq("campaign_id", campaignId)
        .order("updated_at", { ascending: false })
        .limit(50);

    if (recipientsError) {
      console.error("Campaign monitor recipients error:", recipientsError);

      return NextResponse.json(
        {
          success: false,
          error: "Unable to retrieve recipient activity.",
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      campaign,
      counts,
      total_from_statuses: totalFromStatuses,
      recent_recipients: recentRecipients ?? [],
      generated_at: new Date().toISOString(),
      message: "Campaign monitoring data retrieved successfully.",
    });
  } catch (error) {
    console.error("Campaign monitoring error:", error);

    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Unexpected campaign monitoring error.",
      },
      { status: 500 }
    );
  }
}
