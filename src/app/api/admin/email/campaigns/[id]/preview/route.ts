
import { NextRequest, NextResponse } from "next/server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { supabaseServer } from "@/lib/supabase-server";
import { resolveEmailCampaignAudience } from "@/lib/email-campaign-audience";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ id: string }>;
};

const SUPPORTED_AUDIENCES = [
  "all",
  "free",
  "individual",
  "family",
  "school",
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

    const { data: campaign, error: campaignError } =
      await supabaseServer
        .from("email_campaigns")
        .select("id, name, subject, audience_type, status")
        .eq("id", campaignId)
        .maybeSingle();

    if (campaignError) {
      console.error("Campaign preview lookup error:", campaignError);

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

    if (campaign.status !== "draft") {
      return NextResponse.json(
        {
          success: false,
          error: "Only draft campaigns can be previewed for sending.",
        },
        { status: 409 }
      );
    }

    if (
      !SUPPORTED_AUDIENCES.includes(
        campaign.audience_type as (typeof SUPPORTED_AUDIENCES)[number]
      )
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "This campaign audience type is not supported for sending yet.",
        },
        { status: 400 }
      );
    }

    const audience = await resolveEmailCampaignAudience(
      campaign.audience_type
    );

    return NextResponse.json({
      success: true,
      campaign: {
        id: campaign.id,
        name: campaign.name,
        subject: campaign.subject,
        audience_type: campaign.audience_type,
        status: campaign.status,
      },
      preview: {
        total_recipients: audience.total,
        breakdown: audience.breakdown,
        excluded: audience.excluded,
      },
      message: "Audience preview generated. No emails have been sent.",
    });
  } catch (error) {
    console.error("Campaign audience preview error:", error);

    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Unexpected audience preview error.",
      },
      { status: 500 }
    );
  }
}
