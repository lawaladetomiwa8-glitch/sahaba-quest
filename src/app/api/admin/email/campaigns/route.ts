import { NextRequest, NextResponse } from "next/server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { supabaseServer } from "@/lib/supabase-server";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const auth = await requireEmailSuperAdmin(request);

  if (!auth.ok) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  try {
    const { data, error } = await supabaseServer
      .from("email_campaigns")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Email campaigns retrieval error:", error);

      return NextResponse.json(
        { success: false, error: "Unable to retrieve email campaigns." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      campaigns: data ?? [],
      count: data?.length ?? 0,
    });
  } catch (error) {
    console.error("Email campaigns API error:", error);

    return NextResponse.json(
      {
        success: false,
        error: "An unexpected error occurred while retrieving campaigns.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  // Campaign creation is restricted to Email Center Super Admins.
  const auth = await requireEmailSuperAdmin(request);

  if (!auth.ok) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  try {
    const body = await request.json();

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const subject = typeof body.subject === "string" ? body.subject.trim() : "";
    const previewText =
      typeof body.preview_text === "string" ? body.preview_text.trim() : null;
    const htmlContent =
      typeof body.html_content === "string" ? body.html_content : "";
    const textContent =
      typeof body.text_content === "string" ? body.text_content : null;
    const replyTo =
      typeof body.reply_to === "string" && body.reply_to.trim()
        ? body.reply_to.trim()
        : null;

    const allowedAudiences = [
  "all",
  "free",
  "individual",
  "family",
  "school",
  "custom",
];
    const audienceType =
      typeof body.audience_type === "string" ? body.audience_type : "all";

    if (!name || name.length > 150) {
      return NextResponse.json(
        { success: false, error: "Campaign name is required and must be 150 characters or fewer." },
        { status: 400 }
      );
    }

    if (!subject || subject.length > 250) {
      return NextResponse.json(
        { success: false, error: "Email subject is required and must be 250 characters or fewer." },
        { status: 400 }
      );
    }

    if (!htmlContent.trim()) {
      return NextResponse.json(
        { success: false, error: "Email HTML content is required." },
        { status: 400 }
      );
    }

    if (htmlContent.length > 500000) {
      return NextResponse.json(
        { success: false, error: "Email HTML content is too large." },
        { status: 400 }
      );
    }

    if (!allowedAudiences.includes(audienceType)) {
      return NextResponse.json(
        { success: false, error: "Invalid campaign audience type." },
        { status: 400 }
      );
    }

    const audienceConfig =
      body.audience_config &&
      typeof body.audience_config === "object" &&
      !Array.isArray(body.audience_config)
        ? body.audience_config
        : {};

    // Campaigns are always created as drafts.
    // Scheduling or sending is not permitted through this endpoint.
    const { data: campaign, error: createError } = await supabaseServer
      .from("email_campaigns")
      .insert({
        name,
        subject,
        preview_text: previewText,
        html_content: htmlContent,
        text_content: textContent,
        reply_to: replyTo,
        status: "draft",
        audience_type: audienceType,
        audience_config: audienceConfig,
        total_recipients: 0,
        sent_count: 0,
        failed_count: 0,
        skipped_count: 0,
        created_by: auth.userId,
        updated_by: auth.userId,
      })
      .select("*")
      .single();

    if (createError || !campaign) {
      console.error("Campaign creation error:", createError);

      return NextResponse.json(
        { success: false, error: "Unable to create campaign draft." },
        { status: 500 }
      );
    }

    // Record the creation in the Email Center audit log.
    const { error: auditError } = await supabaseServer
      .from("email_audit_logs")
      .insert({
        admin_user_id: auth.userId,
        action: "campaign_created",
        entity_type: "email_campaign",
        entity_id: campaign.id,
        details: {
          name: campaign.name,
          subject: campaign.subject,
          audience_type: campaign.audience_type,
          status: campaign.status,
        },
      });

    if (auditError) {
      console.error("Campaign creation audit error:", auditError);
    }

    return NextResponse.json(
      {
        success: true,
        campaign,
        audit_logged: !auditError,
        message: "Campaign draft created successfully.",
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Campaign creation API error:", error);

    return NextResponse.json(
      {
        success: false,
        error: "An unexpected error occurred while creating the campaign.",
      },
      { status: 500 }
    );
  }
}
