
"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type CampaignAudience = "all" | "free" | "individual" | "family" | "school" | "custom";
type CampaignStatus =
  | "draft"
  | "scheduled"
  | "sending"
  | "sent"
  | "paused"
  | "cancelled";

type Campaign = {
  id: string;
  name: string;
  subject: string;
  preview_text?: string | null;
  html_content?: string;
  text_content?: string | null;
  reply_to?: string | null;
  audience_type: CampaignAudience;
  audience_config?: Record<string, unknown> | null;
  status: CampaignStatus;
  created_at: string;
  updated_at?: string;
  sent_count?: number;
  delivered_count?: number;
  opened_count?: number;
  clicked_count?: number;
  failed_count?: number;
  recipient_snapshot_status?: "pending" | "initializing" | "ready" | "failed";
  total_recipients?: number;
  skipped_count?: number;
};

type CampaignMonitorRecipient = {
  id: string;
  email: string;
  recipient_name?: string | null;
  status: string;
  attempts?: number | null;
  last_error?: string | null;
  resend_id?: string | null;
  sent_at?: string | null;
  delivered_at?: string | null;
  opened_at?: string | null;
  clicked_at?: string | null;
  updated_at?: string | null;
};

type CampaignMonitorResponse = {
  success?: boolean;
  error?: string;
  message?: string;
  campaign?: {
    id: string;
    name: string;
    subject: string;
    status: CampaignStatus;
    audience_type: string;
    recipient_snapshot_status?: string;
    total_recipients?: number | null;
    sent_count?: number | null;
    failed_count?: number | null;
    skipped_count?: number | null;
    started_at?: string | null;
    completed_at?: string | null;
    updated_at?: string | null;
  };
  counts?: Record<string, number>;
  total_from_statuses?: number;
  recent_recipients?: CampaignMonitorRecipient[];
  generated_at?: string;
};


type CampaignPreviewResponse = {
  success?: boolean;
  error?: string;
  message?: string;
  campaign?: { id: string; name: string; subject: string; audience_type: string; status: string };
  preview?: { total_recipients: number; breakdown: Record<string, number>; excluded: Record<string, number> };
};

type ApiResponse = {
  success?: boolean;
  data?:
    | Campaign
    | Campaign[]
    | { campaign?: Campaign; campaigns?: Campaign[] };
  campaign?: Campaign;
  campaigns?: Campaign[];
  error?: string;
  message?: string;
  resend_id?: string | null;
};

const audienceLabels: Record<CampaignAudience, string> = {
  all: "All Accounts",
  free: "Free Accounts",
  individual: "Individual Plus",
  family: "Family Accounts",
  school: "Schools & Madrasas",
  custom: "Custom Audience",
};

const statusLabels: Record<CampaignStatus, string> = {
  draft: "Draft",
  scheduled: "Scheduled",
  sending: "Sending",
  sent: "Sent",
  paused: "Paused",
  cancelled: "Cancelled",
};

const emptyForm = {
  name: "",
  subject: "",
  preview_text: "",
  html_content: "",
  text_content: "",
  reply_to: "",
  audience_type: "all" as CampaignAudience,
};

function campaignsFrom(result: ApiResponse): Campaign[] {
  if (Array.isArray(result.campaigns)) {
    return result.campaigns;
  }

  if (Array.isArray(result.data)) {
    return result.data;
  }

  if (result.data && !Array.isArray(result.data)) {
    if ("campaigns" in result.data && Array.isArray(result.data.campaigns)) {
      return result.data.campaigns;
    }
  }

  return [];
}


function campaignFrom(result: ApiResponse): Campaign | null {
  if (result.campaign) {
    return result.campaign;
  }

  if (result.data && !Array.isArray(result.data)) {
    if ("campaign" in result.data && result.data.campaign) {
      return result.data.campaign;
    }

    if ("id" in result.data) {
      return result.data as Campaign;
    }
  }

  return null;
}


function fmtDate(value?: string | null) {
  if (!value) return "—";

  const d = new Date(value);

  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString();
}

function statusCss(status: CampaignStatus): React.CSSProperties {
  if (status === "sent") {
    return {
      color: "#15803d",
      background: "rgba(21,128,61,.10)",
    };
  }

  if (status === "scheduled" || status === "sending") {
    return {
      color: "#b45309",
      background: "rgba(180,83,9,.10)",
    };
  }

  if (status === "cancelled") {
    return {
      color: "#b91c1c",
      background: "rgba(185,28,28,.08)",
    };
  }

  return {
    color: "var(--muted)",
    background: "var(--primary-light)",
  };
}

export default function CampaignManager() {
  const [items, setItems] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [editor, setEditor] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);

  // Audience preview state
  const [previewCampaign, setPreviewCampaign] = useState<Campaign | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [previewData, setPreviewData] = useState<CampaignPreviewResponse | null>(null);

  // Campaign monitoring state (read-only)
  const [monitorCampaign, setMonitorCampaign] = useState<Campaign | null>(null);
  const [monitorLoading, setMonitorLoading] = useState(false);
  const [monitorError, setMonitorError] = useState("");
  const [monitorData, setMonitorData] = useState<CampaignMonitorResponse | null>(null);

  // Test email state
  const [testCampaign, setTestCampaign] = useState<Campaign | null>(null);
  const [testRecipient, setTestRecipient] = useState("");
  const [testSending, setTestSending] = useState(false);
  const [testError, setTestError] = useState("");
  const [testMessage, setTestMessage] = useState("");

  // Campaign sending controls (deliberately limited to 10 recipients per action)
  const [campaignActionId, setCampaignActionId] = useState<string | null>(null);
  const [campaignActionError, setCampaignActionError] = useState("");
  const [campaignActionMessage, setCampaignActionMessage] = useState("");

  const authHeaders = useCallback(async () => {
    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();

    if (sessionError || !session?.access_token) {
      throw new Error("Your session has expired. Please sign in again.");
    }

    return {
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const headers = await authHeaders();

      const res = await fetch("/api/admin/email/campaigns", {
        headers,
        cache: "no-store",
      });

      const json: ApiResponse = await res.json();

      if (!res.ok || json.success === false) {
        throw new Error(json.error || "Could not load campaign list.");
      }

      setItems(campaignsFrom(json));
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Campaign loading failed."
      );
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    load();
  }, [load]);

  const create = () => {
    setEditId(null);
    setForm(emptyForm);
    setError("");
    setMessage("");
    setEditor(true);
  };

  const edit = async (campaign: Campaign) => {
    if (campaign.status !== "draft") {
      setError("Only draft campaigns can be edited.");
      return;
    }

    setSaving(true);
    setError("");
    setMessage("");

    try {
      const headers = await authHeaders();

      const res = await fetch(
        `/api/admin/email/campaigns/${encodeURIComponent(campaign.id)}`,
        {
          headers,
          cache: "no-store",
        }
      );

      const json: ApiResponse = await res.json();

      if (!res.ok || json.success === false) {
        throw new Error(json.error || "Unable to retrieve draft.");
      }

      const full = campaignFrom(json) ?? campaign;

      if (full.status !== "draft") {
        throw new Error("This campaign is no longer a draft.");
      }

      setEditId(full.id);

      setForm({
        name: full.name ?? "",
        subject: full.subject ?? "",
        preview_text: full.preview_text ?? "",
        html_content: full.html_content ?? "",
        text_content: full.text_content ?? "",
        reply_to: full.reply_to ?? "",
        audience_type: full.audience_type ?? "all",
      });

      setEditor(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to open draft.");
    } finally {
      setSaving(false);
    }
  };

  const openAudiencePreview = async (campaign: Campaign) => {
    setPreviewCampaign(campaign);
    setPreviewLoading(true);
    setPreviewError("");
    setPreviewData(null);

    try {
      const headers = await authHeaders();
      const res = await fetch(`/api/admin/email/campaigns/${encodeURIComponent(campaign.id)}/preview`, {
        headers,
        cache: "no-store",
      });
      const json: CampaignPreviewResponse = await res.json();
      if (!res.ok || json.success === false) {
        throw new Error(json.error || "Unable to preview campaign audience.");
      }
      setPreviewData(json);
    } catch (e) {
      setPreviewError(e instanceof Error ? e.message : "Audience preview failed.");
    } finally {
      setPreviewLoading(false);
    }
  };


  const closeAudiencePreview = () => {
    if (previewLoading) return;
    setPreviewCampaign(null);
    setPreviewData(null);
    setPreviewError("");
  };


  const openMonitor = async (campaign: Campaign) => {
    setMonitorCampaign(campaign);
    setMonitorLoading(true);
    setMonitorError("");
    setMonitorData(null);

    try {
      const headers = await authHeaders();
      const res = await fetch(`/api/admin/email/campaigns/${encodeURIComponent(campaign.id)}/monitor`, {
        headers,
        cache: "no-store",
      });
      const json: CampaignMonitorResponse = await res.json();
      if (!res.ok || json.success === false) {
        throw new Error(json.error || "Unable to load campaign monitoring data.");
      }
      setMonitorData(json);
    } catch (e) {
      setMonitorError(e instanceof Error ? e.message : "Campaign monitoring failed.");
    } finally {
      setMonitorLoading(false);
    }
  };


  const refreshMonitor = async () => {
    if (!monitorCampaign) return;
    await openMonitor(monitorCampaign);
    await load();
  };


  const closeMonitor = () => {
    if (monitorLoading) return;
    setMonitorCampaign(null);
    setMonitorData(null);
    setMonitorError("");
  };


  const openTestEmail = (campaign: Campaign) => {
    setTestCampaign(campaign);
    setTestRecipient("");
    setTestError("");
    setTestMessage("");
  };

  const closeTestEmail = () => {
    if (testSending) return;

    setTestCampaign(null);
    setTestRecipient("");
    setTestError("");
    setTestMessage("");
  };

  const sendTestEmail = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTestError("");
    setTestMessage("");

    if (!testCampaign) return;

    const recipient = testRecipient.trim();

    if (!recipient) {
      setTestError("Enter an email address to receive the test email.");
      return;
    }

    setTestSending(true);

    try {
      const headers = await authHeaders();

      const res = await fetch(
        `/api/admin/email/campaigns/${encodeURIComponent(
          testCampaign.id
        )}/test-send`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ recipient }),
        }
      );

      const json: ApiResponse = await res.json();

      if (!res.ok || json.success === false) {
        throw new Error(json.error || "Test email failed to send.");
      }

      setTestMessage(
        json.message || "Test email sent successfully. Check the recipient inbox."
      );
    } catch (e) {
      setTestError(
        e instanceof Error ? e.message : "Unable to send test email."
      );
    } finally {
      setTestSending(false);
    }
  };

  const runCampaignAction = async (campaign: Campaign, mode: "initialize" | "process") => {
    setCampaignActionError("");
    setCampaignActionMessage("");

    if (mode === "process") {
      const confirmed = window.confirm(`SEND NEXT BATCH\n\nCampaign: ${campaign.name}\nMaximum recipients in this action: 10\n\nEmails may be sent immediately. Continue?`);
      if (!confirmed) return;
    }

    setCampaignActionId(campaign.id);
    try {
      const headers = await authHeaders();
      let requestBody: Record<string, unknown> = { mode: "process", batch_size: 10 };

      if (mode === "initialize") {
        // Fetch a fresh audience preview before the final initialization confirmation.
        const previewRes = await fetch(`/api/admin/email/campaigns/${encodeURIComponent(campaign.id)}/preview`, {
          headers,
          cache: "no-store",
        });
        const previewJson: CampaignPreviewResponse = await previewRes.json();
        if (!previewRes.ok || previewJson.success === false || !previewJson.preview) {
          throw new Error(previewJson.error || "Could not verify the campaign recipient count. Initialization is blocked.");
        }

        const recipientCount = previewJson.preview.total_recipients;
        if (!Number.isFinite(recipientCount) || recipientCount <= 0) {
          throw new Error("Campaign initialization blocked: the preview returned no eligible recipients.");
        }
        if (recipientCount > 1000) {
          throw new Error(`Campaign initialization blocked: ${recipientCount.toLocaleString()} recipients exceeds the hard limit of 1,000. Split the audience into smaller campaigns.`);
        }

        const firstConfirm = window.confirm(
          `RECIPIENT REVIEW\n\nCampaign: ${campaign.name}\nAudience: ${audienceLabels[campaign.audience_type] ?? campaign.audience_type}\nRecipients: ${recipientCount.toLocaleString()}\n\nPreparing freezes this audience but sends no emails yet. Continue?`
        );
        if (!firstConfirm) return;

        if (recipientCount > 100) {
          const requiredPhrase = `CONFIRM ${recipientCount}`;
          const typed = window.prompt(
            `HIGH-VOLUME CAMPAIGN\n\nThis campaign contains ${recipientCount.toLocaleString()} recipients. To continue, type exactly:\n${requiredPhrase}`
          );
          if (typed !== requiredPhrase) {
            setCampaignActionMessage("Initialization cancelled. The confirmation phrase did not match.");
            return;
          }
        }
        requestBody = { mode: "initialize", confirm_recipient_count: recipientCount };
      }

      const res = await fetch(`/api/admin/email/campaigns/${encodeURIComponent(campaign.id)}/send`, {
        method: "POST",
        headers,
        body: JSON.stringify(requestBody),
      });
      const json: ApiResponse = await res.json();
      if (!res.ok || json.success === false) {
        throw new Error(json.error || json.message || (mode === "initialize" ? "Campaign preparation failed." : "Batch sending failed."));
      }
      setCampaignActionMessage(json.message || (mode === "initialize" ? "Recipient snapshot prepared." : "Batch processing request completed."));
      await load();
    } catch (e) {
      setCampaignActionError(e instanceof Error ? e.message : "Campaign action failed.");
    } finally {
      setCampaignActionId(null);
    }
  };

  const runPauseResumeAction = async (campaign: Campaign, mode: "pause" | "resume") => {
    setCampaignActionError("");
    setCampaignActionMessage("");
    const promptText = mode === "pause"
      ? `Pause "${campaign.name}"? An email already in-flight may finish, but the next recipient should not be started.`
      : `Resume "${campaign.name}"? Uncertain recipient outcomes must be resolved before resuming.`;
    if (!window.confirm(promptText)) return;
    setCampaignActionId(campaign.id);
    try {
      const headers = await authHeaders();
      const res = await fetch(`/api/admin/email/campaigns/${encodeURIComponent(campaign.id)}/send`, {
        method: "POST", headers, body: JSON.stringify({ mode }),
      });
      const json: ApiResponse = await res.json();
      if (!res.ok || json.success === false) throw new Error(json.error || json.message || `Campaign ${mode} failed.`);
      setCampaignActionMessage(json.message || `Campaign ${mode} successful.`);
      await load();
    } catch (e) {
      setCampaignActionError(e instanceof Error ? e.message : `Campaign ${mode} failed.`);
    } finally {
      setCampaignActionId(null);
    }
  };


  const runInterruptedBatchRecovery = async (campaign: Campaign) => {
    setCampaignActionError("");
    setCampaignActionMessage("");
    const confirmed = window.confirm(
      `INTERRUPTED BATCH RECOVERY\n\nCampaign: ${campaign.name}\n\nThis will mark processing recipients older than 15 minutes as UNCERTAIN. It will NOT resend them because the provider may already have accepted the email. The campaign must remain paused. Continue?`
    );
    if (!confirmed) return;
    setCampaignActionId(campaign.id);
    try {
      const headers = await authHeaders();
      const res = await fetch(`/api/admin/email/campaigns/${encodeURIComponent(campaign.id)}/send`, {
        method: "POST",
        headers,
        body: JSON.stringify({ mode: "recover" }),
      });
      const json: ApiResponse = await res.json();
      if (!res.ok || json.success === false) throw new Error(json.error || json.message || "Interrupted batch recovery failed.");
      setCampaignActionMessage(json.message || "Recovery review completed. No emails were resent.");
      await load();
    } catch (e) {
      setCampaignActionError(e instanceof Error ? e.message : "Interrupted batch recovery failed.");
    } finally {
      setCampaignActionId(null);
    }
  };

  const deleteCampaign = async (campaign: Campaign) => {
    if (campaign.status === "sending" || campaign.status === "paused") {
      setError("Sending or paused campaigns cannot be deleted.");
      return;
    }

    const confirmed = window.confirm(
      `PERMANENT DELETION\n\n` +
        `Campaign: "${campaign.name}"\n\n` +
        `This will permanently delete the campaign and all its recipient records and history.\n\n` +
        `This action cannot be undone. Continue?`
    );

    if (!confirmed) return;

    setError("");
    setMessage("");
    setCampaignActionError("");
    setCampaignActionMessage("");
    setCampaignActionId(campaign.id);

    try {
      const headers = await authHeaders();

      const res = await fetch(
        `/api/admin/email/campaigns/${encodeURIComponent(campaign.id)}/delete`,
        {
          method: "DELETE",
          headers,
        }
      );

      const json: ApiResponse = await res.json();

      if (!res.ok || json.success === false) {
        throw new Error(json.error || "Campaign deletion failed.");
      }

      setMessage(json.message || "Campaign deleted successfully.");

      // Close any modal belonging to the deleted campaign
      if (previewCampaign?.id === campaign.id) {
        setPreviewCampaign(null);
        setPreviewData(null);
      }

      if (monitorCampaign?.id === campaign.id) {
        setMonitorCampaign(null);
        setMonitorData(null);
      }

      if (testCampaign?.id === campaign.id) {
        setTestCampaign(null);
        setTestRecipient("");
      }

      await load();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Unable to delete campaign."
      );
    } finally {
      setCampaignActionId(null);
    }
  };



  const updateField = (key: keyof typeof emptyForm, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setMessage("");

    if (
      !form.name.trim() ||
      !form.subject.trim() ||
      !form.html_content.trim()
    ) {
      setError("Campaign name, subject, and HTML content are required.");
      return;
    }

    setSaving(true);

    try {
      const headers = await authHeaders();

      const payload = {
        name: form.name.trim(),
        subject: form.subject.trim(),
        preview_text: form.preview_text.trim() || null,
        html_content: form.html_content,
        text_content: form.text_content.trim() || null,
        reply_to: form.reply_to.trim() || null,
        audience_type: form.audience_type,
        audience_config: {},
      };

      const res = await fetch(
        editId
          ? `/api/admin/email/campaigns/${encodeURIComponent(editId)}`
          : "/api/admin/email/campaigns",
        {
          method: editId ? "PUT" : "POST",
          headers,
          body: JSON.stringify(payload),
        }
      );

      const json: ApiResponse = await res.json();

      if (!res.ok || json.success === false) {
        throw new Error(json.error || "Draft save failed.");
      }

      setEditor(false);
      setMessage(editId ? "Draft updated." : "Draft created.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save draft.");
    } finally {
      setSaving(false);
    }
  };

  const field: React.CSSProperties = {
    width: "100%",
    boxSizing: "border-box",
    marginTop: 7,
    padding: "11px 12px",
    border: "1px solid var(--border)",
    borderRadius: 9,
    background: "var(--background)",
    color: "var(--foreground)",
    fontSize: 14,
  };

  const drafts = items.filter((c) => c.status === "draft").length;
  const sent = items.filter((c) => c.status === "sent").length;

  return (
    <section style={{ marginBottom: 32 }}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 16,
          flexWrap: "wrap",
          marginBottom: 18,
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 21, fontWeight: 900 }}>
            Campaign Management
          </h2>
          <p className="sq-subtitle" style={{ marginTop: 7 }}>
            Create, manage, and test campaign drafts.
          </p>
        </div>

        <button
          type="button"
          className="sq-button-primary"
          onClick={create}
        >
          + Create Campaign
        </button>
      </header>

      {error && (
        <div
          style={{
            padding: 14,
            marginBottom: 16,
            borderRadius: 10,
            border: "1px solid #dc2626",
            background: "rgba(220,38,38,.06)",
            color: "#dc2626",
          }}
        >
          {error}
        </div>
      )}

      {message && (
        <div
          style={{
            padding: 14,
            marginBottom: 16,
            borderRadius: 10,
            border: "1px solid #16a34a",
            background: "rgba(22,163,74,.07)",
            color: "#15803d",
            fontWeight: 700,
          }}
        >
          {message}
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit,minmax(160px,1fr))",
          gap: 12,
          marginBottom: 18,
        }}
      >
        {[
          { label: "Total Campaigns", n: items.length },
          { label: "Drafts", n: drafts },
          { label: "Sent Campaigns", n: sent },
        ].map((stat) => (
          <div
            key={stat.label}
            className="sq-card"
            style={{ padding: 20 }}
          >
            <div
              style={{
                fontSize: 12,
                color: "var(--muted)",
                fontWeight: 800,
              }}
            >
              {stat.label}
            </div>
            <div style={{ fontSize: 28, fontWeight: 900, marginTop: 8 }}>
              {stat.n}
            </div>
          </div>
        ))}
      </div>

      <div className="sq-card" style={{ padding: 20 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
            marginBottom: 16,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 900 }}>
            Campaigns
          </h3>

          <button
            type="button"
            className="sq-button-secondary"
            onClick={load}
            disabled={loading}
          >
            {loading ? "Refreshing…" : "Refresh Campaigns"}
          </button>
        </div>

        {loading ? (
          <div
            style={{
              textAlign: "center",
              padding: 24,
              color: "var(--muted)",
            }}
          >
            Loading campaigns…
          </div>
        ) : items.length === 0 ? (
          <div
            style={{
              padding: 28,
              textAlign: "center",
              border: "1px dashed var(--border)",
              borderRadius: 10,
            }}
          >
            <p style={{ margin: "0 0 12px", fontWeight: 800 }}>
              No campaigns yet
            </p>
            <p className="sq-subtitle" style={{ margin: "0 0 16px" }}>
              Create your first campaign draft.
            </p>
            <button
              type="button"
              className="sq-button-primary"
              onClick={create}
            >
              Create Draft
            </button>
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                minWidth: 850,
              }}
            >
              <thead>
                <tr>
                  {[
                    "Campaign",
                    "Audience",
                    "Status",
                    "Created",
                    "Sent",
                    "Delivered",
                    "Actions",
                  ].map((h) => (
                    <th
                      key={h}
                      style={{
                        textAlign: "left",
                        padding: "11px 9px",
                        fontSize: 11,
                        color: "var(--muted)",
                        textTransform: "uppercase",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {items.map((c) => (
                  <tr key={c.id}>
                    <td
                      style={{
                        padding: "12px 9px",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      <div style={{ fontWeight: 800 }}>{c.name}</div>
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--muted)",
                          marginTop: 4,
                        }}
                      >
                        {c.subject}
                      </div>
                    </td>

                    <td
                      style={{
                        padding: "12px 9px",
                        borderBottom: "1px solid var(--border)",
                        fontSize: 13,
                      }}
                    >
                      {audienceLabels[c.audience_type] ?? c.audience_type}
                    </td>

                    <td
                      style={{
                        padding: "12px 9px",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      <span
                        style={{
                          display: "inline-block",
                          padding: "5px 9px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 900,
                          ...statusCss(c.status),
                        }}
                      >
                        {statusLabels[c.status] ?? c.status}
                      </span>
                    </td>

                    <td
                      style={{
                        padding: "12px 9px",
                        borderBottom: "1px solid var(--border)",
                        fontSize: 12,
                        whiteSpace: "nowrap",
                      }}
                    >
                      {fmtDate(c.created_at)}
                    </td>

                    <td
                      style={{
                        padding: "12px 9px",
                        borderBottom: "1px solid var(--border)",
                        fontSize: 13,
                      }}
                    >
                      {(c.sent_count ?? 0).toLocaleString()}
                    </td>

                    <td
                      style={{
                        padding: "12px 9px",
                        borderBottom: "1px solid var(--border)",
                        fontSize: 13,
                      }}
                    >
                      {(c.delivered_count ?? 0).toLocaleString()}
                    </td>

                    <td
                      style={{
                        padding: "12px 9px",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      {c.status === "draft" ? (
                        <div
                          style={{
                            display: "flex",
                            gap: 7,
                            flexWrap: "wrap",
                          }}
                        >
                          <button
                            type="button"
                            className="sq-button-secondary"
                            onClick={() => openMonitor(c)}
                            disabled={monitorLoading}
                          >
                            Monitor
                          </button>
                          <button
                            type="button"
                            className="sq-button-secondary"
                            onClick={() => openAudiencePreview(c)}
                            disabled={saving || testSending || previewLoading}
                          >
                            Preview Audience
                          </button>

                          <button
                            type="button"
                            className="sq-button-secondary"
                            onClick={() => runCampaignAction(c, "initialize")}
                            disabled={saving || testSending || previewLoading || campaignActionId !== null}
                          >
                            {campaignActionId === c.id ? "Preparing…" : "Prepare Campaign"}
                          </button>

                          <button
                            type="button"
                            className="sq-button-secondary"
                            onClick={() => edit(c)}
                            disabled={saving || testSending}
                          >
                            Edit Draft
                          </button>

                          <button
                            type="button"
                            className="sq-button-primary"
                            onClick={() => openTestEmail(c)}
                            disabled={saving || testSending}
                          >
                            Test Email
                          </button>

                          <button
                            type="button"
                            className="sq-button-secondary"
                            onClick={() => deleteCampaign(c)}
                            disabled={campaignActionId !== null}
                            style={{
                              color: "#dc2626",
                              borderColor: "rgba(220,38,38,.35)",
                            }}
                          >
                            {campaignActionId === c.id ? "Deleting…" : "Delete Campaign"}
                          </button>
                        </div>
                      ) : c.status === "sending" ? (
                        <div style={{ display: "flex", gap: 7, flexWrap: "wrap", alignItems: "center" }}>
                          <span style={{ fontSize: 12, color: "var(--muted)" }}>Sending · batch size 10</span>
                          <button type="button" className="sq-button-secondary" onClick={() => openMonitor(c)} disabled={monitorLoading}>
                            Monitor
                          </button>
                          <button
                            type="button"
                            className="sq-button-secondary"
                            onClick={() => runPauseResumeAction(c, "pause")}
                            disabled={campaignActionId !== null || saving || testSending}
                          >
                            {campaignActionId === c.id ? "Pausing…" : "Pause Campaign"}
                          </button>
                          <button
                            type="button"
                            className="sq-button-primary"
                            onClick={() => runCampaignAction(c, "process")}
                            disabled={campaignActionId !== null || saving || testSending}
                          >
                            {campaignActionId === c.id ? "Processing…" : "Send Next Batch (10)"}
                          </button>
                        </div>
                      ) : c.status === "paused" ? (
                        <div style={{ display: "flex", gap: 7, alignItems: "center", flexWrap: "wrap" }}>
                          <button type="button" className="sq-button-secondary" onClick={() => openMonitor(c)} disabled={monitorLoading}>Monitor</button>
                          <button type="button" className="sq-button-secondary" onClick={() => runInterruptedBatchRecovery(c)} disabled={campaignActionId !== null || saving || testSending}>{campaignActionId === c.id ? "Recovering…" : "Recover Interrupted Batch"}</button>
                          <button type="button" className="sq-button-primary" onClick={() => runPauseResumeAction(c, "resume")} disabled={campaignActionId !== null || saving || testSending}>
                            {campaignActionId === c.id ? "Resuming…" : "Resume Campaign"}
                          </button>
                          <span style={{ fontSize: 12, color: "var(--muted)" }}>Paused · resolve uncertain outcomes before resuming</span>
                        </div>
                      ) : (
                        <div style={{ display: "flex", gap: 7, alignItems: "center", flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className="sq-button-secondary"
                            onClick={() => openMonitor(c)}
                            disabled={monitorLoading}
                          >
                            Monitor
                          </button>
                          <span style={{ fontSize: 12, color: "var(--muted)" }}>Read-only</span>

                          {(c.status === "sent" || c.status === "cancelled") && (
                            <button
                              type="button"
                              className="sq-button-secondary"
                              onClick={() => deleteCampaign(c)}
                              disabled={campaignActionId !== null}
                              style={{
                                color: "#dc2626",
                                borderColor: "rgba(220,38,38,.35)",
                              }}
                            >
                              {campaignActionId === c.id ? "Deleting…" : "Delete Campaign"}
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {(campaignActionError || campaignActionMessage) && (
        <div
          role={campaignActionError ? "alert" : "status"}
          style={{ margin: "0 0 16px", padding: 12, borderRadius: 10, border: campaignActionError ? "1px solid #dc2626" : "1px solid var(--border)", color: campaignActionError ? "#dc2626" : "var(--foreground)", background: campaignActionError ? "rgba(220,38,38,.06)" : "var(--primary-light)" }}
        >
          {campaignActionError || campaignActionMessage}
          <button type="button" className="sq-button-secondary" style={{ marginLeft: 10 }} onClick={() => { setCampaignActionError(""); setCampaignActionMessage(""); }}>Dismiss</button>
        </div>
      )}


      {/* Campaign Monitoring Modal — read-only */}
      {monitorCampaign && (
        <div role="dialog" aria-modal="true" aria-labelledby="campaign-monitor-title" style={{ position: "fixed", inset: 0, zIndex: 1250, background: "rgba(0,0,0,.68)", display: "flex", justifyContent: "center", alignItems: "center", padding: 12 }}>
          <div style={{ width: "min(1000px,100%)", maxHeight: "94vh", overflowY: "auto", background: "var(--background)", color: "var(--foreground)", border: "1px solid var(--border)", borderRadius: 16, padding: 22, boxShadow: "0 24px 70px rgba(0,0,0,.28)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap", marginBottom: 16 }}>
              <div>
                <h2 id="campaign-monitor-title" style={{ margin: 0, fontSize: 21, fontWeight: 900 }}>Campaign Monitoring</h2>
                <p className="sq-subtitle" style={{ margin: "6px 0 0" }}>Read-only status view. This panel never sends or retries emails.</p>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="sq-button-secondary" onClick={refreshMonitor} disabled={monitorLoading}>{monitorLoading ? "Refreshing…" : "Refresh"}</button>
                <button type="button" className="sq-button-secondary" onClick={closeMonitor} disabled={monitorLoading}>Close</button>
              </div>
            </div>

            <div style={{ borderRadius: 10, padding: 14, background: "var(--primary-light)", marginBottom: 16 }}>
              <div style={{ fontWeight: 900 }}>{monitorCampaign.name}</div>
              <div style={{ fontSize: 13, marginTop: 4 }}>Subject: {monitorCampaign.subject}</div>
              <div style={{ fontSize: 12, marginTop: 8, color: "var(--muted)" }}>Campaign status: <strong>{monitorData?.campaign?.status ?? monitorCampaign.status}</strong> · Snapshot: <strong>{monitorData?.campaign?.recipient_snapshot_status ?? monitorCampaign.recipient_snapshot_status ?? "unknown"}</strong></div>
            </div>

            {monitorLoading ? (
              <div style={{ padding: 30, textAlign: "center", color: "var(--muted)" }}>Loading monitoring data…</div>
            ) : monitorError ? (
              <div role="alert" style={{ padding: 14, borderRadius: 10, border: "1px solid #dc2626", color: "#dc2626", background: "rgba(220,38,38,.06)" }}>{monitorError}</div>
            ) : monitorData?.counts ? (() => {
              const counts = monitorData.counts ?? {};
              const pending = Number(counts.pending ?? 0);
              const processing = Number(counts.processing ?? 0);
              const acceptedOrEngaged = Number(counts.sent ?? 0) + Number(counts.delivered ?? 0) + Number(counts.opened ?? 0) + Number(counts.clicked ?? 0);
              const failed = Number(counts.failed ?? 0) + Number(counts.bounced ?? 0) + Number(counts.complained ?? 0);
              const skipped = Number(counts.skipped ?? 0);
              const total = Number(monitorData.total_from_statuses ?? 0);
              const terminal = acceptedOrEngaged + failed + skipped;
              const percent = total > 0 ? Math.min(100, Math.round((terminal / total) * 100)) : 0;
              const statItems = [
                { label: "Recipients", value: total },
                { label: "Sent / Engaged", value: acceptedOrEngaged },
                { label: "Pending", value: pending },
                { label: "Processing", value: processing },
                { label: "Failed / Bounced", value: failed },
                { label: "Skipped", value: skipped },
              ];
              return (
                <>
                  <div style={{ border: "1px solid var(--border)", borderRadius: 12, padding: 16, marginBottom: 16 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 8 }}>
                      <strong>Recipient progress</strong><strong>{percent}%</strong>
                    </div>
                    <div style={{ height: 12, background: "var(--primary-light)", borderRadius: 999, overflow: "hidden" }}>
                      <div style={{ height: "100%", width: `${percent}%`, background: "#16a34a", transition: "width .2s ease" }} />
                    </div>
                    <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>{terminal.toLocaleString()} of {total.toLocaleString()} recipients in a terminal state</div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 9, marginBottom: 18 }}>
                    {statItems.map((stat) => (
                      <div key={stat.label} style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 13 }}>
                        <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 800 }}>{stat.label}</div>
                        <div style={{ fontSize: 23, fontWeight: 900, marginTop: 5 }}>{stat.value.toLocaleString()}</div>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(115px,1fr))", gap: 8, marginBottom: 18 }}>
                    {(["sent", "delivered", "opened", "clicked", "bounced", "complained", "failed", "pending", "processing", "skipped"] as const).map((status) => (
                      <div key={status} style={{ border: "1px solid var(--border)", borderRadius: 9, padding: 11 }}>
                        <div style={{ fontSize: 11, color: "var(--muted)", textTransform: "capitalize", fontWeight: 800 }}>{status}</div>
                        <div style={{ fontSize: 19, fontWeight: 900, marginTop: 4 }}>{Number(counts[status] ?? 0).toLocaleString()}</div>
                      </div>
                    ))}
                  </div>
                  <h3 style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 900 }}>Recent Recipient Activity (latest 50)</h3>
                  {(monitorData.recent_recipients ?? []).length === 0 ? (
                    <div style={{ padding: 20, textAlign: "center", border: "1px dashed var(--border)", borderRadius: 10, color: "var(--muted)" }}>No recipient records found yet.</div>
                  ) : (
                    <div style={{ overflowX: "auto", border: "1px solid var(--border)", borderRadius: 10 }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }}>
                        <thead><tr>{["Recipient", "Status", "Attempts", "Last Error", "Updated"].map((h) => <th key={h} style={{ textAlign: "left", padding: "10px 9px", fontSize: 11, textTransform: "uppercase", color: "var(--muted)", borderBottom: "1px solid var(--border)" }}>{h}</th>)}</tr></thead>
                        <tbody>
                          {(monitorData.recent_recipients ?? []).map((recipient) => (
                            <tr key={recipient.id}>
                              <td style={{ padding: "10px 9px", borderBottom: "1px solid var(--border)" }}>
                                <div style={{ fontWeight: 800, fontSize: 13 }}>{recipient.recipient_name || "Recipient"}</div>
                                <div style={{ fontSize: 12, color: "var(--muted)" }}>{recipient.email}</div>
                              </td>
                              <td style={{ padding: "10px 9px", borderBottom: "1px solid var(--border)" }}><span style={{ display: "inline-block", padding: "4px 8px", borderRadius: 999, fontSize: 11, fontWeight: 900, background: "var(--primary-light)", textTransform: "capitalize" }}>{recipient.status}</span></td>
                              <td style={{ padding: "10px 9px", borderBottom: "1px solid var(--border)" }}>{Number(recipient.attempts ?? 0)}</td>
                              <td style={{ padding: "10px 9px", borderBottom: "1px solid var(--border)", fontSize: 12, color: recipient.last_error ? "#dc2626" : "var(--muted)", maxWidth: 260, whiteSpace: "normal" }}>{recipient.last_error || "—"}</td>
                              <td style={{ padding: "10px 9px", borderBottom: "1px solid var(--border)", fontSize: 12, whiteSpace: "nowrap" }}>{fmtDate(recipient.updated_at)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <div style={{ marginTop: 14, fontSize: 11, color: "var(--muted)" }}>Last refreshed: {fmtDate(monitorData.generated_at)}. Monitoring is read-only.</div>
                </>
              );
            })() : null}
          </div>
        </div>
      )}


      {/* Audience Preview Modal */}
      {previewCampaign && (
        <div role="dialog" aria-modal="true" aria-labelledby="campaign-audience-preview-title" style={{ position: "fixed", inset: 0, zIndex: 1200, background: "rgba(0,0,0,.65)", display: "flex", justifyContent: "center", alignItems: "center", padding: 16 }}>
          <div style={{ width: "min(620px,100%)", maxHeight: "90vh", overflowY: "auto", background: "var(--background)", color: "var(--foreground)", border: "1px solid var(--border)", borderRadius: 16, padding: 24, boxShadow: "0 24px 70px rgba(0,0,0,.28)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", marginBottom: 18 }}>
              <div>
                <h2 id="campaign-audience-preview-title" style={{ margin: 0, fontSize: 21, fontWeight: 900 }}>Audience Preview</h2>
                <p className="sq-subtitle" style={{ margin: "6px 0 0" }}>Review eligible recipients before sending.</p>
              </div>
              <button type="button" className="sq-button-secondary" onClick={closeAudiencePreview} disabled={previewLoading}>Close</button>
            </div>
            <div style={{ padding: 14, borderRadius: 10, background: "var(--primary-light)", marginBottom: 16 }}>
              <div style={{ fontWeight: 800 }}>{previewCampaign.name}</div>
              <div style={{ fontSize: 13, marginTop: 5 }}>Subject: {previewCampaign.subject}</div>
            </div>
            {previewLoading ? (
              <div style={{ padding: 24, textAlign: "center", color: "var(--muted)" }}>Calculating eligible recipients…</div>
            ) : previewError ? (
              <div role="alert" style={{ padding: 14, borderRadius: 10, border: "1px solid #dc2626", color: "#dc2626", background: "rgba(220,38,38,.06)" }}>{previewError}</div>
            ) : previewData?.preview ? (
              <>
                <div style={{ border: "1px solid var(--border)", borderRadius: 12, padding: 18, marginBottom: 16 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, color: "var(--muted)" }}>ELIGIBLE RECIPIENTS</div>
                  <div style={{ fontSize: 36, fontWeight: 900, marginTop: 6 }}>{previewData.preview.total_recipients.toLocaleString()}</div>
                </div>
                <h3 style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 900 }}>Audience Breakdown</h3>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 8, marginBottom: 18 }}>
                  {Object.entries(previewData.preview.breakdown ?? {}).map(([key, value]) => (
                    <div key={key} style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 12 }}>
                      <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 800, textTransform: "capitalize" }}>{key}</div>
                      <div style={{ fontSize: 21, fontWeight: 900, marginTop: 4 }}>{Number(value).toLocaleString()}</div>
                    </div>
                  ))}
                </div>
                <h3 style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 900 }}>Exclusions</h3>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 8, marginBottom: 16 }}>
                  {Object.entries(previewData.preview.excluded ?? {}).map(([key, value]) => (
                    <div key={key} style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 12 }}>
                      <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 800 }}>{key.replace(/([A-Z])/g, " $1")}</div>
                      <div style={{ fontSize: 21, fontWeight: 900, marginTop: 4 }}>{Number(value).toLocaleString()}</div>
                    </div>
                  ))}
                </div>
                <div style={{ padding: 12, borderRadius: 9, border: "1px solid #16a34a", background: "rgba(22,163,74,.07)", color: "#15803d", fontSize: 13, fontWeight: 700 }}>Preview only — no emails have been sent.</div>
              </>
            ) : null}
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 20 }}>
              <button type="button" className="sq-button-secondary" onClick={closeAudiencePreview} disabled={previewLoading}>Done</button>
            </div>
          </div>
        </div>
      )}


      {/* Test Email Modal */}
      {testCampaign && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="test-email-title"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1100,
            background: "rgba(0,0,0,.65)",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            padding: 16,
          }}
        >
          <div
            style={{
              width: "min(500px,100%)",
              background: "var(--background)",
              color: "var(--foreground)",
              border: "1px solid var(--border)",
              borderRadius: 16,
              padding: 24,
              boxShadow: "0 24px 70px rgba(0,0,0,.28)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: 12,
                alignItems: "flex-start",
                marginBottom: 18,
              }}
            >
              <div>
                <h2
                  id="test-email-title"
                  style={{
                    margin: 0,
                    fontSize: 21,
                    fontWeight: 900,
                  }}
                >
                  Send Test Email
                </h2>

                <p
                  className="sq-subtitle"
                  style={{ margin: "6px 0 0" }}
                >
                  Test your campaign before sending it to your audience.
                </p>
              </div>

              <button
                type="button"
                className="sq-button-secondary"
                onClick={closeTestEmail}
                disabled={testSending}
              >
                Close
              </button>
            </div>

            <div
              style={{
                padding: 13,
                borderRadius: 10,
                background: "var(--primary-light)",
                marginBottom: 16,
              }}
            >
              <div style={{ fontWeight: 800 }}>{testCampaign.name}</div>
              <div style={{ fontSize: 13, marginTop: 5 }}>
                Subject: [TEST] {testCampaign.subject}
              </div>
            </div>

            <form onSubmit={sendTestEmail}>
              <label
                style={{
                  display: "block",
                  fontSize: 13,
                  fontWeight: 800,
                }}
              >
                Test Recipient Email Address

                <input
                  style={field}
                  type="email"
                  value={testRecipient}
                  onChange={(e) => {
                    setTestRecipient(e.target.value);
                    setTestError("");
                    setTestMessage("");
                  }}
                  placeholder="Enter the email address to test"
                  autoComplete="email"
                  required
                  disabled={testSending}
                />
              </label>

              <p
                style={{
                  fontSize: 12,
                  color: "var(--muted)",
                  lineHeight: 1.6,
                  marginTop: 10,
                }}
              >
                Only this email address will receive the test. Your selected
                campaign audience will not be contacted.
              </p>

              {testError && (
                <div
                  role="alert"
                  style={{
                    padding: 12,
                    marginTop: 14,
                    borderRadius: 9,
                    border: "1px solid #dc2626",
                    background: "rgba(220,38,38,.07)",
                    color: "#dc2626",
                    fontSize: 13,
                  }}
                >
                  {testError}
                </div>
              )}

              {testMessage && (
                <div
                  role="status"
                  style={{
                    padding: 12,
                    marginTop: 14,
                    borderRadius: 9,
                    border: "1px solid #16a34a",
                    background: "rgba(22,163,74,.07)",
                    color: "#15803d",
                    fontSize: 13,
                    fontWeight: 700,
                  }}
                >
                  {testMessage}
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: 10,
                  flexWrap: "wrap",
                  marginTop: 20,
                }}
              >
                <button
                  type="button"
                  className="sq-button-secondary"
                  onClick={closeTestEmail}
                  disabled={testSending}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="sq-button-primary"
                  disabled={testSending || !testRecipient.trim()}
                >
                  {testSending ? "Sending Test Email…" : "Send Test Email"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Campaign Draft Editor */}
      {editor && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="campaign-draft-title"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1000,
            background: "rgba(0,0,0,.58)",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            padding: 16,
          }}
        >
          <div
            style={{
              width: "min(920px,100%)",
              maxHeight: "92vh",
              overflowY: "auto",
              background: "var(--background)",
              color: "var(--foreground)",
              border: "1px solid var(--border)",
              borderRadius: 16,
              padding: 24,
              boxShadow: "0 24px 70px rgba(0,0,0,.28)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: 12,
                alignItems: "flex-start",
                marginBottom: 18,
              }}
            >
              <div>
                <h2
                  id="campaign-draft-title"
                  style={{
                    margin: 0,
                    fontSize: 21,
                    fontWeight: 900,
                  }}
                >
                  {editId ? "Edit Campaign Draft" : "Create Campaign Draft"}
                </h2>

                <p className="sq-subtitle" style={{ margin: "6px 0 0" }}>
                  Draft creation and editing only.
                </p>
              </div>

              <button
                type="button"
                className="sq-button-secondary"
                onClick={() => setEditor(false)}
                disabled={saving}
              >
                Close
              </button>
            </div>

            <form onSubmit={save}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))",
                  gap: 14,
                }}
              >
                <label style={{ fontSize: 12, fontWeight: 800 }}>
                  Campaign Name *
                  <input
                    style={field}
                    value={form.name}
                    onChange={(e) => updateField("name", e.target.value)}
                    maxLength={150}
                    required
                    placeholder="e.g. Monthly update"
                  />
                </label>

                <label style={{ fontSize: 12, fontWeight: 800 }}>
                  Email Subject *
                  <input
                    style={field}
                    value={form.subject}
                    onChange={(e) => updateField("subject", e.target.value)}
                    maxLength={250}
                    required
                    placeholder="Subject line"
                  />
                </label>

                <label style={{ fontSize: 12, fontWeight: 800 }}>
                  Preview Text
                  <input
                    style={field}
                    value={form.preview_text}
                    onChange={(e) => updateField("preview_text", e.target.value)}
                    placeholder="Inbox preview text"
                  />
                </label>

                <label style={{ fontSize: 12, fontWeight: 800 }}>
                  Reply-To Email
                  <input
                    style={field}
                    type="email"
                    value={form.reply_to}
                    onChange={(e) => updateField("reply_to", e.target.value)}
                    placeholder="reply@example.com"
                  />
                </label>

                <label style={{ fontSize: 12, fontWeight: 800 }}>
                  Audience
                  <select
                    style={field}
                    value={form.audience_type}
                    onChange={(e) =>
                      updateField(
                        "audience_type",
                        e.target.value as CampaignAudience
                      )
                    }
                  >
                    {Object.entries(audienceLabels).map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label
                style={{
                  display: "block",
                  marginTop: 16,
                  fontSize: 12,
                  fontWeight: 800,
                }}
              >
                HTML Email Content *
                <textarea
                  style={{
                    ...field,
                    minHeight: 260,
                    resize: "vertical",
                    fontFamily: "monospace",
                    lineHeight: 1.5,
                  }}
                  value={form.html_content}
                  onChange={(e) => updateField("html_content", e.target.value)}
                  required
                  placeholder="Paste or write your HTML email body here…"
                />
              </label>

              <label
                style={{
                  display: "block",
                  marginTop: 16,
                  fontSize: 12,
                  fontWeight: 800,
                }}
              >
                Plain-Text Version (optional)
                <textarea
                  style={{
                    ...field,
                    minHeight: 130,
                    resize: "vertical",
                  }}
                  value={form.text_content}
                  onChange={(e) => updateField("text_content", e.target.value)}
                  placeholder="Text-only email version…"
                />
              </label>

              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: 10,
                  flexWrap: "wrap",
                  marginTop: 20,
                }}
              >
                <button
                  type="button"
                  className="sq-button-secondary"
                  onClick={() => setEditor(false)}
                  disabled={saving}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="sq-button-primary"
                  disabled={saving}
                >
                  {saving
                    ? "Saving…"
                    : editId
                    ? "Save Draft Changes"
                    : "Create Draft"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
