
"use client";

import { useSearchParams } from "next/navigation";
import { useState, Suspense } from "react";

function UnsubscribeContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");

  const [loading, setLoading] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");

  async function handleUnsubscribe() {
    if (!token) {
      setError("This unsubscribe link is invalid or incomplete.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/email/unsubscribe", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token }),
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        setError(
          result.message ||
            "We couldn't process your request. Please try again."
        );
        return;
      }

      setCompleted(true);
    } catch {
      setError(
        "A network error occurred. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#f8fafc] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-lg border border-gray-100 p-8 text-center">
        <div className="mb-6 flex justify-center">
          <div className="w-16 h-16 rounded-full bg-teal-50 flex items-center justify-center">
            <span className="text-3xl">
              {completed ? "✓" : "✉"}
            </span>
          </div>
        </div>

        <h1 className="text-2xl font-bold text-gray-900 mb-3">
          {completed
            ? "You've been unsubscribed"
            : "Email Preferences"}
        </h1>

        {completed ? (
          <>
            <p className="text-gray-600 leading-7 mb-6">
              Your email address has been removed from our
              automated email list. You will no longer receive
              our automated welcome, activation, or
              re-engagement emails.
            </p>

            <p className="text-sm text-gray-500">
              Thank you for being part of Sahaba Quest.
            </p>
          </>
        ) : (
          <>
            <p className="text-gray-600 leading-7 mb-6">
              We're sorry to see you go. Confirm below if you
              no longer wish to receive automated emails
              from Sahaba Quest.
            </p>

            {!token && (
              <p className="text-sm text-red-600 mb-4">
                This unsubscribe link is invalid or incomplete.
              </p>
            )}

            {error && (
              <div className="mb-4 rounded-lg bg-red-50 border border-red-100 p-3 text-sm text-red-700">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleUnsubscribe}
              disabled={!token || loading}
              className="w-full rounded-xl bg-[#0f766e] hover:bg-[#115e59] disabled:bg-gray-300 disabled:cursor-not-allowed text-white font-semibold py-3 px-5 transition-colors"
            >
              {loading
                ? "Processing..."
                : "Confirm Unsubscribe"}
            </button>

            <p className="text-xs text-gray-500 mt-5">
              If you change your mind, you can continue
              visiting Sahaba Quest without subscribing
              to automated emails.
            </p>
          </>
        )}

        <div className="border-t border-gray-100 mt-7 pt-5">
          <a
            href="https://www.sahabaquest.com.ng"
            className="text-[#0f766e] hover:underline text-sm font-medium"
          >
            Return to Sahaba Quest
          </a>
        </div>
      </div>
    </main>
  );
}

export default function UnsubscribePage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen flex items-center justify-center bg-[#f8fafc]">
          <p className="text-gray-500">Loading...</p>
        </main>
      }
    >
      <UnsubscribeContent />
    </Suspense>
  );
}
