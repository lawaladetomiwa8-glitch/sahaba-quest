
"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import CampaignManager from "./components/campaign-manager";

type AudienceType = "all" | "free" | "individual" | "family" | "school";

type Recipient = {
  userId: string | null;
  email: string;
  name: string | null;
  audiences: string[];
};

type AudiencePreview = {
  audience: AudienceType;
  total: number;
  recipients: Recipient[];
  breakdown: {
    all: number;
    free: number;
    individual: number;
    family: number;
    school: number;
  };
  excluded: {
    missingEmail: number;
    missingProfile: number;
    suppressed: number;
    duplicateEmails: number;
  };
};

type ApiResponse = {
  success: boolean;
  data?: AudiencePreview;
  error?: string;
};

const audienceOptions: {
  value: AudienceType;
  label: string;
  description: string;
}[] = [
  {
    value: "all",
    label: "All Accounts",
    description: "All eligible registered account holders",
  },
  {
    value: "free",
    label: "Free Accounts",
    description: "Accounts without an active paid subscription",
  },
  {
    value: "individual",
    label: "Individual Plus",
    description: "Active Individual Plus subscribers",
  },
  {
    value: "family",
    label: "Family Accounts",
    description: "Active Family subscription owners",
  },
  {
    value: "school",
    label: "Schools & Madrasas",
    description: "Eligible school and madrasa administrators",
  },
];

function maskEmail(email: string) {
  const [local, domain] = email.split("@");

  if (!local || !domain) return "••••••";

  const visible = local.length > 2 ? local.slice(0, 2) : local.slice(0, 1);

  return `${visible}•••@${domain}`;
}

function StatCard({
  title,
  value,
  subtitle,
}: {
  title: string;
  value: number;
  subtitle?: string;
}) {
  return (
    <div
      className="sq-card"
      style={{
        padding: 20,
        minWidth: 0,
      }}
    >
      <div
        style={{
          fontSize: 12,
          fontWeight: 800,
          color: "var(--muted)",
          marginBottom: 10,
        }}
      >
        {title}
      </div>

      <div
        style={{
          fontSize: 30,
          fontWeight: 900,
          lineHeight: 1.2,
        }}
      >
        {value.toLocaleString()}
      </div>

      {subtitle && (
        <div
          style={{
            marginTop: 7,
            fontSize: 11,
            color: "var(--muted)",
          }}
        >
          {subtitle}
        </div>
      )}
    </div>
  );
}

export default function EmailCenterPage() {
  const router = useRouter();

  const [audience, setAudience] = useState<AudienceType>("all");
  const [preview, setPreview] = useState<AudiencePreview | null>(null);

  const [checkingAccess, setCheckingAccess] = useState(true);
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [error, setError] = useState("");

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError || !session?.access_token) {
        router.replace("/login");
        return;
      }

      const response = await fetch(
        `/api/admin/email/audience?audience=${audience}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.access_token}`,
          },
          cache: "no-store",
        }
      );

      const result: ApiResponse = await response.json();

      if (!response.ok || !result.success || !result.data) {
        throw new Error(
          result.error || "Unable to load audience preview."
        );
      }

      setPreview(result.data);
    } catch (err) {
      setPreview(null);
      setError(
        err instanceof Error
          ? err.message
          : "An unexpected error occurred while loading the audience."
      );
    } finally {
      setLoading(false);
    }
  }, [audience, router]);

  useEffect(() => {
    let mounted = true;

    async function verifySuperAdmin() {
      setCheckingAccess(true);

      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError || !user) {
        router.replace("/login");
        return;
      }

      const { data, error: adminError } = await supabase
        .from("admin_users")
        .select("role, is_active")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .maybeSingle();

      if (
        adminError ||
        !data ||
        data.role !== "super_admin" ||
        data.is_active !== true
      ) {
        router.replace("/admin");
        return;
      }

      if (mounted) {
        setCheckingAccess(false);
      }
    }

    verifySuperAdmin();

    return () => {
      mounted = false;
    };
  }, [router]);

  useEffect(() => {
    if (checkingAccess) return;

    loadPreview();
  }, [checkingAccess, loadPreview, refreshKey]);

  const selectedOption = audienceOptions.find(
    (option) => option.value === audience
  );

  if (checkingAccess) {
    return (
      <div
        className="sq-card"
        style={{
          padding: 40,
          textAlign: "center",
        }}
      >
        <div style={{ fontSize: 30, marginBottom: 12 }}>🔐</div>
        <h2 style={{ margin: 0 }}>Verifying access</h2>
        <p className="sq-subtitle">
          Checking Super Admin permissions...
        </p>
      </div>
    );
  }

  return (
    <div>
      {/* Page Header */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 20,
          flexWrap: "wrap",
          marginBottom: 28,
        }}
      >
        <div>
          <div
            style={{
              fontSize: 11,
              fontWeight: 900,
              letterSpacing: 1,
              textTransform: "uppercase",
              color: "var(--primary)",
              marginBottom: 8,
            }}
          >
            Super Admin
          </div>

          <h1
            style={{
              margin: 0,
              fontSize: 30,
              fontWeight: 900,
            }}
          >
            Email Center
          </h1>

          <p className="sq-subtitle" style={{ marginTop: 8 }}>
            Manage audiences, campaign drafts, templates, and email
            communications.
          </p>
        </div>

        <button
          type="button"
          className="sq-button-secondary"
          disabled={loading}
          onClick={() => setRefreshKey((current) => current + 1)}
          style={{
            cursor: loading ? "not-allowed" : "pointer",
            opacity: loading ? 0.6 : 1,
          }}
        >
          {loading ? "Refreshing..." : "↻ Refresh Audience"}
        </button>
      </div>

      {/* Campaign Management */}
      <CampaignManager />

      {/* Audience Selection */}
      <div
        className="sq-card"
        style={{
          padding: 24,
          marginBottom: 24,
        }}
      >
        <h2
          style={{
            margin: "0 0 8px",
            fontSize: 18,
            fontWeight: 900,
          }}
        >
          Audience Preview
        </h2>

        <p className="sq-subtitle" style={{ marginBottom: 20 }}>
          Select an audience to preview eligible email recipients.
          Suppressed addresses are automatically excluded.
        </p>

        <label
          htmlFor="email-audience"
          style={{
            display: "block",
            fontSize: 12,
            fontWeight: 800,
            marginBottom: 8,
          }}
        >
          Campaign Audience
        </label>

        <select
          id="email-audience"
          value={audience}
          onChange={(event) =>
            setAudience(event.target.value as AudienceType)
          }
          disabled={loading}
          style={{
            width: "100%",
            maxWidth: 480,
            padding: "12px 14px",
            borderRadius: 10,
            border: "1px solid var(--border)",
            background: "var(--background)",
            color: "var(--foreground)",
            fontSize: 14,
            fontWeight: 700,
            outline: "none",
          }}
        >
          {audienceOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>

        <p
          style={{
            margin: "10px 0 0",
            fontSize: 12,
            color: "var(--muted)",
          }}
        >
          {selectedOption?.description}
        </p>
      </div>

      {/* Error State */}
      {error && (
        <div
          style={{
            padding: 16,
            marginBottom: 24,
            border: "1px solid #dc2626",
            borderRadius: 12,
            color: "#dc2626",
            background: "rgba(220,38,38,0.06)",
          }}
        >
          <strong>Audience preview failed</strong>
          <p style={{ margin: "8px 0 0", fontSize: 13 }}>
            {error}
          </p>

          <button
            type="button"
            onClick={() => setRefreshKey((current) => current + 1)}
            style={{
              marginTop: 12,
              padding: "8px 12px",
              borderRadius: 8,
              border: "1px solid currentColor",
              background: "transparent",
              color: "inherit",
              cursor: "pointer",
              fontWeight: 800,
            }}
          >
            Try Again
          </button>
        </div>
      )}

      {/* Loading State */}
      {loading && !preview && (
        <div
          className="sq-card"
          style={{
            padding: 32,
            textAlign: "center",
            marginBottom: 24,
          }}
        >
          <div style={{ fontSize: 28, marginBottom: 10 }}>⏳</div>
          <strong>Calculating eligible recipients...</strong>
          <p className="sq-subtitle">
            Applying audience rules and suppression checks.
          </p>
        </div>
      )}

      {/* Preview Data */}
      {preview && (
        <>
          {/* Main Stats */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 14,
              marginBottom: 24,
            }}
          >
            <StatCard
              title="Eligible Recipients"
              value={preview.total}
              subtitle={`Selected audience: ${selectedOption?.label}`}
            />

            <StatCard
              title="Suppressed"
              value={preview.excluded.suppressed}
              subtitle="Excluded by suppression list"
            />

            <StatCard
              title="Missing Email"
              value={preview.excluded.missingEmail}
              subtitle="Accounts without email addresses"
            />

            <StatCard
              title="Missing Profile"
              value={preview.excluded.missingProfile}
              subtitle="Unable to identify account profile"
            />
          </div>

          {/* Audience Breakdown */}
          <div
            className="sq-card"
            style={{
              padding: 24,
              marginBottom: 24,
            }}
          >
            <h2
              style={{
                margin: "0 0 18px",
                fontSize: 18,
                fontWeight: 900,
              }}
            >
              Audience Breakdown
            </h2>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                gap: 12,
              }}
            >
              {[
                {
                  label: "All Accounts",
                  value: preview.breakdown.all,
                },
                {
                  label: "Free",
                  value: preview.breakdown.free,
                },
                {
                  label: "Individual Plus",
                  value: preview.breakdown.individual,
                },
                {
                  label: "Family",
                  value: preview.breakdown.family,
                },
                {
                  label: "School",
                  value: preview.breakdown.school,
                },
              ].map((item) => (
                <div
                  key={item.label}
                  style={{
                    padding: 16,
                    border: "1px solid var(--border)",
                    borderRadius: 12,
                  }}
                >
                  <div
                    style={{
                      fontSize: 12,
                      color: "var(--muted)",
                      fontWeight: 800,
                    }}
                  >
                    {item.label}
                  </div>

                  <div
                    style={{
                      fontSize: 24,
                      fontWeight: 900,
                      marginTop: 8,
                    }}
                  >
                    {item.value.toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Exclusion Report */}
          <div
            className="sq-card"
            style={{
              padding: 24,
              marginBottom: 24,
            }}
          >
            <h2
              style={{
                margin: "0 0 8px",
                fontSize: 18,
                fontWeight: 900,
              }}
            >
              Exclusion Report
            </h2>

            <p className="sq-subtitle" style={{ marginBottom: 18 }}>
              Recipient records removed or skipped during audience
              resolution.
            </p>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                gap: 12,
              }}
            >
              {[
                {
                  label: "Suppressed Emails",
                  value: preview.excluded.suppressed,
                },
                {
                  label: "Missing Emails",
                  value: preview.excluded.missingEmail,
                },
                {
                  label: "Missing Profiles",
                  value: preview.excluded.missingProfile,
                },
                {
                  label: "Duplicate Emails",
                  value: preview.excluded.duplicateEmails,
                },
              ].map((item) => (
                <div
                  key={item.label}
                  style={{
                    padding: 16,
                    border: "1px solid var(--border)",
                    borderRadius: 12,
                  }}
                >
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 800,
                      color: "var(--muted)",
                    }}
                  >
                    {item.label}
                  </div>

                  <div
                    style={{
                      fontSize: 22,
                      fontWeight: 900,
                      marginTop: 8,
                    }}
                  >
                    {item.value.toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Recipient Preview */}
          <div
            className="sq-card"
            style={{
              padding: 24,
              marginBottom: 24,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
                flexWrap: "wrap",
                marginBottom: 8,
              }}
            >
              <h2
                style={{
                  margin: 0,
                  fontSize: 18,
                  fontWeight: 900,
                }}
              >
                Recipient Preview
              </h2>

              <span
                style={{
                  padding: "5px 9px",
                  borderRadius: 999,
                  background: "var(--primary-light)",
                  color: "var(--primary)",
                  fontSize: 11,
                  fontWeight: 900,
                }}
              >
                {preview.recipients.length} records loaded
              </span>
            </div>

            <p className="sq-subtitle" style={{ marginBottom: 18 }}>
              Email addresses are masked for privacy. This is a preview
              only; no emails will be sent.
            </p>

            {preview.recipients.length === 0 ? (
              <div
                style={{
                  padding: 24,
                  textAlign: "center",
                  color: "var(--muted)",
                  border: "1px dashed var(--border)",
                  borderRadius: 12,
                }}
              >
                No recipients found for this audience.
              </div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table
                  style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    minWidth: 520,
                  }}
                >
                  <thead>
                    <tr>
                      {["Name", "Email", "Audience"].map((heading) => (
                        <th
                          key={heading}
                          style={{
                            padding: "12px 10px",
                            textAlign: "left",
                            fontSize: 11,
                            color: "var(--muted)",
                            borderBottom: "1px solid var(--border)",
                            textTransform: "uppercase",
                            letterSpacing: ".5px",
                          }}
                        >
                          {heading}
                        </th>
                      ))}
                    </tr>
                  </thead>

                  <tbody>
                    {preview.recipients.slice(0, 10).map((recipient, index) => (
                      <tr
                        key={`${recipient.userId ?? recipient.email}-${index}`}
                      >
                        <td
                          style={{
                            padding: "12px 10px",
                            borderBottom: "1px solid var(--border)",
                            fontSize: 13,
                            fontWeight: 700,
                          }}
                        >
                          {recipient.name || "Unnamed account"}
                        </td>

                        <td
                          style={{
                            padding: "12px 10px",
                            borderBottom: "1px solid var(--border)",
                            fontSize: 13,
                          }}
                        >
                          {maskEmail(recipient.email)}
                        </td>

                        <td
                          style={{
                            padding: "12px 10px",
                            borderBottom: "1px solid var(--border)",
                            fontSize: 12,
                          }}
                        >
                          {recipient.audiences.join(", ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {preview.recipients.length > 10 && (
              <p
                style={{
                  marginTop: 14,
                  fontSize: 12,
                  color: "var(--muted)",
                }}
              >
                Showing the first 10 recipient records in this preview.
              </p>
            )}
          </div>

          {/* Safety Notice */}
          <div
            style={{
              padding: 18,
              borderRadius: 12,
              border: "1px solid var(--border)",
              background: "var(--primary-light)",
              marginBottom: 24,
            }}
          >
            <div style={{ fontWeight: 900, marginBottom: 6 }}>
              🛡️ Safe Preview Mode
            </div>

            <div style={{ fontSize: 13, lineHeight: 1.7 }}>
              Audience preview is read-only. No campaign is sent, no
              automation is activated, and no recipient is contacted.
            </div>
          </div>
        </>
      )}
    </div>
  );
}
