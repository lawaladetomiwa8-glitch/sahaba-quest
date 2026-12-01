
import { NextRequest, NextResponse } from "next/server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { supabaseServer } from "@/lib/supabase-server";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ id: string }>;
};

const DELETABLE_STATUSES = ["draft", "sent", "cancelled"];

export async function DELETE(
  request: NextRequest,
  context: RouteContext
) {
  try {
    // Require Email Super Admin authorization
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

    if (!campaignId) {
      return NextResponse.json(
        {
          success: false,
          error: "Campaign ID is required.",
        },
        { status: 400 }
      );
    }

    // First verify the campaign exists and inspect its current status
    const { data: campaign, error: lookupError } =
      await supabaseServer
        .from("email_campaigns")
        .select("id, name, status")
        .eq("id", campaignId)
        .maybeSingle();

    if (lookupError) {
      console.error("Campaign deletion lookup error:", lookupError);

      return NextResponse.json(
        {
          success: false,
          error: "Unable to retrieve campaign.",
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

    // Block active or paused campaigns
    if (campaign.status === "sending") {
      return NextResponse.json(
        {
          success: false,
          error:
            "This campaign is currently sending. Stop or complete sending before deleting it.",
        },
        { status: 409 }
      );
    }

    if (campaign.status === "paused") {
      return NextResponse.json(
        {
          success: false,
          error:
            "Paused campaigns cannot be deleted yet. Resume or complete the campaign before deleting it.",
        },
        { status: 409 }
      );
    }

    // Only explicitly permitted statuses may be deleted
    if (!DELETABLE_STATUSES.includes(campaign.status)) {
      return NextResponse.json(
        {
          success: false,
          error: `Campaign deletion is not permitted for status "${campaign.status}".`,
        },
        { status: 409 }
      );
    }

    // Conditional delete: status must still be eligible at deletion time
    const { data: deletedCampaign, error: deleteError } =
      await supabaseServer
        .from("email_campaigns")
        .delete()
        .eq("id", campaignId)
        .in("status", DELETABLE_STATUSES)
        .select("id, name")
        .maybeSingle();

    if (deleteError) {
      console.error("Campaign deletion error:", deleteError);

      return NextResponse.json(
        {
          success: false,
          error: "Unable to delete campaign.",
        },
        { status: 500 }
      );
    }

    if (!deletedCampaign) {
      return NextResponse.json(
        {
          success: false,
          error:
            "The campaign status changed or deletion was blocked. Refresh and try again.",
        },
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: true,
      message: `Campaign "${deletedCampaign.name}" deleted successfully. Its recipient records were also removed.`,
      deleted_campaign: deletedCampaign,
    });
  } catch (error) {
    console.error("Campaign deletion route error:", error);

    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Unexpected campaign deletion error.",
      },
      { status: 500 }
    );
  }
}
