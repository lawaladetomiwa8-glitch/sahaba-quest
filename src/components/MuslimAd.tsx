"use client";

import { useEffect, useRef } from "react";

type MuslimAdSize =
  | "medium"
  | "halfPage"
  | "leaderboard"
  | "wideSkyscraper"
  | "xxLargeBanner";

type MuslimAdProps = {
  size: MuslimAdSize;
  className?: string;
};

const AD_CONFIG: Record<
  MuslimAdSize,
  { key: string; width: number; height: number }
> = {
  // Updated Sahaba Quest Medium Rectangle tag
  medium: {
    key: "337c5d18893f053188cd0f543346172e",
    width: 300,
    height: 250,
  },
  // 300 x 600 Half Page Ad
  halfPage: {
    key: "c46d44f61708abebc5c88e1d46b07ab5",
    width: 300,
    height: 600,
  },
  // 728 x 90 Leaderboard
  leaderboard: {
    key: "b29070f20a2ec04b7d4ce6e21c55aa7d",
    width: 728,
    height: 90,
  },
  // 160 x 600 Wide Skyscraper
  wideSkyscraper: {
    key: "2ca52fbd0c369803aa10599a20817188",
    width: 160,
    height: 600,
  },
  // 320 x 50 XX-Large Image Banner
  xxLargeBanner: {
    key: "ddb9c3d90ae661d4eaa2492ca6079fd9",
    width: 320,
    height: 50,
  },
};

const SCRIPT_URL = "https://cdn77.aj2742.top/dcfc6ab7.js";
const ATTRIBUTION_URL = "https://www.muslimadnetwork.com/?pub=sahabaquest";

export default function MuslimAd({
  size,
  className = "",
}: MuslimAdProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const config = AD_CONFIG[size];

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Clear this placement before mounting its current ad tag.
    container.replaceChildren();

    const ad = document.createElement("ins");
    ad.className = "bbbac5e5";
    ad.dataset.key = config.key;
    ad.style.display = "block";
    ad.style.width = `${config.width}px`;
    ad.style.height = `${config.height}px`;
    ad.style.maxWidth = "100%";

    container.appendChild(ad);

    // Keep the provider's script after the ad element, as in its supplied tag.
    const script = document.createElement("script");
    script.async = true;
    script.src = SCRIPT_URL;
    container.appendChild(script);

    return () => {
      container.replaceChildren();
    };
  }, [config.key, config.width, config.height]);

  return (
    <section
      className={`muslim-ad-container ${className}`.trim()}
      aria-label="Advertisement"
    >
      <div
        ref={containerRef}
        className="muslim-ad-slot"
        style={{
          width: "100%",
          maxWidth: `${config.width}px`,
          minHeight: `${config.height}px`,
        }}
      />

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
          box-sizing: border-box;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          width: 100%;
          min-width: 0;
          margin: 20px auto;
          padding: 8px;
        }

        .muslim-ad-slot {
          box-sizing: border-box;
          display: flex;
          align-items: flex-start;
          justify-content: center;
          min-width: 0;
          overflow: hidden;
        }

        .muslim-ad-slot :global(ins) {
          flex: 0 0 auto;
          max-width: 100% !important;
        }

        .muslim-ad-credit {
          margin: 7px 0 0;
          font-size: 10px;
          line-height: 1.4;
          text-align: center;
        }

        .muslim-ad-credit a {
          color: #64748b;
          text-decoration: none;
        }
      `}</style>
    </section>
  );
}
