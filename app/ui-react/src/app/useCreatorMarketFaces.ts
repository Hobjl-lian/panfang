import { useEffect, useRef } from "react";
import { useAppCtx } from "./AppContext";

export function useCreatorMarketFaces(home: boolean, deviceKey: string) {
  const { marketFaces, loadMarket } = useAppCtx();
  const requested = useRef<string | null>(null);
  useEffect(() => {
    if (!home || requested.current === deviceKey) return;
    requested.current = deviceKey;
    void loadMarket(true);
  }, [home, deviceKey, loadMarket]);
  return marketFaces;
}
