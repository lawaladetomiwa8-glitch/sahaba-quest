
import "server-only";

type SendEmailAttachment = {
  filename: string;
  content: string;
  contentType?: string;
};

type SendEmailParams = {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string | string[];
  attachments?: SendEmailAttachment[];
};

type SendEmailResult = {
  success: boolean;
  id?: string;
  error?: string;

  // New outcome classification
  outcome?: "success" | "failed" | "uncertain";

  // True when the email may have been accepted by Resend,
  // but we cannot safely confirm the outcome.
  uncertain?: boolean;
};

export async function sendEmail({
  to,
  subject,
  html,
  text,
  replyTo,
  attachments,
}: SendEmailParams): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL;

  if (!apiKey) {
    console.error(
      "RESEND_API_KEY is missing from environment variables."
    );

    return {
      success: false,
      outcome: "failed",
      uncertain: false,
      error: "Resend API key is not configured.",
    };
  }

  if (!fromEmail) {
    console.error(
      "RESEND_FROM_EMAIL is missing from environment variables."
    );

    return {
      success: false,
      outcome: "failed",
      uncertain: false,
      error: "Resend sender email is not configured.",
    };
  }

  try {
    const payload: Record<string, unknown> = {
      from: fromEmail,
      to: Array.isArray(to) ? to : [to],
      subject,
      html,
    };

    if (text) {
      payload.text = text;
    }

    if (replyTo) {
      payload.reply_to = replyTo;
    }

    if (attachments && attachments.length > 0) {
      payload.attachments = attachments.map(
        (attachment) => ({
          filename: attachment.filename,
          content: attachment.content,
          ...(attachment.contentType
            ? {
                content_type: attachment.contentType,
              }
            : {}),
        })
      );
    }

    const response = await fetch(
      "https://api.resend.com/emails",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
      }
    );

    let data: any;

    try {
      data = await response.json();
    } catch {
      data = null;
    }

    // Confirmed successful HTTP response.
    if (response.ok) {
      return {
        success: true,
        outcome: "success",
        uncertain: false,
        id: data?.id,
      };
    }

    const errorMessage =
      data?.message ||
      data?.error ||
      `Resend returned HTTP ${response.status}.`;

    console.error("Resend email error:", {
      status: response.status,
      data,
    });

    // Server-side errors can be ambiguous: the provider may have
    // processed the request before encountering or returning an error.
    if (response.status >= 500) {
      return {
        success: false,
        outcome: "uncertain",
        uncertain: true,
        error: errorMessage,
      };
    }

    // A 408 Request Timeout is treated conservatively.
    if (response.status === 408) {
      return {
        success: false,
        outcome: "uncertain",
        uncertain: true,
        error: errorMessage,
      };
    }

    // Other non-success HTTP responses are treated as rejected requests.
    return {
      success: false,
      outcome: "failed",
      uncertain: false,
      error: errorMessage,
    };
  } catch (error) {
    // A network exception does not prove that Resend failed to accept
    // the request. The connection may have been lost after acceptance.
    console.error("Resend request outcome is uncertain:", error);

    return {
      success: false,
      outcome: "uncertain",
      uncertain: true,
      error:
        error instanceof Error
          ? error.message
          : "Network error: email delivery outcome is uncertain.",
    };
  }
}
