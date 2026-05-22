"use client";

import Link from "next/link";
import { Role, SessionUser } from "../lib/api";

type Props = {
  title: string;
  subtitle?: string;
  user: SessionUser;
  onSignOut: () => void;
};

const roleLabel: Record<Role, string> = {
  admin: "Admin / Owner",
  doctor: "Clinician",
  caregiver: "Caregiver",
  patient: "Patient",
};

export default function Topbar({ title, subtitle, user, onSignOut }: Props) {
  return (
    <header>
      <div>
        <h1>{title}</h1>
        <p className="badge">
          {roleLabel[user.role]} &middot; {user.email}
          {subtitle ? ` \u00b7 ${subtitle}` : ""}
        </p>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <Link className="button secondary" href="/">
          Home
        </Link>
        <button className="button" onClick={onSignOut}>
          Sign Out
        </button>
      </div>
    </header>
  );
}
