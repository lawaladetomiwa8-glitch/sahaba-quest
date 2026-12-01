import { NextRequest, NextResponse } from "next/server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { supabaseServer } from "@/lib/supabase-server";

export const runtime = "nodejs";

const allowedAudiences = [
  "all",
  "free",
  "individual",
  "family",
  "school",
  "custom",
];

type RouteContext = {
  params: Promise<{ id: string }>;
};

// GET: Retrieve a single campaign
export async function GET(
  request: NextRequest,
  context: RouteContext
) {
  try {
    const auth = await requireEmailSuperAdmin(request);

    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const { id } = await context.params;

    const { data: campaign, error } = await supabaseServer
      .from("email_campaigns")
      .select("*")
      .eq("id", id)
      .single();

    if (error || !campaign) {
      return NextResponse.json(
        { success: false, error: "Campaign not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      campaign,
    });
  } catch (error) {
    console.error("Get email campaign error:", error);

    return NextResponse.json(
      { success: false, error: "Failed to retrieve campaign." },
      { status: 500 }
    );
  }
}

// PUT: Update a draft campaign
export async function PUT(
  request: NextRequest,
  context: RouteContext
) {
  try {
    const auth = await requireEmailSuperAdmin(request);

    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const { id } = await context.params;
    const body = await request.json();

    // Fetch the existing campaign
    const { data: existingCampaign, error: fetchError } =
      await supabaseServer
        .from("email_campaigns")
        .select("id, status")
        .eq("id", id)
        .single();

    if (fetchError || !existingCampaign) {
      return NextResponse.json(
        { success: false, error: "Campaign not found." },
        { status: 404 }
      );
    }

    // Only draft campaigns can be edited
    if (existingCampaign.status !== "draft") {
      return NextResponse.json(
        {
          success: false,
          error: "Only draft campaigns can be edited.",
        },
        { status: 400 }
      );
    }

    // Validate campaign name
    const name = body.name?.trim();

    if (!name || name.length > 150) {
      return NextResponse.json(
        {
          success: false,
          error: "Campaign name is required (maximum 150 characters).",
        },
        { status: 400 }
      );
    }

    // Validate email subject
    const subject = body.subject?.trim();

    if (!subject || subject.length > 250) {
      return NextResponse.json(
        {
          success: false,
          error: "Subject is required (maximum 250 characters).",
        },
        { status: 400 }
      );
    }

    // Validate HTML content
    const htmlContent = body.html_content;

    if (
      typeof htmlContent !== "string" ||
      htmlContent.trim().length === 0 ||
      htmlContent.length > 500000
    ) {
      return NextResponse.json(
        { success: false, error: "Valid HTML email content is required." },
        { status: 400 }
      );
    }

    // Validate audience type
    const audienceType = body.audience_type ?? "all";

    if (!allowedAudiences.includes(audienceType)) {
      return NextResponse.json(
        { success: false, error: "Invalid audience type." },
        { status: 400 }
      );
    }

    // Validate audience configuration
    const audienceConfig =
      body.audience_config &&
      typeof body.audience_config === "object" &&
      !Array.isArray(body.audience_config)
        ? body.audience_config
        : {};

    // Prepare updates
    const updates = {
      name,
      subject,
      preview_text: body.preview_text ?? null,
      html_content: htmlContent,
      text_content: body.text_content ?? null,
      reply_to: body.reply_to ?? null,
      audience_type: audienceType,
      audience_config: audienceConfig,
      updated_by: auth.userId,
      updated_at: new Date().toISOString(),
    };

    // Update draft campaign
    const { data: campaign, error: updateError } = await supabaseServer
      .from("email_campaigns")
      .update(updates)
      .eq("id", id)
      .eq("status", "draft")
      .select()
      .single();

    if (updateError || !campaign) {
      console.error("Campaign update error:", updateError);

      return NextResponse.json(
        { success: false, error: "Failed to update campaign." },
        { status: 500 }
      );
    }

    // Record audit log
    const { error: auditError } = await supabaseServer
      .from("email_audit_logs")
      .insert({
        admin_user_id: auth.userId,
        action: "campaign_updated",
        entity_type: "email_campaign",
        entity_id: id,
        details: {
          name,
          subject,
          audience_type: audienceType,
        },
      });

    if (auditError) {
      console.error("Campaign update audit error:", auditError);
    }

    return NextResponse.json({
      success: true,
      message: "Campaign updated successfully.",
      campaign,
      audit_logged: !auditError,
    });
  } catch (error) {
    console.error("Update email campaign error:", error);

    return NextResponse.json(
      { success: false, error: "Failed to update campaign." },
      { status: 500 }
    );
  }
}