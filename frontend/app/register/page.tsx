"use client";

import { FormEvent, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { homeForRole, registerPatient, session } from "../../lib/api";

const passwordIssues = (pw: string): string[] => {
  const issues: string[] = [];
  if (pw.length < 12) issues.push("At least 12 characters");
  const classes =
    [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(pw))
      .length;
  if (classes < 3)
    issues.push("3 of: lowercase, uppercase, digit, symbol");
  return issues;
};

export default function RegisterPage() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const issues = useMemo(() => passwordIssues(password), [password]);
  const canSubmit =
    !busy &&
    email.length > 3 &&
    issues.length === 0 &&
    password === confirm;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("Passwords do not match");
      return;
    }
    setBusy(true);
    try {
      const result = await registerPatient({
        email: email.trim(),
        password,
        displayName: displayName.trim() || undefined,
      });
      session.set(result.token, result.user);
      router.replace(homeForRole(result.user.role));
    } catch (err: unknown) {
      setError((err as Error).message || "Registration failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth-shell">
      <div className="auth-card">
        <div className="auth-header">
          <h1>Create Patient Account</h1>
          <p className="badge">
            Privileged accounts (clinician/caregiver/admin) are created by an
            administrator.
          </p>
        </div>

        <form onSubmit={onSubmit}>
          <label>Display name</label>
          <input
            className="input"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Jane Doe"
          />

          <label>Email</label>
          <input
            className="input"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />

          <label>Password</label>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />

          <label>Confirm password</label>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />

          {issues.length > 0 && password.length > 0 && (
            <ul className="issues">
              {issues.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          )}

          {confirm.length > 0 && password !== confirm && (
            <p className="error" style={{ marginTop: 4 }}>
              Passwords do not match
            </p>
          )}

          {error && <p className="error">{error}</p>}

          <button className="button" type="submit" disabled={!canSubmit}>
            {busy ? "Creating..." : "Create Account"}
          </button>
        </form>

        <p className="muted">
          Already have an account?{" "}
          <Link href="/login" className="link">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
