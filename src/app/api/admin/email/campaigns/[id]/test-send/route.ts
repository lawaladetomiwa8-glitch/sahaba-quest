
import { NextRequest, NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase-server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { sendEmail } from "@/lib/resend";

type RouteContext = {
  params: Promise<{ id: string }>;
};

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function maskEmail(email: string): string {
  const [localPart, domain] = email.split("@");

  if (!localPart || !domain) return "***";

  const visible = localPart.length > 2
    ? localPart.slice(0, 2)
    : localPart.slice(0, 1);

  return `${visible}***@${domain}`;
}

export async function POST(
  request: NextRequest,
  context: RouteContext
) {
  try {
    // 1. Verify administrator permissions
    const auth = await requireEmailSuperAdmin(request);

    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.error },
        { status: auth.status }
      );
    }

    // 2. Resolve campaign ID
    const { id } = await context.params;

    if (!id) {
      return NextResponse.json(
        { error: "Campaign ID is required." },
        { status: 400 }
      );
    }

    // 3. Read request body
    let body: { recipient?: string };

    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 }
      );
    }

    const recipient = body.recipient?.trim().toLowerCase();

    if (!recipient || recipient.length > 254 || !isValidEmail(recipient)) {
      return NextResponse.json(
        { error: "Please provide a valid recipient email address." },
        { status: 400 }
      );
    }

    // 4. Retrieve the campaign
    const { data: campaign, error: campaignError } = await supabaseServer
      .from("email_campaigns")
      .select(
        "id, name, subject, preview_text, html_content, text_content, reply_to, status"
      )
      .eq("id", id)
      .maybeSingle();

    if (campaignError) {
      console.error("Test email campaign lookup error:", campaignError);

      return NextResponse.json(
        { error: "Unable to retrieve campaign." },
        { status: 500 }
      );
    }

    if (!campaign) {
      return NextResponse.json(
        { error: "Campaign not found." },
        { status: 404 }
      );
    }

    // 5. Test sends are allowed only for saved drafts
    if (campaign.status !== "draft") {
      return NextResponse.json(
        {
          error: "Test emails can only be sent from saved draft campaigns.",
        },
        { status: 400 }
      );
    }

    if (!campaign.subject?.trim()) {
      return NextResponse.json(
        { error: "Campaign subject is missing." },
        { status: 400 }
      );
    }

    if (!campaign.html_content?.trim()) {
      return NextResponse.json(
        { error: "Campaign HTML content is missing." },
        { status: 400 }
      );
    }

    // 6. Send ONLY to the manually entered test recipient
    const result = await sendEmail({
      to: recipient,
      subject: `[TEST] ${campaign.subject}`,
      html: campaign.html_content,
      text: campaign.text_content || undefined,
      replyTo: campaign.reply_to || undefined,
    });

    if (!result.success) {
      console.error("Campaign test email failed:", result.error);

      return NextResponse.json(
        {
          error: result.error || "Test email failed to send.",
        },
        { status: 502 }
      );
    }

    // 7. Audit log
    const { error: auditError } = await supabaseServer
      .from("email_audit_logs")
      .insert({
        admin_user_id: auth.userId,
        action: "campaign_test_email_sent",
        entity_type: "email_campaign",
        entity_id: campaign.id,
        details: {
          campaign_name: campaign.name,
          subject: campaign.subject,
          test_recipient: maskEmail(recipient),
          resend_id: result.id || null,
          status: "success",
        },
      });

    if (auditError) {
      // Email has already been sent, so do not report the send as failed.
      console.error("Test email audit logging failed:", auditError);
    }

    return NextResponse.json({
      success: true,
      message: "Test email sent successfully.",
      resend_id: result.id || null,
    });
  } catch (error) {
    console.error("Campaign test-send endpoint error:", error);

    return NextResponse.json(
      { error: "An unexpected error occurred while sending the test email." },
      { status: 500 }
    );
  }
}
