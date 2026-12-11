"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import MuslimAd from "@/components/MuslimAd";

/**
 * Displays a Muslim Ad Network Medium Rectangle after each page navigation.
 * The popup is intentionally controlled by pathname changes, so closing it
 * only dismisses it for the current page. A new page visit opens it again.
 */
export default function GlobalAdPopup() {
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    setIsOpen(false);

    const timeoutId = window.setTimeout(() => {
      setIsOpen(true);
    }, 2000);

    return () => window.clearTimeout(timeoutId);
  }, [pathname]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="sq-ad-popup-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setIsOpen(false);
      }}
    >
      <section
        className="sq-ad-popup"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sq-ad-popup-title"
      >
        <div className="sq-ad-popup-header">
          <p id="sq-ad-popup-title">Advertisement</p>
          <button
            type="button"
            className="sq-ad-popup-close"
            aria-label="Close advertisement"
            onClick={() => setIsOpen(false)}
          >
            <span aria-hidden="true">&times;</span>
          </button>
        </div>

        <div className="sq-ad-popup-content">
          <MuslimAd size="medium" className="sq-ad-popup-placement" />
        </div>
      </section>

      <style jsx>{`
        .sq-ad-popup-backdrop {
          position: fixed;
          inset: 0;
          z-index: 99999;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
          background: rgba(15, 23, 42, 0.72);
          animation: sq-ad-fade-in 180ms ease-out;
        }

        .sq-ad-popup {
          position: relative;
          box-sizing: border-box;
          width: min(100%, 380px);
          max-height: calc(100dvh - 32px);
          overflow: auto;
          border: 1px solid rgba(148, 163, 184, 0.25);
          border-radius: 16px;
          background: #ffffff;
          box-shadow: 0 24px 80px rgba(0, 0, 0, 0.35);
          animation: sq-ad-pop-in 220ms ease-out;
        }

        .sq-ad-popup-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          min-height: 42px;
          padding: 8px 12px 8px 16px;
          border-bottom: 1px solid #e2e8f0;
        }

        .sq-ad-popup-header p {
          margin: 0;
          color: #64748b;
          font-size: 11px;
          font-weight: 600;
          letter-spacing: 0.06em;
          text-transform: uppercase;
        }

        .sq-ad-popup-close {
          display: inline-flex;
          width: 32px;
          height: 32px;
          align-items: center;
          justify-content: center;
          border: 0;
          border-radius: 999px;
          background: #f1f5f9;
          color: #0f172a;
          cursor: pointer;
          font-size: 25px;
          line-height: 1;
        }

        .sq-ad-popup-close:hover {
          background: #e2e8f0;
        }

        .sq-ad-popup-close:focus-visible {
          outline: 3px solid #0f766e;
          outline-offset: 2px;
        }

        .sq-ad-popup-content {
          display: flex;
          justify-content: center;
          padding: 8px 10px 12px;
        }

        .sq-ad-popup-content :global(.sq-ad-popup-placement) {
          margin: 0;
          padding: 0;
        }

        @keyframes sq-ad-fade-in {
          from { opacity: 0; }
          to { opacity: 1; }
        }

        @keyframes sq-ad-pop-in {
          from { opacity: 0; transform: translateY(8px) scale(0.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }

        @media (prefers-reduced-motion: reduce) {
          .sq-ad-popup-backdrop,
          .sq-ad-popup {
            animation: none;
          }
        }
      `}</style>
    </div>
  );
}
