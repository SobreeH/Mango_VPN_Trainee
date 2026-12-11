"use client";

import Link from "next/link";
import { MangoLogo } from "@/components/MangoLogo";

export interface ErrorBoundaryProps {
  error: Error & { digest?: string };
  reset: () => void;
}

const SAFE_DIGEST_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export default function CompanionError({ error, reset }: ErrorBoundaryProps) {
  const safeDigest =
    typeof error?.digest === "string" && SAFE_DIGEST_PATTERN.test(error.digest)
      ? error.digest
      : null;

  return (
    <div className="auth-page">
      <header className="auth-header">
        <div className="auth-brand-lockup logo-adapt">
          <MangoLogo height={40} />
          <div className="auth-brand-meta">
            <span className="auth-brand-name">MANGO VPN</span>
            <span className="auth-brand-company">Companion Portal</span>
          </div>
        </div>
      </header>

      <main id="main-content" className="error-boundary-main">
        <section
          className="auth-card error-boundary-card"
          role="alert"
          aria-live="assertive"
        >
          <span className="status-pill pill-warning">
            <span className="status-dot" aria-hidden="true" />
            Service Interrupted / ระบบขัดข้องชั่วคราว
          </span>

          <h1 className="error-boundary-title">
            เกิดข้อผิดพลาดในการโหลดหน้านี้ · Something went wrong
          </h1>

          <p className="auth-card-desc">
            ไม่สามารถแสดงข้อมูล Companion Portal ได้ชั่วคราว กรุณากดลองใหม่อีกครั้ง
            หรือกลับสู่หน้าหลัก (หากปัญหายังคงอยู่ กรุณาติดต่อฝ่ายไอที)
          </p>
          <p className="auth-card-desc">
            The Companion Portal encountered an unexpected error. Please try
            again or return to the home page. Contact IT Admin if the issue
            persists.
          </p>

          {safeDigest && (
            <p className="error-boundary-digest">
              Reference ID: <code className="mono-code">{safeDigest}</code>
            </p>
          )}

          <div className="error-boundary-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => reset()}
            >
              ลองใหม่ / Try again
            </button>
            <Link href="/" className="btn btn-secondary">
              กลับหน้าหลัก / Return home
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
