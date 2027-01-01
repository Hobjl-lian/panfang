import { createContext, useContext, useLayoutEffect, useRef } from "react";

// 放在转场层上方。退出层复用旧 React 元素时也能收到最新的暂停状态。
export const CreatorPlaybackPaused = createContext(false);

export function useCreatorPaused(paused = false) {
  const covered = useContext(CreatorPlaybackPaused);
  return covered || paused;
}

// 首次读作品等到入场结束。已落稳后再开关弹窗，不打断任务查询或重复读列表。
export function useCreatorHomeReady(home: boolean, paused: boolean) {
  const blocked = useCreatorPaused(paused);
  const started = useRef(false);
  const ready = home && (started.current || !blocked);
  useLayoutEffect(() => {
    started.current = ready;
  }, [ready]);
  return ready;
}
