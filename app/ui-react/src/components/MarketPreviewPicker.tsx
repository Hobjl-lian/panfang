import { PfButton } from "./Button";
import { useLayoutEffect, useRef, useState } from "react";
import { formatBytes, type MarketPreviewPackage } from "../tauri";

export function MarketPreviewPicker({
  packages,
  onCancel,
  onInstall
}: {
  packages: MarketPreviewPackage[];
  onCancel: () => void;
  onInstall: (selected: MarketPreviewPackage[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(() => new Set(packages.map(pkg => pkg.id)));

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="market-preview-title"
      className="fixed inset-x-0 top-auto bottom-5 mx-auto m-0 w-[calc(100%-32px)] max-w-sm max-h-[80vh] overflow-auto rounded-[26px] border-0 p-5 bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-xl backdrop:bg-[var(--pf-mask)]"
      onCancel={event => {
        event.preventDefault();
        onCancel();
      }}
    >
      <form
        className="text-center"
        onSubmit={event => {
          event.preventDefault();
          if (selected.size) onInstall(packages.filter(pkg => selected.has(pkg.id)));
        }}
      >
        <h2 id="market-preview-title" className="pf-fs-17 font-semibold text-center">选择要体验的款式</h2>
        <ul className="py-3">
          {packages.map(pkg => (
            <li key={pkg.id}>
              <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
                <input
                  className="size-5 shrink-0 accent-[var(--pf-primary-solid)]"
                  type="checkbox"
                  checked={selected.has(pkg.id)}
                  onChange={event => {
                    const checked = event.target.checked;
                    setSelected(previous => {
                      const next = new Set(previous);
                      if (checked) next.add(pkg.id);
                      else next.delete(pkg.id);
                      return next;
                    });
                  }}
                />
                <span className="min-w-0 flex-1 break-words pf-fs-14 text-center">{pkg.name}</span>
                <span className="shrink-0 pf-fs-12 text-[var(--pf-i-55)]">{formatBytes(pkg.size)}</span>
              </label>
            </li>
          ))}
        </ul>
        <p className="pb-2 text-center pf-fs-12 text-[var(--pf-i-55)]" aria-live="polite">
          {selected.size ? `已选择 ${selected.size} 个款式` : "至少选择一个款式"}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <PfButton type="button" size="lg" variant="secondary" onClick={onCancel}>取消</PfButton>
          <PfButton aria-label="开始安装"
            type="submit"
            disabled={!selected.size}
            size="lg"
          >
            安装
          </PfButton>
        </div>
      </form>
    </dialog>
  );
}
