
import { NextRequest, NextResponse } from "next/server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { supabaseServer } from "@/lib/supabase-server";

export const runtime = "nodejs";

const allowedCategories = [
  "general",
  "welcome",
  "activation",
  "reengagement",
  "newsletter",
  "announcement",
  "promotional",
];

type RouteContext = {
  params: Promise<{ id: string }>;
};

function authError(auth: { ok: false; error: string; status: number }) {
  return NextResponse.json(
    { success: false, error: auth.error },
    { status: auth.status }
  );
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// GET: Retrieve one email template
export async function GET(
  request: NextRequest,
  context: RouteContext
) {
  try {
    const auth = await requireEmailSuperAdmin(request);

    if (!auth.ok) {
      return authError(auth);
    }

    const { id } = await context.params;

    const { data: template, error } = await supabaseServer
      .from("email_templates")
      .select("*")
      .eq("id", id)
      .single();

    if (error || !template) {
      return NextResponse.json(
        { success: false, error: "Template not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      template,
    });
  } catch (error) {
    console.error("Get email template error:", error);

    return NextResponse.json(
      { success: false, error: "Failed to retrieve email template." },
      { status: 500 }
    );
  }
}

// PUT: Update an email template
export async function PUT(
  request: NextRequest,
  context: RouteContext
) {
  try {
    const auth = await requireEmailSuperAdmin(request);

    if (!auth.ok) {
      return authError(auth);
    }

    const { id } = await context.params;
    const body = await request.json();

    const { data: existingTemplate, error: fetchError } =
      await supabaseServer
        .from("email_templates")
        .select("*")
        .eq("id", id)
        .single();

    if (fetchError || !existingTemplate) {
      return NextResponse.json(
        { success: false, error: "Template not found." },
        { status: 404 }
      );
    }

    // Validate name
    const name =
      body.name !== undefined
        ? typeof body.name === "string"
          ? body.name.trim()
          : null
        : existingTemplate.name;

    if (!name || name.length > 150) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Template name is required and must not exceed 150 characters.",
        },
        { status: 400 }
      );
    }

    // Validate subject
    const subject =
      body.subject !== undefined
        ? typeof body.subject === "string"
          ? body.subject.trim()
          : null
        : existingTemplate.subject;

    if (!subject || subject.length > 250) {
      return NextResponse.json(
        {
          success: false,
          error: "Subject is required and must not exceed 250 characters.",
        },
        { status: 400 }
      );
    }

    // Validate HTML content
    const htmlContent =
      body.html_content !== undefined
        ? body.html_content
        : existingTemplate.html_content;

    if (
      typeof htmlContent !== "string" ||
      htmlContent.trim().length === 0 ||
      htmlContent.length > 500000
    ) {
      return NextResponse.json(
        { success: false, error: "Valid HTML content is required." },
        { status: 400 }
      );
    }

    // Validate description
    const description =
      body.description !== undefined
        ? body.description
        : existingTemplate.description;

    if (
      description !== null &&
      (typeof description !== "string" || description.length > 1000)
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Description must not exceed 1000 characters.",
        },
        { status: 400 }
      );
    }

    // Validate preview text
    const previewText =
      body.preview_text !== undefined
        ? body.preview_text
        : existingTemplate.preview_text;

    if (
      previewText !== null &&
      (typeof previewText !== "string" || previewText.length > 500)
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Preview text must not exceed 500 characters.",
        },
        { status: 400 }
      );
    }

    // Validate Reply-To
    const replyTo =
      body.reply_to !== undefined
        ? typeof body.reply_to === "string"
          ? body.reply_to.trim() || null
          : null
        : existingTemplate.reply_to ?? null;

    if (
      body.reply_to !== undefined &&
      body.reply_to !== null &&
      typeof body.reply_to !== "string"
    ) {
      return NextResponse.json(
        { success: false, error: "Reply-To must be a valid email address." },
        { status: 400 }
      );
    }

    if (replyTo && (replyTo.length > 254 || !isValidEmail(replyTo))) {
      return NextResponse.json(
        { success: false, error: "Reply-To must be a valid email address." },
        { status: 400 }
      );
    }

    // Validate plain text content
    const textContent =
      body.text_content !== undefined
        ? body.text_content
        : existingTemplate.text_content;

    if (
      textContent !== null &&
      (typeof textContent !== "string" || textContent.length > 500000)
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Text content must not exceed 500000 characters.",
        },
        { status: 400 }
      );
    }

    // Validate category
    const category =
      body.category !== undefined
        ? body.category
        : existingTemplate.category;

    if (
      typeof category !== "string" ||
      !allowedCategories.includes(category)
    ) {
      return NextResponse.json(
        { success: false, error: "Invalid template category." },
        { status: 400 }
      );
    }

    // Prepare update
    const updates = {
      name,
      description,
      subject,
      preview_text: previewText,
      reply_to: replyTo,
      html_content: htmlContent,
      text_content: textContent,
      category,
      updated_by: auth.userId,
      updated_at: new Date().toISOString(),
    };

    const { data: template, error: updateError } = await supabaseServer
      .from("email_templates")
      .update(updates)
      .eq("id", id)
      .select()
      .single();

    if (updateError || !template) {
      console.error("Email template update error:", updateError);

      return NextResponse.json(
        { success: false, error: "Failed to update email template." },
        { status: 500 }
      );
    }

    // Audit log
    const { error: auditError } = await supabaseServer
      .from("email_audit_logs")
      .insert({
        admin_user_id: auth.userId,
        action: "template_updated",
        entity_type: "email_template",
        entity_id: id,
        details: {
          name,
          subject,
          category,
          reply_to: replyTo,
        },
      });

    if (auditError) {
      console.error("Template update audit error:", auditError);
    }

    return NextResponse.json({
      success: true,
      message: "Email template updated successfully.",
      template,
      audit_logged: !auditError,
    });
  } catch (error) {
    console.error("Update email template error:", error);

    return NextResponse.json(
      { success: false, error: "Failed to update email template.",
      },
      { status: 500 }
    );
  }
}

// PATCH: Activate or deactivate a template
export async function PATCH(
  request: NextRequest,
  context: RouteContext
) {
  try {
    const auth = await requireEmailSuperAdmin(request);

    if (!auth.ok) {
      return authError(auth);
    }

    const { id } = await context.params;
    const body = await request.json();

    if (typeof body.is_active !== "boolean") {
      return NextResponse.json(
        { success: false, error: "is_active must be a boolean." },
        { status: 400 }
      );
    }

    const { data: existingTemplate, error: fetchError } =
      await supabaseServer
        .from("email_templates")
        .select("id, name, is_active")
        .eq("id", id)
        .single();

    if (fetchError || !existingTemplate) {
      return NextResponse.json(
        { success: false, error: "Template not found." },
        { status: 404 }
      );
    }

    const { data: template, error: updateError } =
      await supabaseServer
        .from("email_templates")
        .update({
          is_active: body.is_active,
          updated_by: auth.userId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .select()
        .single();

    if (updateError || !template) {
      console.error("Template status update error:", updateError);

      return NextResponse.json(
        { success: false, error: "Failed to update template status." },
        { status: 500 }
      );
    }

    // Audit log
    const { error: auditError } = await supabaseServer
      .from("email_audit_logs")
      .insert({
        admin_user_id: auth.userId,
        action: body.is_active
          ? "template_activated"
          : "template_deactivated",
        entity_type: "email_template",
        entity_id: id,
        details: {
          name: existingTemplate.name,
          previous_status: existingTemplate.is_active,
          new_status: body.is_active,
        },
      });

    if (auditError) {
      console.error("Template status audit error:", auditError);
    }

    return NextResponse.json({
      success: true,
      message: body.is_active
        ? "Template activated successfully."
        : "Template deactivated successfully.",
      template,
      audit_logged: !auditError,
    });
  } catch (error) {
    console.error("Template status update error:", error);

    return NextResponse.json(
      { success: false, error: "Failed to update template status." },
      { status: 500 }
    );
  }
}
