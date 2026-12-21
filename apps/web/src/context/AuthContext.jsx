import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api } from "../lib/api";

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // Re-reads the signed-in user (after a name or email change); signs out locally if the session is gone
  const refresh = useCallback(
    () => api.get("/auth/me").then((r) => setUser(r.user)).catch(() => setUser(null)),
    [],
  );

  useEffect(() => {
    refresh().finally(() => setLoading(false));
  }, [refresh]);

  const login = useCallback(async (email, password) => {
    const r = await api.post("/auth/login", { email, password });
    setUser(r.user);
  }, []);

  // Registering does NOT log in: the person must verify their email first
  const register = useCallback(
    (name, email, password) => api.post("/auth/register", { name, email, password }),
    [],
  );

  const verifyEmail = useCallback(async (token) => {
    const r = await api.post("/auth/verify-email", { token });
    setUser(r.user);
  }, []);

  const resendVerification = useCallback((email) => api.post("/auth/resend-verification", { email }), []);

  const logout = useCallback(async () => {
    await api.post("/auth/logout");
    setUser(null);
  }, []);

  // Used after the account is deleted: the server already cleared the cookie
  const clearUser = useCallback(() => setUser(null), []);

  return (
    <AuthCtx.Provider
      value={{ user, loading, login, register, verifyEmail, resendVerification, logout, refresh, clearUser }}
    >
      {children}
    </AuthCtx.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}