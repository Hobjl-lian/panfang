import { safeMessage, issueText } from "../app/errorDisplay.ts";
import { installIssue, installIssueText } from "../app/installIssues.ts";

/** 只在显示时收起底层报错，队列仍保留原始状态供恢复操作判断。 */
export function pluginErrorText(error: unknown, fallback = "操作未完成，请稍后重试"): string {
  const issue = installIssue(error);
  if (issue) return issue.action && issue.action !== "update" && !issue.pending ? issueText(issue) : installIssueText(issue);
  const message = (error instanceof Error ? error.message : typeof error === "string" ? error : "").trim();
  if (/手环|手表|设备/.test(message) && /超时|timeout/i.test(message)) return "设备响应超时，请检查蓝牙连接后重试";
  if (/签名|sha-?256|checksum/i.test(message)) return "文件校验未通过，请重新下载";
  if (/超时|timeout|network error|failed to fetch/i.test(message)) return "连接失败，请检查网络后重试";
  if (/运行时资产校验失败/.test(message)) return "插件运行组件校验失败，请重新下载";
  return safeMessage(message, fallback);
}
