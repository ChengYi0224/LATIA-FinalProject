"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Banner } from "@/components/banner";
import { signInAdmin } from "@/components/client/supabase-browser";

export function AdminLoginScreen() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [shaking, setShaking] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const triggerShake = () => {
    setShaking(false);
    window.requestAnimationFrame(() => {
      setShaking(true);
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError("填寫信箱與密碼");
      triggerShake();
      return;
    }

    setSubmitting(true);
    setError(null);
    const result = await signInAdmin(trimmedEmail, password);
    setSubmitting(false);

    if (!result.ok) {
      setError(result.message);
      triggerShake();
      return;
    }

    router.replace("/admin");
    router.refresh();
  };

  return (
    <div className="flex flex-1 flex-col justify-between">
      <div className="pt-8" />

      <div className="w-full">
        <h1 className="stagger-item mb-6 text-center text-[28px] font-semibold tracking-[-0.02em] text-[var(--text)]">
          後台登入
        </h1>

        <div
          className={`glow-frame stagger-item rounded-[var(--r-card)] bg-[var(--surface)] p-5 ${
            shaking ? "is-shaking" : ""
          }`}
          style={{ "--i": 1 } as React.CSSProperties}
          onAnimationEnd={(event) => {
            if (event.animationName === "shake") {
              setShaking(false);
            }
          }}
        >
          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-[var(--muted)]">
                Email
              </span>
              <input
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                placeholder="admin@example.com"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (error) {
                    setError(null);
                  }
                }}
                className="input-field"
                disabled={submitting}
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-[var(--muted)]">
                密碼
              </span>
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                placeholder="密碼"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (error) {
                    setError(null);
                  }
                }}
                className="input-field"
                disabled={submitting}
              />
            </label>

            {error ? <Banner tone="error">{error}</Banner> : null}

            <button
              type="submit"
              disabled={submitting}
              className="btn-base btn-primary mt-1 w-full"
            >
              {submitting ? "登入中" : "登入"}
            </button>
          </form>
        </div>
      </div>

      <div className="flex justify-center pt-8 pb-1">
        <Link
          href="/"
          className="text-[13px] text-[var(--muted)] transition-colors hover:text-[var(--text)]"
        >
          回首頁
        </Link>
      </div>
    </div>
  );
}
