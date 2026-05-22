export const apiGet = async (baseUrl: string, path: string, token?: string) => {
  const res = await fetch(`${baseUrl}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) {
    throw new Error(await res.text());
  }
  return res.json();
};

export const apiPost = async (
  baseUrl: string,
  path: string,
  body: unknown,
  token?: string,
) => {
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(await res.text());
  }
  return res.json();
};

export const login = async (
  baseUrl: string,
  email: string,
  password: string,
) => {
  return apiPost(baseUrl, "/auth/login", { email, password });
};

export const registerUser = async (
  baseUrl: string,
  payload: { email: string; password: string; displayName?: string },
) => {
  return apiPost(baseUrl, "/auth/register", {
    email: payload.email,
    password: payload.password,
    role: "patient",
    displayName: payload.displayName,
  });
};

export const getMe = async (baseUrl: string, token: string) => {
  return apiGet(baseUrl, "/auth/me", token);
};
