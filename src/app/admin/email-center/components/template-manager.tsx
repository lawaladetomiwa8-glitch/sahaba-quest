
"use client";

import { useCallback, useEffect, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { supabase } from "@/lib/supabase";

type EmailTemplate = {
  id: string;
  name: string;
  description?: string | null;
  subject: string;
  preview_text?: string | null;
  html_content: string;
  text_content?: string | null;
  reply_to?: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
};

type ApiResponse = {
  success?: boolean;
  error?: string;
  message?: string;
  template?: EmailTemplate;
  templates?: EmailTemplate[];
  data?: unknown;
};

type TemplateForm = {
  name: string;
  description: string;
  subject: string;
  preview_text: string;
  reply_to: string;
  html_content: string;
  text_content: string;
};

const emptyForm: TemplateForm = {
  name: "",
  description: "",
  subject: "",
  preview_text: "",
  reply_to: "",
  html_content: "",
  text_content: "",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractTemplates(result: ApiResponse): EmailTemplate[] {
  if (Array.isArray(result.templates)) {
    return result.templates;
  }

  if (Array.isArray(result.data)) {
    return result.data as EmailTemplate[];
  }

  if (isRecord(result.data) && Array.isArray(result.data.templates)) {
    return result.data.templates as EmailTemplate[];
  }

  return [];
}

function extractTemplate(result: ApiResponse): EmailTemplate | null {
  if (result.template) {
    return result.template;
  }

  if (isRecord(result.data)) {
    const nestedTemplate = result.data.template;

    if (isRecord(nestedTemplate)) {
      return nestedTemplate as unknown as EmailTemplate;
    }

    if ("id" in result.data) {
      return result.data as unknown as EmailTemplate;
    }
  }

  return null;
}

function formatDate(value?: string) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "—";
  }

  return date.toLocaleString();
}

function statusStyle(active: boolean): CSSProperties {
  return active
    ? {
        color: "#15803d",
        background: "rgba(21,128,61,.10)",
      }
    : {
        color: "var(--muted)",
        background: "var(--primary-light)",
      };
}

export default function TemplateManager() {
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const [editorOpen, setEditorOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  const [editId, setEditId] = useState<string | null>(null);
  const [previewTemplate, setPreviewTemplate] =
    useState<EmailTemplate | null>(null);

  const [form, setForm] = useState<TemplateForm>({ ...emptyForm });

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

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const headers = await authHeaders();

      const response = await fetch("/api/admin/email/templates", {
        method: "GET",
        headers,
        cache: "no-store",
      });

      const result: ApiResponse = await response.json();

      if (!response.ok || result.success === false) {
        throw new Error(result.error || "Unable to load email templates.");
      }

      setTemplates(extractTemplates(result));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Template loading failed."
      );
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  const createTemplate = () => {
    setEditId(null);
    setForm({ ...emptyForm });
    setError("");
    setMessage("");
    setEditorOpen(true);
  };

  const editTemplate = async (template: EmailTemplate) => {
    setSaving(true);
    setError("");
    setMessage("");

    try {
      const headers = await authHeaders();

      const response = await fetch(
        `/api/admin/email/templates/${encodeURIComponent(template.id)}`,
        {
          method: "GET",
          headers,
          cache: "no-store",
        }
      );

      const result: ApiResponse = await response.json();

      if (!response.ok || result.success === false) {
        throw new Error(result.error || "Unable to retrieve template.");
      }

      const fullTemplate = extractTemplate(result) ?? template;

      setEditId(fullTemplate.id);

      setForm({
        name: fullTemplate.name ?? "",
        description: fullTemplate.description ?? "",
        subject: fullTemplate.subject ?? "",
        preview_text: fullTemplate.preview_text ?? "",
        reply_to: fullTemplate.reply_to ?? "",
        html_content: fullTemplate.html_content ?? "",
        text_content: fullTemplate.text_content ?? "",
      });

      setEditorOpen(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to open email template."
      );
    } finally {
      setSaving(false);
    }
  };

  const updateField = (key: keyof TemplateForm, value: string) => {
    setForm((previous) => ({
      ...previous,
      [key]: value,
    }));
  };

  const saveTemplate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    setError("");
    setMessage("");

    if (!form.name.trim()) {
      setError("Template name is required.");
      return;
    }

    if (!form.subject.trim()) {
      setError("Email subject is required.");
      return;
    }

    if (!form.html_content.trim()) {
      setError("HTML email content is required.");
      return;
    }

    setSaving(true);

    try {
      const headers = await authHeaders();

      const payload = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        subject: form.subject.trim(),
        preview_text: form.preview_text.trim() || null,
        reply_to: form.reply_to.trim() || null,
        html_content: form.html_content,
        text_content: form.text_content.trim() || null,
      };

      const url = editId
        ? `/api/admin/email/templates/${encodeURIComponent(editId)}`
        : "/api/admin/email/templates";

      const response = await fetch(url, {
        method: editId ? "PUT" : "POST",
        headers,
        body: JSON.stringify(payload),
      });

      const result: ApiResponse = await response.json();

      if (!response.ok || result.success === false) {
        throw new Error(result.error || "Unable to save email template.");
      }

      setEditorOpen(false);
      setMessage(editId ? "Template updated successfully." : "Template created successfully.");

      await loadTemplates();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to save email template."
      );
    } finally {
      setSaving(false);
    }
  };

  const toggleActivation = async (template: EmailTemplate) => {
    const nextStatus = !template.is_active;

    setError("");
    setMessage("");
    setSaving(true);

    try {
      const headers = await authHeaders();

      const response = await fetch(
        `/api/admin/email/templates/${encodeURIComponent(template.id)}`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            is_active: nextStatus,
          }),
        }
      );

      const result: ApiResponse = await response.json();

      if (!response.ok || result.success === false) {
        throw new Error(
          result.error ||
            `Unable to ${nextStatus ? "activate" : "deactivate"} template.`
        );
      }

      setMessage(
        nextStatus
          ? "Template activated successfully."
          : "Template deactivated successfully."
      );

      await loadTemplates();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to update template status."
      );
    } finally {
      setSaving(false);
    }
  };

  const openPreview = (template: EmailTemplate) => {
    setPreviewTemplate(template);
    setPreviewOpen(true);
  };

  const closeEditor = () => {
    if (saving) return;
    setEditorOpen(false);
  };

  const fieldStyle: CSSProperties = {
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

  const labelStyle: CSSProperties = {
    display: "block",
    fontSize: 12,
    fontWeight: 800,
    marginBottom: 14,
  };

  const cardStyle: CSSProperties = {
    border: "1px solid var(--border)",
    borderRadius: 14,
    padding: 18,
    background: "var(--background)",
  };

  const overlayStyle: CSSProperties = {
    position: "fixed",
    inset: 0,
    zIndex: 1000,
    background: "rgba(0,0,0,.65)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
    overflowY: "auto",
  };

  const modalStyle: CSSProperties = {
    width: "100%",
    maxWidth: 950,
    maxHeight: "90vh",
    overflowY: "auto",
    background: "var(--background)",
    color: "var(--foreground)",
    border: "1px solid var(--border)",
    borderRadius: 16,
    padding: 22,
  };

  const activeCount = templates.filter((template) => template.is_active).length;
  const inactiveCount = templates.length - activeCount;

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
            Template Management
          </h2>

          <p className="sq-subtitle" style={{ marginTop: 7 }}>
            Create and manage reusable email templates. Templates do not send
            emails on their own.
          </p>
        </div>

        <button
          type="button"
          className="sq-button-primary"
          onClick={createTemplate}
          disabled={saving}
        >
          + Create Template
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
          marginBottom: 20,
        }}
      >
        <div className="sq-card" style={{ padding: 16 }}>
          <div className="sq-subtitle">Total Templates</div>
          <div style={{ fontSize: 25, fontWeight: 900, marginTop: 5 }}>
            {templates.length}
          </div>
        </div>

        <div className="sq-card" style={{ padding: 16 }}>
          <div className="sq-subtitle">Active</div>
          <div style={{ fontSize: 25, fontWeight: 900, color: "#16a34a", marginTop: 5 }}>
            {activeCount}
          </div>
        </div>

        <div className="sq-card" style={{ padding: 16 }}>
          <div className="sq-subtitle">Inactive</div>
          <div style={{ fontSize: 25, fontWeight: 900, marginTop: 5 }}>
            {inactiveCount}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="sq-card" style={{ padding: 24, textAlign: "center" }}>
          Loading templates...
        </div>
      ) : templates.length === 0 ? (
        <div
          className="sq-card"
          style={{
            padding: 30,
            textAlign: "center",
          }}
        >
          <h3 style={{ marginTop: 0 }}>No email templates yet</h3>

          <p className="sq-subtitle">
            Create your first reusable email template to get started.
          </p>

          <button
            type="button"
            className="sq-button-primary"
            onClick={createTemplate}
            style={{ marginTop: 12 }}
          >
            Create Your First Template
          </button>
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit,minmax(280px,1fr))",
            gap: 16,
          }}
        >
          {templates.map((template) => (
            <article key={template.id} style={cardStyle}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 12,
                }}
              >
                <h3
                  style={{
                    margin: 0,
                    fontSize: 17,
                    fontWeight: 900,
                    overflowWrap: "anywhere",
                  }}
                >
                  {template.name}
                </h3>

                <span
                  style={{
                    ...statusStyle(template.is_active),
                    padding: "5px 9px",
                    borderRadius: 999,
                    fontSize: 11,
                    fontWeight: 800,
                    whiteSpace: "nowrap",
                  }}
                >
                  {template.is_active ? "Active" : "Inactive"}
                </span>
              </div>

              {template.description && (
                <p
                  className="sq-subtitle"
                  style={{
                    margin: "10px 0",
                    lineHeight: 1.5,
                  }}
                >
                  {template.description}
                </p>
              )}

              <div style={{ marginTop: 15 }}>
                <div style={{ fontSize: 11, fontWeight: 800, opacity: 0.7 }}>
                  SUBJECT
                </div>

                <div
                  style={{
                    marginTop: 5,
                    fontWeight: 700,
                    overflowWrap: "anywhere",
                  }}
                >
                  {template.subject || "No subject"}
                </div>
              </div>

              {template.preview_text && (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 11, fontWeight: 800, opacity: 0.7 }}>
                    PREVIEW TEXT
                  </div>

                  <div
                    className="sq-subtitle"
                    style={{
                      marginTop: 5,
                      overflowWrap: "anywhere",
                    }}
                  >
                    {template.preview_text}
                  </div>
                </div>
              )}

              <div
                className="sq-subtitle"
                style={{
                  fontSize: 12,
                  marginTop: 15,
                  borderTop: "1px solid var(--border)",
                  paddingTop: 12,
                }}
              >
                Updated: {formatDate(template.updated_at || template.created_at)}
              </div>

              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 8,
                  marginTop: 15,
                }}
              >
                <button
                  type="button"
                  className="sq-button-secondary"
                  onClick={() => openPreview(template)}
                  disabled={saving}
                >
                  Preview
                </button>

                <button
                  type="button"
                  className="sq-button-secondary"
                  onClick={() => editTemplate(template)}
                  disabled={saving}
                >
                  Edit
                </button>

                <button
                  type="button"
                  className={
                    template.is_active
                      ? "sq-button-secondary"
                      : "sq-button-primary"
                  }
                  onClick={() => toggleActivation(template)}
                  disabled={saving}
                >
                  {template.is_active ? "Deactivate" : "Activate"}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* CREATE / EDIT TEMPLATE MODAL */}
      {editorOpen && (
        <div style={overlayStyle}>
          <div style={modalStyle}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: 16,
                marginBottom: 20,
              }}
            >
              <div>
                <h2 style={{ margin: 0, fontSize: 22, fontWeight: 900 }}>
                  {editId ? "Edit Email Template" : "Create Email Template"}
                </h2>

                <p className="sq-subtitle" style={{ marginTop: 7 }}>
                  This template can be reused in campaigns. Saving it will not
                  send an email.
                </p>
              </div>

              <button
                type="button"
                className="sq-button-secondary"
                onClick={closeEditor}
                disabled={saving}
              >
                Close
              </button>
            </div>

            <form onSubmit={saveTemplate}>
              <label style={labelStyle}>
                Template Name *
                <input
                  style={fieldStyle}
                  value={form.name}
                  onChange={(event) => updateField("name", event.target.value)}
                  maxLength={150}
                  required
                  placeholder="e.g. Welcome Email"
                />
              </label>

              <label style={labelStyle}>
                Description
                <textarea
                  style={{ ...fieldStyle, minHeight: 80, resize: "vertical" }}
                  value={form.description}
                  onChange={(event) =>
                    updateField("description", event.target.value)
                  }
                  maxLength={500}
                  placeholder="Describe when this template should be used..."
                />
              </label>

              <label style={labelStyle}>
                Email Subject *
                <input
                  style={fieldStyle}
                  value={form.subject}
                  onChange={(event) => updateField("subject", event.target.value)}
                  maxLength={250}
                  required
                  placeholder="Your email subject line"
                />
              </label>

              <label style={labelStyle}>
                Preview Text
                <input
                  style={fieldStyle}
                  value={form.preview_text}
                  onChange={(event) =>
                    updateField("preview_text", event.target.value)
                  }
                  maxLength={300}
                  placeholder="Short text displayed in the recipient's inbox..."
                />
              </label>

              <label style={labelStyle}>
                Reply-To Email
                <input
                  style={fieldStyle}
                  type="email"
                  value={form.reply_to}
                  onChange={(event) => updateField("reply_to", event.target.value)}
                  placeholder="reply@example.com"
                />
              </label>

              <label style={labelStyle}>
                HTML Email Content *
                <textarea
                  style={{
                    ...fieldStyle,
                    minHeight: 300,
                    resize: "vertical",
                    fontFamily: "monospace",
                    lineHeight: 1.5,
                  }}
                  value={form.html_content}
                  onChange={(event) =>
                    updateField("html_content", event.target.value)
                  }
                  required
                  placeholder="Paste or write the HTML email content here..."
                />
              </label>

              <label style={labelStyle}>
                Plain-Text Email Content
                <textarea
                  style={{
                    ...fieldStyle,
                    minHeight: 180,
                    resize: "vertical",
                  }}
                  value={form.text_content}
                  onChange={(event) =>
                    updateField("text_content", event.target.value)
                  }
                  placeholder="Plain-text version of the email..."
                />
              </label>

              <div
                style={{
                  padding: 12,
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  marginBottom: 20,
                }}
              >
                <strong style={{ fontSize: 13 }}>Safety reminder</strong>
                <p className="sq-subtitle" style={{ margin: "6px 0 0", fontSize: 12 }}>
                  Saving or editing a template only stores the template. It does not
                  send, schedule, or trigger any email.
                </p>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: 10,
                  flexWrap: "wrap",
                }}
              >
                <button
                  type="button"
                  className="sq-button-secondary"
                  onClick={closeEditor}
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
                      ? "Save Template Changes"
                      : "Create Template"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* HTML PREVIEW MODAL */}
      {previewOpen && previewTemplate && (
        <div style={overlayStyle}>
          <div
            style={{
              ...modalStyle,
              maxWidth: 1100,
            }}
          >
            <div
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
                  Email Preview
                </h2>

                <p className="sq-subtitle" style={{ marginTop: 7 }}>
                  {previewTemplate.name}
                </p>
              </div>

              <button
                type="button"
                className="sq-button-secondary"
                onClick={() => setPreviewOpen(false)}
              >
                Close Preview
              </button>
            </div>

            <div
              style={{
                padding: 16,
                border: "1px solid var(--border)",
                borderRadius: 12,
                marginBottom: 16,
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 800, opacity: 0.7 }}>
                SUBJECT
              </div>

              <div style={{ fontWeight: 800, marginTop: 5 }}>
                {previewTemplate.subject}
              </div>

              {previewTemplate.preview_text && (
                <>
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 800,
                      opacity: 0.7,
                      marginTop: 14,
                    }}
                  >
                    PREVIEW TEXT
                  </div>

                  <div className="sq-subtitle" style={{ marginTop: 5 }}>
                    {previewTemplate.preview_text}
                  </div>
                </>
              )}
            </div>

            <div
              style={{
                border: "1px solid var(--border)",
                borderRadius: 12,
                overflow: "hidden",
                background: "#ffffff",
              }}
            >
              <iframe
                title={`Preview: ${previewTemplate.name}`}
                srcDoc={previewTemplate.html_content || ""}
                sandbox=""
                style={{
                  display: "block",
                  width: "100%",
                  minHeight: 600,
                  border: 0,
                  background: "#ffffff",
                }}
              />
            </div>

            {previewTemplate.text_content && (
              <details style={{ marginTop: 16 }}>
                <summary style={{ cursor: "pointer", fontWeight: 800 }}>
                  View Plain-Text Version
                </summary>

                <pre
                  style={{
                    whiteSpace: "pre-wrap",
                    overflowWrap: "anywhere",
                    padding: 16,
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    marginTop: 10,
                    fontFamily: "inherit",
                  }}
                >
                  {previewTemplate.text_content}
                </pre>
              </details>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
