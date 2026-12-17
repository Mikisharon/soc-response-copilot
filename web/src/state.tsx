// Session-wide state: who the visitor is playing, the autonomy level, and the "what changed" banner.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, newSession } from "./api";
import type { AutonomyChange, Level, Role } from "./types";

const ROLE_KEY = "soc-copilot.role";

interface AppState {
  ready: boolean;
  offline: string | null;
  role: Role;
  setRole: (role: Role) => void;
  level: Level | null;
  changeLevel: (level: Level) => Promise<void>;
  changing: boolean;
  banner: (AutonomyChange & { from: Level }) | null;
  dismissBanner: () => void;
  /** Bumped after any change, so open pages reload what they show. */
  revision: number;
  bump: () => void;
  resetDemo: () => Promise<void>;
  error: string | null;
  setError: (message: string | null) => void;
}

const Context = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [offline, setOffline] = useState<string | null>(null);
  const [role, setRoleState] = useState<Role>(() => (localStorage.getItem(ROLE_KEY) === "lead" ? "lead" : "analyst"));
  const [level, setLevel] = useState<Level | null>(null);
  const [changing, setChanging] = useState(false);
  const [banner, setBanner] = useState<AppState["banner"]>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.session()
      .then((s) => setLevel(s.level))
      .catch((e: Error) => setOffline(e.message))
      .finally(() => setReady(true));
  }, []);

  const setRole = useCallback((next: Role) => {
    localStorage.setItem(ROLE_KEY, next);
    setRoleState(next);
  }, []);
  const bump = useCallback(() => setRevision((r) => r + 1), []);

  const changeLevel = useCallback(async (next: Level) => {
    if (!level || next === level) return;
    setChanging(true);
    try {
      const result = await api.autonomy(next, role);
      setBanner({ ...result, from: level });
      setLevel(result.level);
      bump();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setChanging(false);
    }
  }, [level, role, bump]);

  const resetDemo = useCallback(async () => {
    const created = await newSession();
    setLevel(created.level);
    setBanner(null);
    bump();
    location.hash = "#/";
  }, [bump]);

  const value = useMemo<AppState>(() => ({
    ready, offline, role, setRole, level, changeLevel, changing, banner, dismissBanner: () => setBanner(null),
    revision, bump, resetDemo, error, setError,
  }), [ready, offline, role, setRole, level, changeLevel, changing, banner, revision, bump, resetDemo, error]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useApp(): AppState {
  const value = useContext(Context);
  if (!value) throw new Error("useApp outside AppProvider");
  return value;
}
