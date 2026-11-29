import { NextRequest, NextResponse } from "next/server";
import { requireEmailSuperAdmin } from "@/lib/email-admin-auth";
import { supabaseServer } from "@/lib/supabase-server";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ id: string }>;
};


const RECIPIENT_STATUSES = [
  "pending",
  "processing",
  "sent",
  "delivered",
  "opened",
  "clicked",
  "bounced",
  "complained",
  "failed",
  "skipped",
] as const;


export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await requireEmailSuperAdmin(request);

  if (!auth.ok) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  const { id } = await context.params;

  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json(
      { success: false, error: "Invalid campaign ID." },
      { status: 400 }
    );
  }


  const { data: campaign, error: campaignError } = await supabaseServer
    .from("email_campaigns")
    .select(
      "id, name, subject, status, audience_type, recipient_snapshot_status, total_recipients, sent_count, failed_count, skipped_count, started_at, completed_at, updated_at"
    )
    .eq("id", id)
    .maybeSingle();


  if (campaignError) {
    console.error("Campaign monitoring campaign query error:", campaignError);
    return NextResponse.json(
      { success: false, error: "Unable to load campaign information." },
      { status: 500 }
    );
  }


  if (!campaign) {
    return NextResponse.json(
      { success: false, error: "Campaign not found." },
      { status: 404 }
    );
  }


  const countResults = await Promise.all(
    RECIPIENT_STATUSES.map(async (status) => {
      const { count, error } = await supabaseServer
        .from("email_campaign_recipients")
        .select("id", { count: "exact", head: true })
        .eq("campaign_id", id)
        .eq("status", status);

      return { status, count: count ?? 0, error };
    })
  );


  const countError = countResults.find((result) => result.error);

  if (countError) {
    console.error("Campaign monitoring recipient count error:", countError.error);
    return NextResponse.json(
      { success: false, error: "Unable to load recipient status counts." },
      { status: 500 }
    );
  }


  const counts = Object.fromEntries(
    countResults.map((result) => [result.status, result.count])
  ) as Record<(typeof RECIPIENT_STATUSES)[number], number>;


  const { data: recentRecipients, error: recentError } = await supabaseServer
    .from("email_campaign_recipients")
    .select(
      "id, email, recipient_name, status, attempts, last_error, resend_id, sent_at, delivered_at, opened_at, clicked_at, updated_at"
    )
    .eq("campaign_id", id)
    .order("updated_at", { ascending: false })
    .limit(50);


  if (recentError) {
    console.error("Campaign monitoring recent recipients query error:", recentError);
    return NextResponse.json(
      { success: false, error: "Unable to load recent recipient activity." },
      { status: 500 }
    );
  }


  const totalFromStatuses = RECIPIENT_STATUSES.reduce(
    (total, status) => total + counts[status],
    0
  );


  return NextResponse.json({
    success: true,
    campaign,
    counts,
    total_from_statuses: totalFromStatuses,
    recent_recipients: recentRecipients ?? [],
    generated_at: new Date().toISOString(),
    message: "Monitoring data only. No emails were sent or retried.",
  });
}
