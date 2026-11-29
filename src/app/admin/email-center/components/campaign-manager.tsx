
"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type CampaignAudience = "all" | "individual" | "family" | "school" | "custom";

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
};

type CampaignResponseData = {
  campaign?: Campaign;
  campaigns?: Campaign[];
};

type ApiResponse = {
  success?: boolean;
  data?: Campaign | Campaign[] | CampaignResponseData;
  campaign?: Campaign;
  campaigns?: Campaign[];
  error?: string;
};

const audienceLabels: Record<CampaignAudience, string> = {
  all: "All Accounts",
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

  if (
    result.data &&
    !Array.isArray(result.data) &&
    "campaigns" in result.data &&
    Array.isArray(result.data.campaigns)
  ) {
    return result.data.campaigns;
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

function fmtDate(value?: string) {
  if (!value) return "—";

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString();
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

  const authHeaders = useCallback(async () => {
    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();

    if (sessionError || !session?.access_token) {
      throw new Error(
        "Your session has expired. Please sign in again."
      );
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

      const response = await fetch(
        "/api/admin/email/campaigns",
        {
          headers,
          cache: "no-store",
        }
      );

      const json: ApiResponse = await response.json();

      if (!response.ok || json.success === false) {
        throw new Error(
          json.error || "Could not load campaign list."
        );
      }

      setItems(campaignsFrom(json));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Campaign loading failed."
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

      const response = await fetch(
        `/api/admin/email/campaigns/${encodeURIComponent(
          campaign.id
        )}`,
        {
          headers,
          cache: "no-store",
        }
      );

      const json: ApiResponse = await response.json();

      if (!response.ok || json.success === false) {
        throw new Error(
          json.error || "Unable to retrieve draft."
        );
      }

      const fullCampaign = campaignFrom(json) ?? campaign;

      if (fullCampaign.status !== "draft") {
        throw new Error(
          "This campaign is no longer a draft."
        );
      }

      setEditId(fullCampaign.id);

      setForm({
        name: fullCampaign.name ?? "",
        subject: fullCampaign.subject ?? "",
        preview_text: fullCampaign.preview_text ?? "",
        html_content: fullCampaign.html_content ?? "",
        text_content: fullCampaign.text_content ?? "",
        reply_to: fullCampaign.reply_to ?? "",
        audience_type: fullCampaign.audience_type ?? "all",
      });

      setEditor(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to open draft."
      );
    } finally {
      setSaving(false);
    }
  };

  const updateField = (
    key: keyof typeof emptyForm,
    value: string
  ) => {
    setForm((previous) => ({
      ...previous,
      [key]: value,
    }));
  };

  const save = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    setError("");
    setMessage("");

    if (
      !form.name.trim() ||
      !form.subject.trim() ||
      !form.html_content.trim()
    ) {
      setError(
        "Campaign name, subject, and HTML content are required."
      );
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

      const response = await fetch(
        editId
          ? `/api/admin/email/campaigns/${encodeURIComponent(
              editId
            )}`
          : "/api/admin/email/campaigns",
        {
          method: editId ? "PUT" : "POST",
          headers,
          body: JSON.stringify(payload),
        }
      );

      const json: ApiResponse = await response.json();

      if (!response.ok || json.success === false) {
        throw new Error(
          json.error || "Draft save failed."
        );
      }

      setEditor(false);

      setMessage(
        editId
          ? "Draft updated successfully."
          : "Draft created successfully."
      );

      await load();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to save draft."
      );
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

  const drafts = items.filter(
    (campaign) => campaign.status === "draft"
  ).length;

  const sent = items.filter(
    (campaign) => campaign.status === "sent"
  ).length;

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
          <h2
            style={{
              margin: 0,
              fontSize: 21,
              fontWeight: 900,
            }}
          >
            Campaign Management
          </h2>

          <p
            className="sq-subtitle"
            style={{ marginTop: 7 }}
          >
            Create and manage campaign drafts. Sending is not available here.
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

      {/* Campaign Statistics */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fit,minmax(160px,1fr))",
          gap: 12,
          marginBottom: 18,
        }}
      >
        {[
          { label: "Total Campaigns", number: items.length },
          { label: "Drafts", number: drafts },
          { label: "Sent Campaigns", number: sent },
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

            <div
              style={{
                fontSize: 28,
                fontWeight: 900,
                marginTop: 8,
              }}
            >
              {stat.number}
            </div>
          </div>
        ))}
      </div>

      {/* Campaign List */}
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
          <h3
            style={{
              margin: 0,
              fontSize: 17,
              fontWeight: 900,
            }}
          >
            Campaigns
          </h3>

          <button
            type="button"
            className="sq-button-secondary"
            onClick={load}
            disabled={loading}
          >
            {loading ? "Refreshing..." : "Refresh Campaigns"}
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
            Loading campaigns...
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

            <p
              className="sq-subtitle"
              style={{ margin: "0 0 16px" }}
            >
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
                minWidth: 750,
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
                  ].map((heading) => (
                    <th
                      key={heading}
                      style={{
                        textAlign: "left",
                        padding: "11px 9px",
                        fontSize: 11,
                        color: "var(--muted)",
                        textTransform: "uppercase",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {items.map((campaign) => (
                  <tr key={campaign.id}>
                    <td
                      style={{
                        padding: "12px 9px",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      <div style={{ fontWeight: 800 }}>
                        {campaign.name}
                      </div>

                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--muted)",
                          marginTop: 4,
                        }}
                      >
                        {campaign.subject}
                      </div>
                    </td>

                    <td
                      style={{
                        padding: "12px 9px",
                        borderBottom: "1px solid var(--border)",
                        fontSize: 13,
                      }}
                    >
                      {audienceLabels[campaign.audience_type] ??
                        campaign.audience_type}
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
                          ...statusCss(campaign.status),
                        }}
                      >
                        {statusLabels[campaign.status] ??
                          campaign.status}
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
                      {fmtDate(campaign.created_at)}
                    </td>

                    <td
                      style={{
                        padding: "12px 9px",
                        borderBottom: "1px solid var(--border)",
                        fontSize: 13,
                      }}
                    >
                      {(campaign.sent_count ?? 0).toLocaleString()}
                    </td>

                    <td
                      style={{
                        padding: "12px 9px",
                        borderBottom: "1px solid var(--border)",
                        fontSize: 13,
                      }}
                    >
                      {(campaign.delivered_count ?? 0).toLocaleString()}
                    </td>

                    <td
                      style={{
                        padding: "12px 9px",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      {campaign.status === "draft" ? (
                        <button
                          type="button"
                          className="sq-button-secondary"
                          onClick={() => edit(campaign)}
                          disabled={saving}
                        >
                          Edit Draft
                        </button>
                      ) : (
                        <span
                          style={{
                            fontSize: 12,
                            color: "var(--muted)",
                          }}
                        >
                          Read-only
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Campaign Editor Modal */}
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
                  {editId
                    ? "Edit Campaign Draft"
                    : "Create Campaign Draft"}
                </h2>

                <p
                  className="sq-subtitle"
                  style={{ margin: "6px 0 0" }}
                >
                  Drafts only. This form cannot send email.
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
                  gridTemplateColumns:
                    "repeat(auto-fit,minmax(240px,1fr))",
                  gap: 14,
                }}
              >
                <label
                  style={{ fontSize: 12, fontWeight: 800 }}
                >
                  Campaign Name *
                  <input
                    style={field}
                    value={form.name}
                    onChange={(event) =>
                      updateField("name", event.target.value)
                    }
                    maxLength={150}
                    required
                    placeholder="e.g. Monthly update"
                  />
                </label>

                <label
                  style={{ fontSize: 12, fontWeight: 800 }}
                >
                  Email Subject *
                  <input
                    style={field}
                    value={form.subject}
                    onChange={(event) =>
                      updateField("subject", event.target.value)
                    }
                    maxLength={250}
                    required
                    placeholder="Subject line"
                  />
                </label>

                <label
                  style={{ fontSize: 12, fontWeight: 800 }}
                >
                  Preview Text
                  <input
                    style={field}
                    value={form.preview_text}
                    onChange={(event) =>
                      updateField("preview_text", event.target.value)
                    }
                    placeholder="Inbox preview text"
                  />
                </label>

                <label
                  style={{ fontSize: 12, fontWeight: 800 }}
                >
                  Reply-To Email
                  <input
                    style={field}
                    type="email"
                    value={form.reply_to}
                    onChange={(event) =>
                      updateField("reply_to", event.target.value)
                    }
                    placeholder="reply@example.com"
                  />
                </label>

                <label
                  style={{ fontSize: 12, fontWeight: 800 }}
                >
                  Audience
                  <select
                    style={field}
                    value={form.audience_type}
                    onChange={(event) =>
                      updateField(
                        "audience_type",
                        event.target.value as CampaignAudience
                      )
                    }
                  >
                    {Object.entries(audienceLabels).map(
                      ([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      )
                    )}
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
                  onChange={(event) =>
                    updateField("html_content", event.target.value)
                  }
                  required
                  placeholder="Paste or write your HTML email body here..."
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
                  onChange={(event) =>
                    updateField("text_content", event.target.value)
                  }
                  placeholder="Text-only email version..."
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
                    ? "Saving..."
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
