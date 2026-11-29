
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

function authError(auth: { ok: false; error: string; status: number }) {
  return NextResponse.json(
    { success: false, error: auth.error },
    { status: auth.status }
  );
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// GET: List email templates
export async function GET(request: NextRequest) {
  try {
    const auth = await requireEmailSuperAdmin(request);

    if (!auth.ok) {
      return authError(auth);
    }

    const includeInactive =
      request.nextUrl.searchParams.get("include_inactive") === "true";

    let query = supabaseServer
      .from("email_templates")
      .select("*")
      .order("created_at", { ascending: false });

    if (!includeInactive) {
      query = query.eq("is_active", true);
    }

    const { data: templates, error } = await query;

    if (error) {
      console.error("Fetch email templates error:", error);

      return NextResponse.json(
        { success: false, error: "Failed to fetch email templates." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      templates: templates ?? [],
      count: templates?.length ?? 0,
    });
  } catch (error) {
    console.error("Get email templates error:", error);

    return NextResponse.json(
      { success: false, error: "Failed to retrieve email templates." },
      { status: 500 }
    );
  }
}

// POST: Create a new email template
export async function POST(request: NextRequest) {
  try {
    const auth = await requireEmailSuperAdmin(request);

    if (!auth.ok) {
      return authError(auth);
    }

    const body = await request.json();

    // Validate name
    const name =
      typeof body.name === "string" ? body.name.trim() : "";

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
      typeof body.subject === "string" ? body.subject.trim() : "";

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
    const htmlContent = body.html_content;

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
      body.description === undefined || body.description === null
        ? null
        : body.description;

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
      body.preview_text === undefined || body.preview_text === null
        ? null
        : body.preview_text;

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

    // Validate Reply-To email
    const replyTo =
      body.reply_to === undefined || body.reply_to === null
        ? null
        : typeof body.reply_to === "string"
          ? body.reply_to.trim()
          : null;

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
      body.text_content === undefined || body.text_content === null
        ? null
        : body.text_content;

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
      typeof body.category === "string" && body.category.trim()
        ? body.category.trim()
        : "general";

    if (!allowedCategories.includes(category)) {
      return NextResponse.json(
        { success: false, error: "Invalid template category." },
        { status: 400 }
      );
    }

    // Validate active status
    const isActive =
      typeof body.is_active === "boolean" ? body.is_active : true;

    // Create template
       const { data: template, error: insertError } = await supabaseServer
      .from("email_templates")
      .insert({
        name,
        description,
        subject,
        preview_text: previewText,
        reply_to: replyTo,
        html_content: htmlContent,
        text_content: textContent,
        category,
        is_active: isActive,
        created_by: auth.userId,
        updated_by: auth.userId,
      })
      .select()
      .single();

    if (insertError || !template) {
      console.error("Create email template error:", insertError);

      return NextResponse.json(
        { success: false, error: "Failed to create email template." },
        { status: 500 }
      );
    }

    // Audit log
    const { error: auditError } = await supabaseServer
      .from("email_audit_logs")
      .insert({
        admin_user_id: auth.userId,
        action: "template_created",
        entity_type: "email_template",
        entity_id: template.id,
        details: {
          name,
          subject,
          category,
          is_active: isActive,
          reply_to: replyTo,
        },
      });

    if (auditError) {
      console.error("Template creation audit error:", auditError);
    }

    return NextResponse.json(
      {
        success: true,
        message: "Email template created successfully.",
        template,
        audit_logged: !auditError,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Create email template error:", error);

    return NextResponse.json(
      { success: false, error: "Failed to create email template." },
      { status: 500 }
    );
  }
}
