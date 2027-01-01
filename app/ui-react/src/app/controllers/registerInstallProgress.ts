import type { listen } from "../../tauri";
import { installProgressEvents, type InstallProgressTarget } from "../installProgressEvents.ts";

export function registerInstallProgress(
  lis: NonNullable<typeof listen>,
  track: (registration: Promise<() => void>) => void,
  target: InstallProgressTarget,
) {
  const events = installProgressEvents(target);
  track(lis("wf-edit-progress", events.edit));
  track(lis("wf-install-progress", events.install));
  track(lis("wf-install-stage", events.stage));
  track(lis("wf-paid-progress", events.paid));
}
