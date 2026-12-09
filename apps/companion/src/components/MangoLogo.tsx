/* eslint-disable @next/next/no-img-element */

export function MangoLogo({ height = 44 }: { height?: number }) {
  const width = Math.round((237 / 108) * height);
  return (
    <span className="mango-logo-wrap">
      <img
        src="/mango-logo-light.png"
        alt="Mango Consultant — Grow your success"
        width={width}
        height={height}
        className="mango-logo-img mango-logo-light"
      />
      <img
        src="/mango-logo-dark.png"
        alt="Mango Consultant — Grow your success"
        width={width}
        height={height}
        className="mango-logo-img mango-logo-dark"
      />
    </span>
  );
}
