
import { NextRequest, NextResponse } from "next/server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { supabaseServer } from "@/lib/supabase-server";

export const runtime = "nodejs";

// GET: Fetch all email automation settings
export async function GET(request: NextRequest) {
  try {
    const auth = await requireEmailSuperAdmin(request);

    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const { data: automations, error } = await supabaseServer
      .from("email_automation_settings")
      .select("*")
      .order("name", { ascending: true });

    if (error) {
      console.error("Fetch automations error:", error);

      return NextResponse.json(
        { success: false, error: "Failed to fetch automation settings." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      automations: automations ?? [],
      count: automations?.length ?? 0,
    });
  } catch (error) {
    console.error("Get automations error:", error);

    return NextResponse.json(
      { success: false, error: "Failed to retrieve automations." },
      { status: 500 }
    );
  }
}

// PUT: Update one automation setting
export async function PUT(request: NextRequest) {
  try {
    const auth = await requireEmailSuperAdmin(request);

    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = await request.json();

    const automationId = body.id;

    if (!automationId || typeof automationId !== "string") {
      return NextResponse.json(
        { success: false, error: "Automation ID is required." },
        { status: 400 }
      );
    }

    // Fetch existing automation
    const { data: existingAutomation, error: fetchError } =
      await supabaseServer
        .from("email_automation_settings")
        .select("*")
        .eq("id", automationId)
        .single();

    if (fetchError || !existingAutomation) {
      return NextResponse.json(
        { success: false, error: "Automation not found." },
        { status: 404 }
      );
    }

    // Validate enabled
    const enabled =
      typeof body.enabled === "boolean"
        ? body.enabled
        : existingAutomation.enabled;

    // Validate delay
    const delayMinutes =
      body.delay_minutes !== undefined
        ? Number(body.delay_minutes)
        : existingAutomation.delay_minutes;

    if (
      !Number.isInteger(delayMinutes) ||
      delayMinutes < 0 ||
      delayMinutes > 525600
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Delay must be an integer between 0 and 525600 minutes.",
        },
        { status: 400 }
      );
    }

    // Validate subject
    const subject =
      body.subject !== undefined
        ? body.subject
        : existingAutomation.subject;

    if (
      subject !== null &&
      (typeof subject !== "string" || subject.length > 250)
    ) {
      return NextResponse.json(
        { success: false, error: "Subject must not exceed 250 characters." },
        { status: 400 }
      );
    }

    // Validate preview text
    const previewText =
      body.preview_text !== undefined
        ? body.preview_text
        : existingAutomation.preview_text;

    if (
      previewText !== null &&
      (typeof previewText !== "string" || previewText.length > 500)
    ) {
      return NextResponse.json(
        { success: false, error: "Preview text must not exceed 500 characters." },
        { status: 400 }
      );
    }

    // Validate HTML content
    const htmlContent =
      body.html_content !== undefined
        ? body.html_content
        : existingAutomation.html_content;

    if (
      typeof htmlContent !== "string" ||
      htmlContent.length > 500000
    ) {
      return NextResponse.json(
        { success: false, error: "HTML content must be a valid string under 500000 characters." },
        { status: 400 }
      );
    }

    // Validate text content
    const textContent =
      body.text_content !== undefined
        ? body.text_content
        : existingAutomation.text_content;

    if (
      textContent !== null &&
      (typeof textContent !== "string" || textContent.length > 500000)
    ) {
      return NextResponse.json(
        { success: false, error: "Text content must not exceed 500000 characters." },
        { status: 400 }
      );
    }

    // Validate settings object
    const settings =
      body.settings !== undefined
        ? body.settings
        : existingAutomation.settings;

    if (
      settings === null ||
      typeof settings !== "object" ||
      Array.isArray(settings)
    ) {
      return NextResponse.json(
        { success: false, error: "Settings must be a valid object." },
        { status: 400 }
      );
    }

    // Prepare update
    const updates = {
      enabled,
      delay_minutes: delayMinutes,
      subject,
      preview_text: previewText,
      html_content: htmlContent,
      text_content: textContent,
      settings,
      updated_by: auth.userId,
      updated_at: new Date().toISOString(),
    };

    // Update automation setting
    const { data: automation, error: updateError } =
      await supabaseServer
        .from("email_automation_settings")
        .update(updates)
        .eq("id", automationId)
        .select()
        .single();

    if (updateError || !automation) {
      console.error("Automation update error:", updateError);

      return NextResponse.json(
        { success: false, error: "Failed to update automation setting." },
        { status: 500 }
      );
    }

    // Audit log
    const { error: auditError } = await supabaseServer
      .from("email_audit_logs")
      .insert({
        admin_user_id: auth.userId,
        action: "automation_updated",
        entity_type: "email_automation",
        entity_id: automationId,
        details: {
          automation_key: existingAutomation.automation_key,
          enabled,
          delay_minutes: delayMinutes,
        },
      });

    if (auditError) {
      console.error("Automation audit log error:", auditError);
    }

    return NextResponse.json({
      success: true,
      message: "Automation settings updated successfully.",
      automation,
      audit_logged: !auditError,
    });
  } catch (error) {
    console.error("Update automation error:", error);

    return NextResponse.json(
      { success: false, error: "Failed to update automation settings." },
      { status: 500 }
    );
  }
}
