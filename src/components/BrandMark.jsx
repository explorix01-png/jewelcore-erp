import React from "react";

/** Gold diamond brand mark (same mark as Explorix Jewel ERP). `id` must be unique per page. */
export default function BrandMark({ size = 44, id = "jxGold" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" style={{ flex: "none" }}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d9b866" /><stop offset=".55" stopColor="#b8913f" /><stop offset="1" stopColor="#8f6f2c" />
        </linearGradient>
      </defs>
      <g fill="none" stroke={`url(#${id})`} strokeWidth="1.6" strokeLinejoin="round">
        <path d="M24 3 45 24 24 45 3 24Z" />
        <path d="M24 9.5 38.5 24 24 38.5 9.5 24Z" opacity=".6" />
        <path d="M17 19h14l3.5 4.5L24 34 13.5 23.5Z" />
        <path d="M17 19l4 4.5h6l4-4.5M13.5 23.5h21M21 23.5 24 34l3-10.5" />
      </g>
    </svg>
  );
}
