
"use client";

import { useEffect, useRef } from "react";

type MuslimAdProps = {
  size: "medium" | "halfPage";
  className?: string;
};

const AD_CONFIG = {
  medium: {
    key: "f116caced1b945dfa7bbd73332b60f92",
    width: 300,
    height: 250,
  },
  halfPage: {
    key: "c46d44f61708abebc5c88e1d46b07ab5",
    width: 300,
    height: 600,
  },
};

const SCRIPT_URL = "https://cdn77.aj2742.top/dcfc6ab7.js";
const ATTRIBUTION_URL =
  "https://www.muslimadnetwork.com/?pub=sahabaquest";

export default function MuslimAd({
  size,
  className = "",
}: MuslimAdProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const config = AD_CONFIG[size];

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    container.innerHTML = "";

    const ad = document.createElement("ins");
    ad.className = "bbbac5e5";
    ad.dataset.key = config.key;
    ad.style.display = "block";
    ad.style.width = `${config.width}px`;
    ad.style.height = `${config.height}px`;
    ad.style.maxWidth = "100%";

    container.appendChild(ad);

    const script = document.createElement("script");
    script.async = true;
    script.src = SCRIPT_URL;
    container.appendChild(script);

    return () => {
      container.innerHTML = "";
    };
  }, [config.key, config.width, config.height]);

  return (
    <section
      className={`muslim-ad-container ${className}`}
      aria-label="Advertisement"
    >
      <div ref={containerRef} className="muslim-ad-slot" />

      <p className="muslim-ad-credit">
        <a
          href={ATTRIBUTION_URL}
          title="Advertise and Market to Muslims"
          target="_blank"
          rel="noopener noreferrer"
        >
          Ads by Muslim Ad Network
        </a>
      </p>

      <style jsx>{`
        .muslim-ad-container {
          width: 100%;
          min-width: 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          overflow: hidden;
          margin: 24px auto;
          padding: 12px;
          box-sizing: border-box;
        }

        .muslim-ad-slot {
          width: 100%;
          max-width: ${config.width}px;
          min-height: ${config.height}px;
          display: flex;
          align-items: center;
          justify-content: center;
          overflow: hidden;
        }

        .muslim-ad-slot :global(ins) {
          max-width: 100% !important;
        }

        .muslim-ad-credit {
          margin: 7px 0 0;
          font-size: 10px;
          text-align: center;
        }

        .muslim-ad-credit a {
          color: #64748b;
          text-decoration: none;
        }

        @media (max-width: 360px) {
          .muslim-ad-container {
            padding: 4px;
          }

          .muslim-ad-slot {
            transform: scale(0.96);
            transform-origin: top center;
          }
        }
      `}</style>
    </section>
  );
}
