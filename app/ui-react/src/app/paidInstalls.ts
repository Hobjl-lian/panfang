import type { PaidInstallRecord } from "./types";

/** 安装回调可能来自上一次渲染。统一从当前设备读取，只接受最后一次请求。 */
export function createPaidInstallReader(
  read: (addr: string) => Promise<unknown>,
  apply: (records: PaidInstallRecord[]) => void,
) {
  let addr = "";
  let sequence = 0;
  const refresh = async () => {
    const requested = addr;
    const request = ++sequence;
    if (!requested) return;
    try {
      const records = await read(requested);
      if (request === sequence && requested === addr) {
        apply(Array.isArray(records) ? records : []);
      }
    } catch {
      // 换设备时已经清空。同设备刷新失败则保留上次读到的记录。
    }
  };
  return {
    refresh,
    select(device: string) {
      addr = device;
      apply([]);
      void refresh();
      return () => {
        addr = "";
        sequence++;
      };
    },
  };
}
