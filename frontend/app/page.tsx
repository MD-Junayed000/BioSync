"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { homeForRole, session } from "../lib/api";

export default function Page() {
  const router = useRouter();

  useEffect(() => {
    const token = session.getToken();
    const user = session.getUser();
    if (token && user) {
      router.replace(homeForRole(user.role));
    } else {
      router.replace("/login");
    }
  }, [router]);

  return (
    <main>
      <p className="badge">Loading...</p>
    </main>
  );
}
