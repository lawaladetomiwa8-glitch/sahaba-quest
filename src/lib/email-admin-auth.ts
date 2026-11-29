import { NextRequest } from "next/server";
import { supabaseServer } from "@/lib/supabase-server";

export type EmailAdminAuthResult =
  | {
      ok: true;
      userId: string;
      email: string | null;
    }
  | {
      ok: false;
      error: string;
      status: number;
    };

export async function requireEmailSuperAdmin(
  request: NextRequest
): Promise<EmailAdminAuthResult> {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    return {
      ok: false,
      error: "Authentication required.",
      status: 401,
    };
  }

  const token = authorization.slice(7).trim();

  if (!token) {
    return {
      ok: false,
      error: "Authentication required.",
      status: 401,
    };
  }

  const {
    data: { user },
    error: authError,
  } = await supabaseServer.auth.getUser(token);

  if (authError || !user) {
    return {
      ok: false,
      error: "Your session is invalid or has expired.",
      status: 401,
    };
  }

  const { data: adminRecords, error: adminError } = await supabaseServer
    .from("admin_users")
    .select("id, user_id, role, is_active")
    .eq("user_id", user.id)
    .limit(2);

  if (adminError) {
    console.error("Email Center admin verification error:", adminError);

    return {
      ok: false,
      error: "Unable to verify administrator permissions.",
      status: 500,
    };
  }

  if (!adminRecords || adminRecords.length !== 1) {
    return {
      ok: false,
      error: "Super Admin access is required.",
      status: 403,
    };
  }

  const admin = adminRecords[0];

  if (admin.role !== "super_admin" || admin.is_active !== true) {
    return {
      ok: false,
      error: "Super Admin access is required.",
      status: 403,
    };
  }

  return {
    ok: true,
    userId: user.id,
    email: user.email ?? null,
  };
}
