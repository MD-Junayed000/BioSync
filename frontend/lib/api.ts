// When the frontend is served behind a reverse proxy (nginx) on the same
// origin, we want relative paths so the browser hits the same host.
//   - In dev, set NEXT_PUBLIC_API_BASE_URL=http://localhost:4000 explicitly.
//   - In nginx mode, leave it empty so we use "" (same origin) and the proxy
//     routes /api/* and /ws to the backend container.
const rawApi = process.env.NEXT_PUBLIC_API_BASE_URL;
const rawWs = process.env.NEXT_PUBLIC_WS_URL;

export const API_BASE = rawApi ?? "http://localhost:4000";
export const WS_BASE = rawWs ?? "ws://localhost:4000";

/**
 * Build the WebSocket URL for the live vitals feed.
 *
 * Three modes:
 *   - rawWs is set         -> use it verbatim (dev / direct-mode)
 *   - rawWs is empty + browser -> derive wss://host/ws or ws://host/ws
 *                                 (nginx prod mode; /ws is proxied to the
 *                                 backend by docker-compose.prod.yml)
 *   - server-side render   -> return "" (SSR never opens a socket)
 */
export const wsUrl = (token: string): string => {
  const tokenQs = `?token=${encodeURIComponent(token)}`;
  if (rawWs) return `${rawWs}/ws${tokenQs}`;
  if (typeof window !== "undefined") {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}/ws${tokenQs}`;
  }
  return "";
};

export type Role = "admin" | "doctor" | "caregiver" | "patient";

export type SessionUser = {
  id: string;
  email: string;
  role: Role;
  orgId: string | null;
  patientId: string | null;
};

const TOKEN_KEY = "shm.token";
const USER_KEY = "shm.user";

export const session = {
  getToken(): string | null {
    if (typeof window === "undefined") return null;
    return window.localStorage.getItem(TOKEN_KEY);
  },
  getUser(): SessionUser | null {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  },
  set(token: string, user: SessionUser) {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(TOKEN_KEY, token);
    window.localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  clear() {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(USER_KEY);
  },
};

const handle = async (res: Response) => {
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const msg =
      (data && (data.error || data.message)) || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
};

export const apiGet = async (path: string, token?: string) => {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  return handle(res);
};

export const apiPost = async (
  path: string,
  body: unknown,
  token?: string,
) => {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return handle(res);
};

export const login = (email: string, password: string) =>
  apiPost("/auth/login", { email, password }) as Promise<{
    token: string;
    user: SessionUser;
  }>;

export const registerPatient = (payload: {
  email: string;
  password: string;
  displayName?: string;
}) =>
  apiPost("/auth/register", payload) as Promise<{
    token: string;
    user: SessionUser;
  }>;

export const getMe = (token: string) =>
  apiGet("/auth/me", token) as Promise<{ user: SessionUser }>;

export const logout = async () => {
  const token = session.getToken();
  if (token) {
    try {
      await apiPost("/auth/logout", {}, token);
    } catch (_err) {
      // best-effort: server-side audit only
    }
  }
  session.clear();
};

export const homeForRole = (role: Role): string => {
  switch (role) {
    case "admin":
      return "/admin";
    case "doctor":
      return "/clinician";
    case "caregiver":
      return "/caregiver";
    case "patient":
    default:
      return "/patient";
  }
};
