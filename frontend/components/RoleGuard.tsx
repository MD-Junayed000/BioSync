"use client";

import { ReactNode, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Role,
  SessionUser,
  getMe,
  homeForRole,
  logout,
  session,
} from "../lib/api";

type Props = {
  allow: Role[];
  children: (ctx: { user: SessionUser; token: string; signOut: () => void }) => ReactNode;
};

export default function RoleGuard({ allow, children }: Props) {
  const router = useRouter();
  // Capture `allow` in a ref so the effect doesn't re-run when the parent
  // re-renders and creates a new array reference with the same values.
  const allowRef = useRef(allow);
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ready"; user: SessionUser; token: string }
    | { kind: "redirect" }
  >({ kind: "loading" });

  useEffect(() => {
    const token = session.getToken();
    if (!token) {
      router.replace("/login");
      return;
    }
    getMe(token)
      .then(({ user }) => {
        if (!allowRef.current.includes(user.role)) {
          router.replace(homeForRole(user.role));
          setState({ kind: "redirect" });
          return;
        }
        session.set(token, user);
        setState({ kind: "ready", user, token });
      })
      .catch(() => {
        session.clear();
        router.replace("/login");
      });
  }, [router]);

  if (state.kind !== "ready") {
    return (
      <main>
        <p className="badge">Loading...</p>
      </main>
    );
  }

  const signOut = async () => {
    await logout();
    router.replace("/login");
  };

  return <>{children({ user: state.user, token: state.token, signOut })}</>;
}
