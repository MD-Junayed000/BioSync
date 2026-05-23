"use client";

import { FormEvent, Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { apiPost, homeForRole, session } from "../../../lib/api";

// Caregiver invite acceptance page.
//
// The patient invite email links here with `?token=<oneTimeToken>`. We POST
// the token (plus a chosen password if the email is brand new) to
// /caregivers/accept. The backend either creates a fresh caregiver user or
// links the existing account, then returns a JWT so the caregiver can land
// straight on /caregiver.

export default function CaregiverAcceptPage() {
  return (
    <Suspense fallback={<main><p className="badge">Loading...</p></main>}>
      <CaregiverAcceptInner />
    </Suspense>
  );
}

function CaregiverAcceptInner() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params?.get("token") || "";

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password && password !== confirm) {
      setError("Passwords do not match");
      return;
    }
    setBusy(true);
    try {
      // Send password only if the user typed one; the backend uses it to
      // create a fresh caregiver account when the email is unknown. If
      // the caregiver already has an account, password is ignored.
      const body: Record<string, string> = { token };
      if (password) body.password = password;
      const r = await apiPost("/caregivers/accept", body);
      session.set(r.token, r.user);
      router.replace(homeForRole(r.user.role));
    } catch (err) {
      setError((err as Error).message || "Could not accept invite");
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <main className="auth-shell">
        <div className="auth-card">
          <h1>Invitation link is incomplete</h1>
          <p className="muted">Open the exact link from the invitation email.</p>
          <Link href="/login" className="button">Go to sign in</Link>
        </div>
      </main>
    );
  }

  return (
    <main className="auth-shell">
      <div className="auth-card">
        <h1>Accept caregiver invitation</h1>
        <p className="muted">
          You were invited to be a caregiver. Set a password to create your
          account, or leave it blank if you already have one — we will link
          your existing account.
        </p>

        <form onSubmit={submit}>
          <label>Password (only if you do not have an account yet)</label>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="12+ chars, 3 of: lowercase / uppercase / digit / symbol"
          />
          <label>Confirm password</label>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />

          {error && <p className="error">{error}</p>}

          <button className="button" type="submit" disabled={busy}>
            {busy ? "Accepting..." : "Accept invitation"}
          </button>
        </form>

        <p className="muted">
          <Link href="/login" className="link">Cancel and sign in instead</Link>
        </p>
      </div>
    </main>
  );
}
