import { NextRequest, NextResponse } from "next/server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { resolveEmailCampaignAudience } from "@/lib/email-campaign-audience";

const ALLOWED_AUDIENCES = [
  "all",
  "free",
  "individual",
  "family",
  "school",
] as const;

export async function GET(request: NextRequest) {
  try {
    const authResult = await requireEmailSuperAdmin(request);

    if (!authResult.ok) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    const audienceParam =
      request.nextUrl.searchParams.get("audience") || "all";

    if (
      !ALLOWED_AUDIENCES.includes(
        audienceParam as (typeof ALLOWED_AUDIENCES)[number]
      )
    ) {
      return NextResponse.json(
        { error: "Invalid audience type." },
        { status: 400 }
      );
    }

    const preview = await resolveEmailCampaignAudience(
      audienceParam as (typeof ALLOWED_AUDIENCES)[number]
    );

    return NextResponse.json({
      success: true,
      data: preview,
    });
  } catch (error) {
    console.error("Email audience preview error:", error);

    return NextResponse.json(
      {
        success: false,
        error: "Unable to generate audience preview.",
      },
      { status: 500 }
    );
  }
}