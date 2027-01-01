type Entry = { panfang: true; route: string; entryId: number; overlay?: "modal" | "device-drawer" };
type Write = { kind: "push" | "replace"; entry: Entry };
type Back = { kind: "back"; target: Entry; count: number; dispatch?: () => void };

/**
 * 页面决定要去哪里，浏览器一次只执行一个异步回退。其间的压页、替换也排队，
 * 否则它们会改到尚未离开的那一层。每个槽位都有独立身份，同名路由也不例外。
 */
export function createNavigationHistory(browser: History) {
  let nextId = 0;
  const entries: Entry[] = [];
  const queue: (Write | Back)[] = [];
  let waiting = false;

  function drain() {
    while (!waiting && queue.length) {
      const op = queue[0];
      if (op.kind === "back") {
        waiting = true;
        try {
          if (op.count === 1) browser.back();
          else browser.go(-op.count);
          return;
        } catch {
          waiting = false;
          queue.shift();
          op.dispatch?.();
        }
      } else {
        queue.shift();
        try {
          const url = "#" + op.entry.route;
          if (op.kind === "push") browser.pushState(op.entry, "", url);
          else browser.replaceState(op.entry, "", url);
        } catch {
          // 无 History 支持时仍保留应用内逐层返回。
        }
      }
    }
  }

  function write(kind: Write["kind"], route: string, overlay?: Entry["overlay"]) {
    const entry: Entry = { panfang: true, route, entryId: ++nextId, overlay };
    if (kind === "replace") entries.pop();
    entries.push(entry);
    queue.push({ kind, entry });
    drain();
  }

  function back(count = 1, dispatch?: () => void) {
    const steps = Math.min(count, entries.length - 1);
    if (steps <= 0) return dispatch?.();
    entries.splice(-steps);
    queue.push({ kind: "back", count: steps, target: entries[entries.length - 1], dispatch });
    drain();
  }

  return {
    get depth() { return entries.length - 1; },
    push: (route: string, overlay?: Entry["overlay"]) => write("push", route, overlay),
    replace: (route: string) => write("replace", route),
    back,
    // 工作台顶栏交由系统返回守卫处理（含未保存确认），也必须排在进度页的历史调整之后。
    requestBack(fallback: () => void) {
      back(1, fallback);
    },
    reset(stack: string[]) {
      back(entries.length - 1);
      write("replace", stack[0]);
      for (const route of stack.slice(1)) write("push", route);
    },
    /** true 表示应用已处理或旧实例的迟到通知，false 才交给系统返回守卫。 */
    consume(state: Partial<Entry> | null) {
      const id = state?.entryId;
      if (waiting) {
        // 连续回退可能合并或先收到更深的落点。只认领连续回退，不跨过新写入。
        for (let i = 0; i < queue.length; i++) {
          const op = queue[i];
          if (op.kind !== "back" || (i > 0 && op.dispatch)) break;
          const matches = id != null ? id === op.target.entryId : !state?.route || state.route === op.target.route;
          if (!matches) {
            if (op.dispatch) break;
            continue;
          }
          queue.splice(0, i + 1);
          waiting = false;
          drain();
          return !op.dispatch;
        }
      }
      // 已消费的层不再位于当前历史中。旧回执不能被当成一次新的系统返回。
      if (id != null && !entries.slice(0, -1).some(entry => entry.entryId === id)) return true;
      if (entries.length > 1) entries.pop();
      return false;
    },
  };
}

export type NavigationHistory = ReturnType<typeof createNavigationHistory>;
