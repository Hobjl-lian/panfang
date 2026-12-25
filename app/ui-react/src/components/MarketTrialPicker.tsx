import { useId, useState } from "react";
import { CaretRight, CheckCircle, Circle } from "@phosphor-icons/react";
import { formatBytes, type MarketTrialFile, type TrialSelection } from "../tauri";
import { PfButton, SheetCloseButton } from "./Button";
import { BottomSheet } from "./ModalSheet";

export function MarketTrialPicker({ selection, onClose, onHistory, onInstall }: {
  selection: TrialSelection;
  onClose: () => void;
  onHistory: () => void;
  onInstall: (files: MarketTrialFile[]) => void;
}) {
  const title = useId();
  const { files, version, latestChangelog } = selection.manifest;
  const [selected, setSelected] = useState(() =>
    new Set(files.filter(f => !f.installed || f.hasUpdate).map(f => f.id))
  );
  const chosen = files.filter(f => selected.has(f.id));
  const total = chosen.reduce((n, file) => n + file.size, 0);
  return (
    <BottomSheet open plainMask labelledBy={title} onClose={onClose} maxWidthClass="max-w-md">
      <div className="flex items-center shrink-0 pl-5 pr-3 pt-3 pb-2">
        <div className="min-w-0 flex-1">
          <h2 id={title} className="pf-title">选择试用包</h2>
          {files.length > 1 && version && <p className="pf-meta mt-0.5">试用版 {version}</p>}
          <p className="pf-meta mt-0.5 truncate">{selection.face.name}</p>
        </div>
        <SheetCloseButton onClick={onClose} />
      </div>
      <div className="min-h-0 overflow-y-auto px-5">
        <button type="button" onClick={onHistory} className="w-full text-left py-3 pf-press">
          <span className="flex items-center pf-fs-14 font-medium">
            试用版更新历史<CaretRight aria-hidden className="ml-auto size-4 text-[var(--pf-muted)]" />
          </span>
          {latestChangelog?.summary && <span className="pf-note mt-1 line-clamp-3 [overflow-wrap:anywhere]">{latestChangelog.summary}</span>}
        </button>
        {files.map(file => {
          const checked = selected.has(file.id);
          const label = files.length > 1 ? file.appVersion || file.binVersion : version || file.appVersion || file.binVersion;
          const Icon = checked ? CheckCircle : Circle;
          return (
            <button key={file.id} type="button" role="checkbox" aria-checked={checked}
              className="flex w-full items-center text-left border-t border-[var(--pf-bd-5)] py-3 pf-press"
              onClick={() => setSelected(prev => {
                const next = new Set(prev);
                if (next.has(file.id)) next.delete(file.id);
                else next.add(file.id);
                return next;
              })}>
              <Icon aria-hidden weight={checked ? "fill" : "regular"}
                className={`size-6 mr-3 shrink-0 ${checked ? "text-[var(--pf-primary)]" : "text-[var(--pf-muted)]"}`} />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="block pf-fs-15 font-medium">{file.name || file.origFilename}</span>
                <span className="flex flex-wrap pf-meta mt-1">
                  {label && <span className="mr-3">{/^\d/.test(label) ? "v" : ""}{label}</span>}
                  <span>{formatBytes(file.size)}</span>
                </span>
              </span>
              {file.installed && <span className={`pf-fs-12 ml-2 shrink-0 ${file.hasUpdate ? "text-[var(--pf-primary)]" : "text-[var(--pf-muted)]"}`}>
                {file.hasUpdate ? "可更新" : "已安装"}
              </span>}
            </button>
          );
        })}
      </div>
      <div className="shrink-0 px-5 pt-3 pb-5">
        <PfButton fullWidth size="lg" disabled={!chosen.length} onClick={() => onInstall(chosen)}>
          {chosen.length ? `安装 ${chosen.length} 个试用包（${formatBytes(total)}）` : "请选择试用包"}
        </PfButton>
      </div>
    </BottomSheet>
  );
}
