import { useId } from "react";

export function MangoLogo({ height = 34 }: { height?: number }) {
  const uid = useId();
  const topGradId = `${uid}-leaf-top`;
  const sideGradId = `${uid}-leaf-side`;
  const width = Math.round((188 / 64) * height);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 188 64"
      width={width}
      height={height}
      role="img"
      aria-label="Mango Consultant — Grow your success"
    >
      <defs>
        <linearGradient id={topGradId} x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#86C341" />
          <stop offset="55%" stopColor="#68BB45" />
          <stop offset="100%" stopColor="#4E9F36" />
        </linearGradient>
        <linearGradient id={sideGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#86C341" />
          <stop offset="100%" stopColor="#4E9F36" />
        </linearGradient>
      </defs>
      <text
        x="6"
        y="42"
        fontFamily="'Segoe UI', system-ui, -apple-system, Helvetica, Arial, sans-serif"
        fontSize="40"
        fontWeight="800"
        letterSpacing="-0.04em"
        fill="var(--mango-text-primary, #231F20)"
      >
        mango
      </text>
      <text
        x="8"
        y="57"
        fontFamily="'Segoe UI', system-ui, -apple-system, Helvetica, Arial, sans-serif"
        fontSize="11.5"
        fontWeight="600"
        letterSpacing="-0.01em"
        fill="var(--mango-text-primary, #231F20)"
      >
        Grow your success
      </text>
      <path
        d="M153 26 C150 14, 161 5, 174 3 C176 14, 169 26, 155 27 Z"
        fill={`url(#${topGradId})`}
      />
      <path
        d="M159 29 C168 25, 180 30, 184 39 C174 41, 162 38, 159 29 Z"
        fill={`url(#${sideGradId})`}
      />
    </svg>
  );
}
