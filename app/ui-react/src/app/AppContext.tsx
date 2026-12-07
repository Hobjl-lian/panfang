import { createContext, useContext } from "react";
import type { AppCtx } from "../App";

export const AppContext = createContext<AppCtx | null>(null);

export function useAppCtx(): AppCtx {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useAppCtx must be used within AppContext.Provider");
  }
  return ctx;
}
