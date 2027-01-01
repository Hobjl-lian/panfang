const fixedDiagnosticCodes = new Set([
  "authkey_refresh_reconnect_stopped",
  "market_download_authorize_timeout",
  "market_download_authorize_connect",
  "market_download_authorize_unknown",
  "install_quickapp_transfer_failed",
]);

// 诊断文字可能是多次序列化的 JSON，只有同层引号才标志着字段值结束。
function maskCredentials(text: string): string {
  const fields = /\b([a-z0-9_-]*(?:token|secret|password|passwd)|authorization|(?:set-)?cookie|bearer|basic|api[_-]?key|auth[_-]?key|beacon[_-]?key|ssecurity|ticket|sid|session(?:[_-]?id)?)(?:\\*["'])?(?:\s*[:：=]\s*|\s+)/gi;
  const quotes = /\\*["']/g;
  let result = "", cursor = 0;
  let field;
  while ((field = fields.exec(text))) {
    const header = /^(?:authorization|(?:set-)?cookie)$/i.test(field[1]);
    const start = fields.lastIndex;
    const rest = text.slice(start);
    const delimiter = /^\\*["']/.exec(rest)?.[0];
    if (delimiter) {
      quotes.lastIndex = fields.lastIndex + delimiter.length;
      let closing;
      do { closing = quotes.exec(text); } while (closing && closing[0] !== delimiter);
      fields.lastIndex = closing ? quotes.lastIndex : text.length;
    } else if (header) {
      // 请求头可以有多段值，包含空格或分号。
      fields.lastIndex += /^[^\r\n]*/.exec(rest)![0].length;
    } else {
      fields.lastIndex += /^(?:(?:bearer|basic)\s+)?[^\s"',;&，；、。}\]]*/i.exec(rest)![0].length;
    }
    // ticket 也可能指排查工单。链接里的票据和非标准编号一律遮盖。
    if (field[1].toLowerCase() === "ticket" && !/[?&]/.test(text[field.index - 1] ?? "")) {
      const raw = text.slice(start, fields.lastIndex);
      const code = delimiter && raw.endsWith(delimiter) ? raw.slice(delimiter.length, -delimiter.length) : raw;
      if (/^D-\d{4,10}$/.test(code)) continue;
    }
    result += text.slice(cursor, field.index) + (header ? "***" : field[1] + "=***");
    cursor = fields.lastIndex;
  }
  return result + text.slice(cursor);
}

// 只处理诊断副本。先清理敏感字段，再由调用方截断或压成单行。
export function diagnosticText(value: string, order?: string): string {
  const normalized = (order ? value.split(order).join("***") : value)
    .replace(/\p{Cf}/gu, "")
    .replace(/[０-９＠＝]/g, char => char.normalize("NFKC"));
  return maskCredentials(normalized)
    .replace(/\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s"'<>，。；）]+/gi, "***")
    .replace(/[?#][^?#=\s"'<>，。；）]*=[^\s"'<>，。；）]*/g, "***")
    .replace(/(\b(?:[a-z0-9_-]*(?:token|secret|password|passwd)|auth[_-]?key|api[_-]?key|key|cookie|session[_-]?id|open[_-]?id|authorization|out[_-]?trade[_-]?no|order[_-]?(?:no|id))|订单号|订单编号|密码|验证码)["']?[ \t]*[:：=][ \t]*(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s,，;；&、。）}]+)/gi, "$1=***")
    .replace(/[a-z0-9._%+-]{1,128}@[a-z0-9.-]+\.[a-z]{2,}/gi, "***")
    .replace(/(?:订单(?:号|编号)?|out[_-]?trade[_-]?no|order[_-]?(?:no|id))\s+[\w-]+/gi, "***")
    .replace(/[a-z0-9]{12,}/gi, value => /\d{12,}/.test(value) ? "***" : value)
    .replace(/(?:\+?86[ -]?)?[（(]?1[3-9]\d[）)]?[ \t.－-]?\d{4}[ \t.－-]?\d{4}(?!\d)/g, "***")
    .replace(/\b(?:(?:[a-f\d]{2}[:.-]){5}[a-f\d]{2}|(?:[a-f\d]{4}\.){2}[a-f\d]{4}|[a-f\d]{12})\b/gi, "***")
    .replace(/[a-zA-Z0-9_+/=-]{32,}/g, value => fixedDiagnosticCodes.has(value) ? value : "***");
}
