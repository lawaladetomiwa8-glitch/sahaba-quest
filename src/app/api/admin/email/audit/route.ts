
import { NextRequest, NextResponse } from "next/server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { supabaseServer } from "@/lib/supabase-server";

export const runtime = "nodejs";

function authError(auth: { ok: false; error: string; status: number }) {
  return NextResponse.json(
    { success: false, error: auth.error },
    { status: auth.status }
  );
}

// GET: Read email audit logs with filters and pagination
export async function GET(request: NextRequest) {
  try {
    const auth = await requireEmailSuperAdmin(request);

    if (!auth.ok) {
      return authError(auth);
    }

    const searchParams = request.nextUrl.searchParams;

    const action = searchParams.get("action")?.trim() || "";
    const entityType = searchParams.get("entity_type")?.trim() || "";
    const entityId = searchParams.get("entity_id")?.trim() || "";

    const requestedLimit = Number(searchParams.get("limit") ?? 50);
    const requestedOffset = Number(searchParams.get("offset") ?? 0);

    const limit = Number.isInteger(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 100)
      : 50;

    const offset = Number.isInteger(requestedOffset)
      ? Math.max(requestedOffset, 0)
      : 0;

    let query = supabaseServer
      .from("email_audit_logs")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false });

    if (action) {
      query = query.eq("action", action);
    }

    if (entityType) {
      query = query.eq("entity_type", entityType);
    }

    if (entityId) {
      query = query.eq("entity_id", entityId);
    }

    query = query.range(offset, offset + limit - 1);

    const { data: logs, error, count } = await query;

    if (error) {
      console.error("Fetch email audit logs error:", error);

      return NextResponse.json(
        { success: false, error: "Failed to fetch audit logs." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      logs: logs ?? [],
      pagination: {
        total: count ?? 0,
        limit,
        offset,
        has_more: (count ?? 0) > offset + (logs?.length ?? 0),
      },
      filters: {
        action: action || null,
        entity_type: entityType || null,
        entity_id: entityId || null,
      },
    });
  } catch (error) {
    console.error("Email audit API error:", error);

    return NextResponse.json(
      { success: false, error: "Failed to retrieve audit logs." },
      { status: 500 }
    );
  }
}
