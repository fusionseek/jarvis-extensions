/**
 * MITM、改写与脚本（jarvis-mac `specs/20261129-232136-proxy-mitm-rewrite-scripts` M-2…M-8、M-14、M-15）：
 * 把 Surge 的 `[MITM]`、`[URL Rewrite]`、`[Header Rewrite]`、`[Body Rewrite]`、`[Map Local]`、`[Script]` 读成宿主拦截器
 * （`jarvis.intercept`）认的规则表，再把 MITM 名单编成 sing-box 路由里的一条**超集过滤**——纯函数，不碰宿主。
 *
 * 分工（M-1）：宿主只认一张声明式规则表、不认识 Surge 语法；语法、要把哪些连接交给拦截器都是这里的事。
 *
 * 几处照 Surge 说明书（manual.nssurge.com/http/*）而不是照字面翻：
 *
 * - **URL Rewrite 的替换只换匹配到的那一段**（`$1` 引用分组）：仓库主人配置里 `"(?<=…_region=)CN" JP 307` 只有在这个语义下才说得通；
 * - **reject 家族**：说明书只写了 `reject`，`reject-200` / `reject-img` / `reject-tinygif` / `reject-dict` / `reject-array` 是 Surge 的同名策略、Loon / QuanX 的 URL 改写也认，照它们的通行含义收；
 * - **名单的排除项按顺序**（`-*.apple.com, *` 里排除放前面）：宿主是权威（它按顺序判一次），sing-box 那条只要正向项、宁宽勿漏——多送进拦截器的连接会被它原样透传；
 * - **脚本只跑 `http-request` / `http-response`**：`cron` / `event` / `dns` / `rule` / `generic` 不是一次 HTTP 交换，拦截器没有地方跑它们。
 *
 * id 要稳定（宿主按 id 回报命中，页面按 id 记停用）：一条规则的 id 是「类型前缀 + 原文的摘要」，同一份配置重新导入 id 不变。
 */
import type { InterceptConfig, InterceptRule, InterceptRuleAction, InterceptScript } from "@fusionseek/jarvis-extension-sdk";
import { digest, utf8Length } from "./store.js";
import { decodeBase64, decodeBase64Text } from "./subscription.js";

// MARK: - 类型

/** 一条改写属于哪一段。 */
export type RewriteKind = "url" | "header" | "body" | "mapLocal" | "script";

/** 段名（`[URL Rewrite]`…）→ 类型。 */
export const rewriteSections: Readonly<Record<string, RewriteKind>> = {
  "URL Rewrite": "url",
  "Header Rewrite": "header",
  "Body Rewrite": "body",
  "Map Local": "mapLocal",
  Script: "script",
};

/** 每一类在页面上的叫法。 */
export const rewriteKindTitles: Readonly<Record<RewriteKind, string>> = {
  url: "URL 改写",
  header: "Header 改写",
  body: "Body 改写",
  mapLocal: "Map Local",
  script: "脚本",
};

/** 一个要下载的脚本文件（几条规则可以共用一个：`nf_rating.js` 请求、响应各注册一次）。 */
export interface ScriptRef {
  /** `js-<地址摘要>`。 */
  id: string;
  /** 配置里给的名字，没给时取地址的最后一段。 */
  name: string;
  /** https 地址。 */
  url: string;
  /** `script-update-interval`（秒）。 */
  updateInterval: number;
}

/** 转出来的一条改写。 */
export interface RewriteEntry {
  /** 稳定 id（与 `rule.id` 相同）。 */
  id: string;
  kind: RewriteKind;
  /** 导入的还是手动加的。 */
  origin: "surge" | "manual";
  /** 原文（≤ 1000 字）：页面详情里给人看、手动加的就是用户敲的那一行。 */
  line: string;
  /** 交给宿主的那一条（不含 `enabled`：停用的不交）。 */
  rule: InterceptRule;
  /** `kind === "script"` 时：要哪一个脚本文件。 */
  script?: ScriptRef;
  /** 配置里写了 `enable=false`：导入后默认停用。 */
  disabledByDefault?: boolean;
  /** 表里那两格。 */
  match: string;
  action: string;
}

/** `[MITM]` 里与解密有关的几项。`ca-p12` / `ca-passphrase` 不在这里——它们只数不读。 */
export interface MitmSettings {
  /** `hostname`，按原顺序（含 `-` 排除项）。 */
  hostnames: string[];
  /** `hostname-disabled`：从名单里减掉。 */
  disabled: string[];
  /** `skip-server-cert-verify`。 */
  skipCertVerify: boolean;
  /** `auto-quic-block`（缺省开）。 */
  quicBlock: boolean;
}

/** 一份配置里改写相关的全部产物。 */
export interface SurgeRewrite {
  /** 没有 `[MITM]` 段为 `null`。 */
  mitm: MitmSettings | null;
  entries: RewriteEntry[];
  /** 去过重的脚本文件。 */
  scripts: ScriptRef[];
}

/** 记一条转不了的东西（`surge.ts` 的报告）。`sample` 省略 = 只数不抄（里面可能有凭据）。 */
export type NoteUnsupported = (kind: string, reason: string, sample?: string) => void;

/** 一行解析的结果。 */
export type ParsedLine = { ok: true; entry: RewriteEntry } | { ok: false; kind: string; reason: string; sample: boolean };

// MARK: - 上限（宿主 M-12）

/** 规则表与名单的上限：宿主超了整份拒收，这里先截住。 */
export const maximumInterceptRules = 2000;
export const maximumInterceptHosts = 2000;
export const maximumInterceptScripts = 32;
/** 一个脚本的源码上限（UTF-8 字节）。 */
export const maximumScriptBytes = 512 * 1024;
/** `max-size` 的缺省与上限：10 MiB（Surge macOS 的缺省，也是宿主响应缓冲的上限）。 */
export const defaultScriptMaxSize = 10 * 1024 * 1024;
/** 脚本超时缺省 5 秒（Surge 的缺省）、上限 60 秒。 */
export const defaultScriptTimeout = 5;
export const maximumScriptTimeout = 60;
/** `script-update-interval` 缺省一天。 */
export const defaultScriptUpdateInterval = 86_400;
/** 一行原文至多留多长。 */
const maximumLineLength = 1000;

// MARK: - 词法

/**
 * 按空白切开一行，双引号里的空白不算（引号去掉，`\"` 是一个引号）。
 * @param line 一行。
 * @returns 词。
 */
export function tokenize(line: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quoted = false;
  let started = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (quoted) {
      if (character === "\\" && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        current += character;
      }
      continue;
    }
    if (character === '"') {
      quoted = true;
      started = true;
      continue;
    }
    if (/\s/.test(character)) {
      if (started) tokens.push(current);
      current = "";
      started = false;
      continue;
    }
    current += character;
    started = true;
  }
  if (started) tokens.push(current);
  return tokens;
}

/** 去掉一层成对的引号。 */
function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"');
  }
  return trimmed;
}

/**
 * 正则在 JavaScript 里编不编得出来（宿主用 ICU；两边差得最多的是开头的 `(?i)`，按 `i` 标志试）。
 * JS 编不出、ICU 也许编得出的少数写法会被当成转不了——宁可少收一条，也不让一条坏正则让宿主拒收整份规则表。
 * @param pattern 正则。
 * @returns 编不出来的原因；编得出为 `null`。
 */
export function regexProblem(pattern: string): string | null {
  if (pattern.length === 0) return "正则是空的";
  if (pattern.length > 4096) return "正则超过 4096 个字符";
  let source = pattern;
  let flags = "";
  const inline = /^\(\?([imsx]+)\)/.exec(source);
  if (inline) {
    source = source.slice(inline[0].length);
    flags = [...new Set(inline[1].replace(/x/g, "").split(""))].join("");
  }
  try {
    new RegExp(source, flags);
    return null;
  } catch (error) {
    return `正则编不出来：${error instanceof Error ? error.message : String(error)}`;
  }
}

/** HTTP 头名（token）。 */
const headerNamePattern = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/;
/** 宿主不许规则动的两个头。 */
const framingHeaders = /^(content-length|transfer-encoding)$/i;

/** 截到 `limit` 字。 */
function clip(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

/** 一条规则的 id：类型前缀 + 原文摘要；`taken` 里已有时加序号。 */
function entryID(prefix: string, line: string, taken: Set<string>): string {
  const base = `${prefix}-${digest(line)}`;
  let id = base;
  for (let index = 2; taken.has(id); index += 1) id = `${base}-${index}`;
  taken.add(id);
  return id;
}

/** 脚本文件的 id。 */
export function scriptID(url: string): string {
  return `js-${digest(url.trim())}`;
}

/** 布尔参数：认 `true/false/1/0/yes/no`。 */
function parseFlag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const normalized = unquote(value).toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;
  return fallback;
}

// MARK: - 各段

/** reject 家族 → 宿主的状态码与正文。 */
const rejectTypes: Readonly<Record<string, { status: number; body: "empty" | "gif" | "jsonObject" | "jsonArray"; title: string }>> = {
  reject: { status: 404, body: "empty", title: "拒绝（404）" },
  "reject-200": { status: 200, body: "empty", title: "拒绝（200 空正文）" },
  "reject-img": { status: 200, body: "gif", title: "拒绝（1×1 图）" },
  "reject-tinygif": { status: 200, body: "gif", title: "拒绝（1×1 图）" },
  "reject-dict": { status: 200, body: "jsonObject", title: "拒绝（{}）" },
  "reject-array": { status: 200, body: "jsonArray", title: "拒绝（[]）" },
};

/**
 * `[URL Rewrite]` 的一行：`<regex> <replacement> <type>`，type 缺省 `header`；reject 的替换写 `_` / `-`，也可以省掉只写 `<regex> reject`。
 * @param line 一行。
 * @param origin 来历。
 * @param taken 已用的 id。
 * @returns 结果。
 */
export function parseURLRewrite(line: string, origin: RewriteEntry["origin"], taken: Set<string>): ParsedLine {
  const tokens = tokenize(line);
  if (tokens.length < 2 || tokens.length > 3) return { ok: false, kind: "URL Rewrite", reason: "写法认不出：要「正则 替换 类型」三段", sample: true };
  let [pattern, replacement, type] = tokens as [string, string, string | undefined];
  if (type === undefined) {
    if (rejectTypes[replacement.toLowerCase()]) {
      type = replacement;
      replacement = "_";
    } else {
      type = "header";
    }
  }
  const lowered = type.toLowerCase();
  const problem = regexProblem(pattern);
  if (problem) return { ok: false, kind: "URL Rewrite", reason: problem, sample: true };
  let action: InterceptRuleAction;
  let title: string;
  const reject = rejectTypes[lowered];
  if (reject) {
    action = { type: "reject", status: reject.status, body: reject.body };
    title = reject.title;
  } else if (lowered === "302" || lowered === "307") {
    action = { type: "redirect", status: lowered === "302" ? 302 : 307, replacement };
    title = `${lowered} → ${replacement}`;
  } else if (lowered === "header") {
    action = { type: "rewriteURL", replacement };
    title = `改写为 ${replacement}`;
  } else {
    return { ok: false, kind: `URL Rewrite · ${type}`, reason: "这一种改写本期不做（只认 header、302、307 与 reject 家族）", sample: true };
  }
  const id = entryID("url", line, taken);
  return {
    ok: true,
    entry: { id, kind: "url", origin, line: clip(line, maximumLineLength), rule: { id, phase: "request", url: pattern, action }, match: pattern, action: title },
  };
}

/**
 * `[Header Rewrite]` 的一行：`[http-request|http-response] <regex> <action> <field> [value] [template]`，前缀省略 = `http-request`。
 * @param line 一行。
 * @param origin 来历。
 * @param taken 已用的 id。
 * @returns 结果。
 */
export function parseHeaderRewrite(line: string, origin: RewriteEntry["origin"], taken: Set<string>): ParsedLine {
  const tokens = tokenize(line);
  let phase: "request" | "response" = "request";
  if (tokens[0] === "http-request" || tokens[0] === "http-response") {
    phase = tokens[0] === "http-response" ? "response" : "request";
    tokens.shift();
  }
  const [pattern, operation, field, ...rest] = tokens;
  if (pattern === undefined || operation === undefined || field === undefined) {
    return { ok: false, kind: "Header Rewrite", reason: "写法认不出：要「正则 动作 头名 [值]」", sample: true };
  }
  const problem = regexProblem(pattern);
  if (problem) return { ok: false, kind: "Header Rewrite", reason: problem, sample: true };
  if (!headerNamePattern.test(field)) return { ok: false, kind: "Header Rewrite", reason: `「${clip(field, 40)}」不是合法的头名`, sample: true };
  if (framingHeaders.test(field)) return { ok: false, kind: "Header Rewrite", reason: "不许改 Content-Length / Transfer-Encoding（Surge 同样拒绝）", sample: true };
  let action: InterceptRuleAction;
  let title: string;
  switch (operation.toLowerCase()) {
    case "header-add":
      if (rest.length === 0) return { ok: false, kind: "Header Rewrite", reason: "header-add 要一个值", sample: true };
      action = { type: "header", operation: "add", name: field, value: rest.join(" ") };
      title = `加 ${field}: ${rest.join(" ")}`;
      break;
    case "header-del":
      action = { type: "header", operation: "delete", name: field };
      title = `删 ${field}`;
      break;
    case "header-replace":
      if (rest.length === 0) return { ok: false, kind: "Header Rewrite", reason: "header-replace 要一个值", sample: true };
      action = { type: "header", operation: "replace", name: field, value: rest.join(" ") };
      title = `换 ${field} 为 ${rest.join(" ")}`;
      break;
    case "header-replace-regex": {
      const [regex, ...template] = rest;
      if (regex === undefined) return { ok: false, kind: "Header Rewrite", reason: "header-replace-regex 要「正则 替换」", sample: true };
      const valueProblem = regexProblem(regex);
      if (valueProblem) return { ok: false, kind: "Header Rewrite", reason: valueProblem, sample: true };
      action = { type: "header", operation: "replaceRegex", name: field, pattern: regex, value: template.join(" ") };
      title = `${field} 里 ${regex} → ${template.join(" ")}`;
      break;
    }
    default:
      return { ok: false, kind: `Header Rewrite · ${operation}`, reason: "认不出的动作（只有 header-add / header-del / header-replace / header-replace-regex）", sample: true };
  }
  const id = entryID("hdr", line, taken);
  return {
    ok: true,
    entry: {
      id,
      kind: "header",
      origin,
      line: clip(line, maximumLineLength),
      rule: { id, phase, url: pattern, action },
      match: pattern,
      action: `${phase === "response" ? "响应" : "请求"} · ${title}`,
    },
  };
}

/**
 * `[Body Rewrite]` 的一行：`http-request|http-response <regex> <find1> <replace1> …`；jq 变体本期不做。
 * @param line 一行。
 * @param origin 来历。
 * @param taken 已用的 id。
 * @returns 结果。
 */
export function parseBodyRewrite(line: string, origin: RewriteEntry["origin"], taken: Set<string>): ParsedLine {
  const tokens = tokenize(line);
  const head = tokens.shift();
  if (head === "http-request-jq" || head === "http-response-jq") return { ok: false, kind: "Body Rewrite · jq", reason: "jq 改写要 jq 引擎，本期不做", sample: true };
  if (head !== "http-request" && head !== "http-response") return { ok: false, kind: "Body Rewrite", reason: "要以 http-request 或 http-response 开头", sample: true };
  const [pattern, ...pairs] = tokens;
  if (pattern === undefined || pairs.length === 0 || pairs.length % 2 !== 0) {
    return { ok: false, kind: "Body Rewrite", reason: "写法认不出：要「正则 查找 替换 [查找 替换…]」", sample: true };
  }
  if (pairs.length / 2 > 32) return { ok: false, kind: "Body Rewrite", reason: "一条至多 32 组替换", sample: true };
  const problem = regexProblem(pattern);
  if (problem) return { ok: false, kind: "Body Rewrite", reason: problem, sample: true };
  const replacements: { pattern: string; replacement: string }[] = [];
  for (let index = 0; index < pairs.length; index += 2) {
    const find = pairs[index] as string;
    const findProblem = regexProblem(find);
    if (findProblem) return { ok: false, kind: "Body Rewrite", reason: findProblem, sample: true };
    replacements.push({ pattern: find, replacement: pairs[index + 1] as string });
  }
  const phase = head === "http-response" ? "response" : "request";
  const id = entryID("body", line, taken);
  return {
    ok: true,
    entry: {
      id,
      kind: "body",
      origin,
      line: clip(line, maximumLineLength),
      rule: { id, phase, url: pattern, action: { type: "body", replacements } },
      match: pattern,
      action: `${phase === "response" ? "响应" : "请求"}正文 · ${replacements.length} 处替换`,
    },
  };
}

/** 一行里第一个词（可以带引号）之后的原文。 */
function afterFirstToken(line: string): string {
  const trimmed = line.trim();
  if (trimmed.startsWith('"')) {
    for (let index = 1; index < trimmed.length; index += 1) {
      if (trimmed[index] === "\\") {
        index += 1;
        continue;
      }
      if (trimmed[index] === '"') return trimmed.slice(index + 1);
    }
    return "";
  }
  const space = trimmed.search(/\s/);
  return space < 0 ? "" : trimmed.slice(space);
}

/** `key=value` 参数（值可以带引号）。 */
function parseParams(text: string): Map<string, string> {
  const params = new Map<string, string>();
  const pattern = /([A-Za-z][A-Za-z0-9-]*)\s*=\s*("(?:[^"\\]|\\.)*"|\S*)/g;
  for (const match of text.matchAll(pattern)) params.set(match[1].toLowerCase(), unquote(match[2]));
  return params;
}

/**
 * Map Local 的 `header="a:b|c:d"`：`|` 分开的 `名:值`；不带 `:` 的那一段是「换行分开的头」的 base64。
 * @returns 头；有一段读不出为 `null`。
 */
function parseMapHeaders(value: string): { name: string; value: string }[] | null {
  const headers: { name: string; value: string }[] = [];
  const push = (pair: string): boolean => {
    const colon = pair.indexOf(":");
    if (colon <= 0) return false;
    const name = pair.slice(0, colon).trim();
    if (!headerNamePattern.test(name) || framingHeaders.test(name)) return false;
    headers.push({ name, value: pair.slice(colon + 1).trim() });
    return true;
  };
  for (const part of value.split("|").map((piece) => piece.trim()).filter((piece) => piece.length > 0)) {
    if (part.includes(":")) {
      if (!push(part)) return null;
      continue;
    }
    const block = decodeBase64Text(part);
    if (block === null) return null;
    for (const headerLine of block.split(/\r?\n/).filter((entry) => entry.trim().length > 0)) {
      if (!push(headerLine)) return null;
    }
  }
  return headers;
}

/**
 * `[Map Local]` 的一行：`<regex> data-type=text|base64|tiny-gif data="…" status-code=200 header="a:b|c:d"`。
 * `data-type=file`（缺省）与远程地址本期不做：本机相对路径没有「配置目录」可言，远程内容另算一条下载链。
 * @param line 一行。
 * @param origin 来历。
 * @param taken 已用的 id。
 * @returns 结果。
 */
export function parseMapLocal(line: string, origin: RewriteEntry["origin"], taken: Set<string>): ParsedLine {
  const tokens = tokenize(line);
  const pattern = tokens[0];
  if (pattern === undefined) return { ok: false, kind: "Map Local", reason: "写法认不出", sample: true };
  const problem = regexProblem(pattern);
  if (problem) return { ok: false, kind: "Map Local", reason: problem, sample: true };
  const params = parseParams(afterFirstToken(line));
  const dataType = (params.get("data-type") ?? "file").toLowerCase();
  const data = params.get("data") ?? "";
  const statusText = params.get("status-code") ?? "200";
  const status = /^\d{3}$/.test(statusText) ? Number(statusText) : NaN;
  if (!Number.isInteger(status) || status < 200 || status > 999) return { ok: false, kind: "Map Local", reason: "status-code 要 200–999", sample: true };
  const headers = params.has("header") ? parseMapHeaders(params.get("header") ?? "") : [];
  if (headers === null) return { ok: false, kind: "Map Local", reason: "header 读不出（要「名:值|名:值」）", sample: true };
  let body: { encoding: "text" | "base64" | "gif"; data: string };
  let contentType: string;
  switch (dataType) {
    case "text":
      body = { encoding: "text", data };
      contentType = "text/plain; charset=utf-8";
      break;
    case "base64":
      if (decodeBase64(data) === null) return { ok: false, kind: "Map Local", reason: "data 不是合法的 base64", sample: true };
      body = { encoding: "base64", data: data.replace(/\s+/g, "") };
      contentType = "application/octet-stream";
      break;
    case "tiny-gif":
      body = { encoding: "gif", data: "" };
      contentType = "image/gif";
      break;
    case "file":
      return { ok: false, kind: "Map Local · file", reason: "本地文件与远程地址的 Map Local 本期不做（只认 text、base64、tiny-gif）", sample: true };
    default:
      return { ok: false, kind: `Map Local · ${dataType}`, reason: "认不出的 data-type", sample: true };
  }
  if (utf8Length(body.data) > 1024 * 1024) return { ok: false, kind: "Map Local", reason: "data 超过 1 MiB", sample: false };
  if (!headers.some((header) => header.name.toLowerCase() === "content-type")) headers.unshift({ name: "Content-Type", value: contentType });
  const id = entryID("map", line, taken);
  return {
    ok: true,
    entry: {
      id,
      kind: "mapLocal",
      origin,
      line: clip(line, maximumLineLength),
      rule: { id, phase: "request", url: pattern, action: { type: "mock", status, headers, body } },
      match: pattern,
      action: `直接回 ${status} · ${dataType === "tiny-gif" ? "1×1 图" : dataType === "base64" ? "base64 数据" : `文本 ${utf8Length(data)} B`}`,
    },
  };
}

/** `[Script]` 参数里认得的键：参数按「逗号 + 认得的键 =」切，正则里的逗号（`{1,3}`）因此不会被切开。 */
const scriptKeys = [
  "type",
  "pattern",
  "script-path",
  "requires-body",
  "max-size",
  "binary-body-mode",
  "timeout",
  "argument",
  "script-update-interval",
  "debug",
  "engine",
  "enable",
  "full-header-mode",
  "cronexp",
  "event-name",
  "wake-system",
];

/** 把 `type=…,pattern=…,script-path=…` 切成键值。 */
function parseScriptParams(text: string): Map<string, string> {
  const params = new Map<string, string>();
  const split = new RegExp(`,\\s*(?=(?:${scriptKeys.map((key) => key.replace(/-/g, "\\-")).join("|")})\\s*=)`, "i");
  for (const part of text.split(split)) {
    const equals = part.indexOf("=");
    if (equals <= 0) continue;
    params.set(part.slice(0, equals).trim().toLowerCase(), unquote(part.slice(equals + 1)));
  }
  return params;
}

/**
 * `[Script]` 的一行，两种写法都认：`名字 = type=http-response,pattern=…,script-path=…[,k=v…]` 与旧写法 `http-response <pattern> requires-body=1,script-path=…`。
 * 参数里的 `argument` 可能带 token：这一类转不了时报告只数不抄。
 * @param line 一行。
 * @param origin 来历。
 * @param taken 已用的 id。
 * @returns 结果。
 */
export function parseScript(line: string, origin: RewriteEntry["origin"], taken: Set<string>): ParsedLine {
  const trimmed = line.trim();
  let name: string | undefined;
  let params: Map<string, string>;
  const legacy = /^(http-request|http-response)\s+(\S+)\s+(.*)$/.exec(trimmed);
  if (legacy) {
    params = parseScriptParams(legacy[3]);
    params.set("type", legacy[1]);
    params.set("pattern", unquote(legacy[2]));
  } else {
    const named = /^([^=]+?)\s*=\s*(.+)$/.exec(trimmed);
    if (!named) return { ok: false, kind: "Script", reason: "写法认不出", sample: false };
    name = named[1].trim();
    params = parseScriptParams(named[2]);
  }
  const type = (params.get("type") ?? "generic").toLowerCase();
  if (type !== "http-request" && type !== "http-response") return { ok: false, kind: `Script · ${type}`, reason: "这一类脚本本期不跑（只跑 http-request / http-response）", sample: false };
  const pattern = params.get("pattern");
  if (!pattern) return { ok: false, kind: "Script", reason: "没有 pattern", sample: false };
  const problem = regexProblem(pattern);
  if (problem) return { ok: false, kind: "Script", reason: problem, sample: false };
  const path = params.get("script-path") ?? "";
  if (!/^https:\/\/\S+$/i.test(path)) {
    return { ok: false, kind: "Script · 本地脚本", reason: /^http:\/\//i.test(path) ? "脚本地址要 https" : "只认 https 地址的脚本（本地路径本期不做）", sample: false };
  }
  const fileName = decodeURIComponent(path.split(/[?#]/)[0].split("/").pop() || "script.js");
  const maxSizeText = params.get("max-size");
  const maxSize = maxSizeText === undefined ? defaultScriptMaxSize : Number(maxSizeText);
  const timeoutText = params.get("timeout");
  const timeout = timeoutText === undefined ? defaultScriptTimeout : Number(timeoutText);
  const intervalText = params.get("script-update-interval");
  const interval = intervalText === undefined ? defaultScriptUpdateInterval : Number(intervalText);
  const script: ScriptRef = {
    id: scriptID(path),
    name: clip(name ?? fileName, 128),
    url: path.trim(),
    updateInterval: Number.isFinite(interval) && interval > 0 ? Math.round(interval) : defaultScriptUpdateInterval,
  };
  const phase = type === "http-response" ? "response" : "request";
  const argument = params.get("argument");
  const action: InterceptRuleAction = {
    type: "script",
    script: script.id,
    requiresBody: parseFlag(params.get("requires-body"), false),
    binaryBody: parseFlag(params.get("binary-body-mode"), false),
    maxSize: Number.isInteger(maxSize) ? (maxSize < 0 ? -1 : Math.min(maxSize, defaultScriptMaxSize)) : defaultScriptMaxSize,
    timeout: Number.isFinite(timeout) && timeout > 0 ? Math.min(timeout, maximumScriptTimeout) : defaultScriptTimeout,
    ...(argument !== undefined && argument.length > 0 ? { argument: argument.slice(0, 8192) } : {}),
  };
  const id = entryID("js", `${type} ${pattern} ${path}`, taken);
  return {
    ok: true,
    entry: {
      id,
      kind: "script",
      origin,
      line: clip(line, maximumLineLength),
      rule: { id, phase, url: pattern, action },
      script,
      ...(params.has("enable") && !parseFlag(params.get("enable"), true) ? { disabledByDefault: true } : {}),
      match: pattern,
      action: `${phase === "response" ? "响应" : "请求"}脚本 · ${script.name}`,
    },
  };
}

/** 按类型选解析器。 */
export function parseRewriteLine(kind: RewriteKind, line: string, origin: RewriteEntry["origin"], taken: Set<string>): ParsedLine {
  switch (kind) {
    case "url":
      return parseURLRewrite(line, origin, taken);
    case "header":
      return parseHeaderRewrite(line, origin, taken);
    case "body":
      return parseBodyRewrite(line, origin, taken);
    case "mapLocal":
      return parseMapLocal(line, origin, taken);
    case "script":
      return parseScript(line, origin, taken);
  }
}

/**
 * MITM 名单里的一项写得对不对（宿主 `interceptConfig.hosts` 的写法：`-` 排除、`*` / `?` 通配、`:端口`）。
 * @param host 一项。
 * @returns 不对的原因；对为 `null`。
 */
export function hostProblem(host: string): string | null {
  if (host.length === 0 || host.length > 261) return "长度要 1–261";
  if (/^-?<[a-z-]+>/.test(host)) return "<ip-address> 这类记号本期不认";
  if (!/^-?[A-Za-z0-9*?._\-[\]:]+$/.test(host)) return "只能有字母、数字、. - * ? 与 :端口";
  const port = /:(\d+)$/.exec(host.replace(/^\[.*\]/, ""));
  if (port && Number(port[1]) > 65535) return "端口超过 65535";
  return null;
}

/**
 * `[MITM]` 段。`ca-p12` / `ca-passphrase` / `ca-keystore-name` / `server-certificates` 只数不读（Jarvis 用自己的本机 CA，M-5）；
 * `h2`、`tcp-connection`、`client-source-address` 记进报告。
 * @param lines 段里的行。
 * @param note 记转不了的。
 * @returns 设置；段里没有任何名单与开关为 `null`。
 */
export function parseMitmSection(lines: readonly string[], note: NoteUnsupported): MitmSettings | null {
  const settings: MitmSettings = { hostnames: [], disabled: [], skipCertVerify: false, quicBlock: true };
  let seen = false;
  const list = (value: string) =>
    value
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  for (const line of lines) {
    const equals = line.indexOf("=");
    if (equals <= 0) continue;
    const key = line.slice(0, equals).trim().toLowerCase();
    const value = line.slice(equals + 1).trim();
    switch (key) {
      case "hostname":
        seen = true;
        for (const host of list(value)) {
          const problem = hostProblem(host);
          if (problem) note("[MITM] 域名", problem, host);
          else settings.hostnames.push(host);
        }
        break;
      case "hostname-disabled":
        seen = true;
        settings.disabled.push(...list(value));
        break;
      case "skip-server-cert-verify":
        seen = true;
        settings.skipCertVerify = parseFlag(value, false);
        break;
      case "auto-quic-block":
        seen = true;
        settings.quicBlock = parseFlag(value, true);
        break;
      case "ca-p12":
      case "ca-passphrase":
      case "ca-keystore-name":
      case "server-certificates":
        note("[MITM] 证书", "用 Jarvis 自己的本机证书：配置里的 CA 与口令不读、不存");
        break;
      case "h2":
      case "tcp-connection":
      case "client-source-address":
        note(`[MITM] ${key}`, key === "h2" ? "解密后只协商 HTTP/1.1" : "本期不做");
        break;
      default:
        note(`[MITM] ${key}`, "认不出的项");
    }
  }
  return seen ? settings : null;
}

/**
 * 一段改写（`[URL Rewrite]`…）逐行转。
 * @param kind 类型。
 * @param lines 段里的行。
 * @param taken 已用的 id（几段共用一份）。
 * @param note 记转不了的。
 * @returns 转出来的。
 */
export function parseRewriteSection(kind: RewriteKind, lines: readonly string[], taken: Set<string>, note: NoteUnsupported): RewriteEntry[] {
  const entries: RewriteEntry[] = [];
  for (const line of lines) {
    const parsed = parseRewriteLine(kind, line, "surge", taken);
    if (parsed.ok) entries.push(parsed.entry);
    else note(`[${Object.keys(rewriteSections).find((name) => rewriteSections[name] === kind) ?? kind}] ${parsed.kind}`, parsed.reason, parsed.sample ? line : undefined);
  }
  return entries;
}

/**
 * 一份配置里改写相关的几段。
 * @param sections 段名 → 行。
 * @param note 记转不了的。
 * @returns 产物；一段都没有为 `null`。
 */
export function parseSurgeRewrite(sections: ReadonlyMap<string, readonly string[]>, note: NoteUnsupported): SurgeRewrite | null {
  const mitmLines = sections.get("MITM") ?? [];
  const mitm = mitmLines.length > 0 ? parseMitmSection(mitmLines, note) : null;
  const taken = new Set<string>();
  const entries: RewriteEntry[] = [];
  for (const [section, kind] of Object.entries(rewriteSections)) {
    const lines = sections.get(section) ?? [];
    if (lines.length > 0) entries.push(...parseRewriteSection(kind, lines, taken, note));
  }
  if (!mitm && entries.length === 0) return null;
  const scripts = new Map<string, ScriptRef>();
  for (const entry of entries) if (entry.script && !scripts.has(entry.script.id)) scripts.set(entry.script.id, entry.script);
  return { mitm, entries, scripts: [...scripts.values()] };
}

/** 每一类各几条。 */
export function rewriteCounts(entries: readonly RewriteEntry[]): Record<RewriteKind, number> {
  const counts: Record<RewriteKind, number> = { url: 0, header: 0, body: 0, mapLocal: 0, script: 0 };
  for (const entry of entries) counts[entry.kind] += 1;
  return counts;
}

// MARK: - 交给宿主的规则表

/** 用户对改写的操作（存储 `rewrite.state`）。 */
export interface RewriteState {
  /** 停用的条目 id（导入的与手动的都在这里）。 */
  disabled: string[];
  /** 停用后又启用的、配置里 `enable=false` 的条目：`disabledByDefault` 不再算数。 */
  enabled: string[];
  /** 用户删掉的导入域名（重新导入后回来）。 */
  removedHosts: string[];
  /** 宿主拒收过的条目 / 脚本 / 域名 → 原因（重新导入或改掉之后清掉）。 */
  broken: Record<string, string>;
}

/** 空的一份。 */
export const emptyRewriteState: Readonly<RewriteState> = { disabled: [], enabled: [], removedHosts: [], broken: {} };

/**
 * 读存储里的一份；缺的、类型不对的回到空。
 * @param raw 存储里的值。
 * @returns 状态。
 */
export function normalizeRewriteState(raw: unknown): RewriteState {
  const source = typeof raw === "object" && raw !== null ? (raw as Partial<RewriteState>) : {};
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);
  const broken: Record<string, string> = {};
  if (source.broken && typeof source.broken === "object") {
    for (const [key, value] of Object.entries(source.broken)) if (typeof value === "string") broken[key] = value;
  }
  return { disabled: strings(source.disabled), enabled: strings(source.enabled), removedHosts: strings(source.removedHosts), broken };
}

/** 一条此刻开没开。 */
export function isEntryEnabled(entry: RewriteEntry, state: RewriteState): boolean {
  if (state.disabled.includes(entry.id)) return false;
  if (entry.disabledByDefault) return state.enabled.includes(entry.id);
  return true;
}

/** 拼规则表要的东西。 */
export interface InterceptInputs {
  /** 回流入站的端口（sing-box `intercept-in`）。 */
  upstreamPort: number;
  /** 导入的 `[MITM]`；没导入为 `null`。 */
  mitm: MitmSettings | null;
  /** 手动加的域名（排在导入的前面：用户亲手加的比导入的排除项优先）。 */
  manualHosts: readonly string[];
  /** 手动的在前、导入的在后。 */
  entries: readonly RewriteEntry[];
  state: RewriteState;
  /** 下载到了的脚本：id → 源码。 */
  scriptSources: Readonly<Record<string, string>>;
}

/** 一条没交给宿主的原因。 */
export interface OmittedEntry {
  id: string;
  reason: string;
}

/**
 * 此刻生效的 MITM 名单：手动的在前，导入的减掉 `hostname-disabled`、用户删掉的、宿主拒收过的；去重，至多 2000 项。
 * @param mitm 导入的。
 * @param manualHosts 手动加的。
 * @param state 用户的操作。
 * @returns 名单。
 */
export function effectiveHosts(mitm: MitmSettings | null, manualHosts: readonly string[], state: RewriteState): string[] {
  const disabled = new Set((mitm?.disabled ?? []).map((host) => host.toLowerCase()));
  const removed = new Set(state.removedHosts.map((host) => host.toLowerCase()));
  const seen = new Set<string>();
  const hosts: string[] = [];
  for (const host of [...manualHosts, ...(mitm?.hostnames ?? []).filter((entry) => !removed.has(entry.toLowerCase()))]) {
    const key = host.toLowerCase();
    if (seen.has(key) || disabled.has(key) || disabled.has(key.replace(/^-/, "")) || state.broken[`host:${key}`] !== undefined) continue;
    seen.add(key);
    hosts.push(host);
    if (hosts.length >= maximumInterceptHosts) break;
  }
  return hosts;
}

/**
 * 交给 `intercept.start` / `update` 的那一份：停用的、宿主拒收过的不交；引用了没下载到（或太大）的脚本的不交；超过上限的截掉并说明。
 * @param inputs 见 {@link InterceptInputs}。
 * @returns 配置与没交的条目。
 */
export function buildInterceptConfig(inputs: InterceptInputs): { config: InterceptConfig; omitted: OmittedEntry[] } {
  const omitted: OmittedEntry[] = [];
  const rules: InterceptRule[] = [];
  const scripts = new Map<string, InterceptScript>();
  for (const entry of inputs.entries) {
    if (!isEntryEnabled(entry, inputs.state)) continue;
    const broken = inputs.state.broken[entry.id];
    if (broken !== undefined) {
      omitted.push({ id: entry.id, reason: broken });
      continue;
    }
    if (entry.kind === "script" && entry.script) {
      const source = inputs.scriptSources[entry.script.id];
      if (source === undefined) {
        omitted.push({ id: entry.id, reason: "脚本还没下载" });
        continue;
      }
      if (inputs.state.broken[entry.script.id] !== undefined) {
        omitted.push({ id: entry.id, reason: inputs.state.broken[entry.script.id] as string });
        continue;
      }
      if (utf8Length(source) > maximumScriptBytes) {
        omitted.push({ id: entry.id, reason: "脚本超过 512 KiB" });
        continue;
      }
      if (!scripts.has(entry.script.id)) {
        if (scripts.size >= maximumInterceptScripts) {
          omitted.push({ id: entry.id, reason: `脚本至多 ${maximumInterceptScripts} 个` });
          continue;
        }
        scripts.set(entry.script.id, { id: entry.script.id, name: entry.script.name, source });
      }
    }
    if (rules.length >= maximumInterceptRules) {
      omitted.push({ id: entry.id, reason: `规则至多 ${maximumInterceptRules} 条` });
      continue;
    }
    rules.push(entry.rule);
  }
  return {
    config: {
      upstream: { host: "127.0.0.1", port: inputs.upstreamPort },
      hosts: effectiveHosts(inputs.mitm, inputs.manualHosts, inputs.state),
      verifyUpstream: !(inputs.mitm?.skipCertVerify ?? false),
      rules,
      scripts: [...scripts.values()],
    },
    omitted,
  };
}

/**
 * 宿主拒收（`invalid.argument`）时 `detail` 里的 JSON Pointer 指向哪一项：`/rules/12/url: …` → 第 12 条规则的 id。
 * @param detail 错误的 `detail`。
 * @param config 交出去的那一份。
 * @returns 要标为「拒收」的键（条目 id、脚本 id，或 `host:<域名>`）与原因；认不出为 `null`。
 */
export function rejectedTarget(detail: string | undefined, config: InterceptConfig): { key: string; reason: string } | null {
  if (!detail) return null;
  const match = /^\/(rules|scripts|hosts)\/(\d+)(\S*)\s*:?\s*(.*)$/.exec(detail.trim());
  if (!match) return null;
  const index = Number(match[2]);
  const reason = clip(`宿主拒收：${match[4] || "不合法"}`, 200);
  if (match[1] === "rules") {
    const rule = config.rules[index];
    return rule ? { key: rule.id, reason } : null;
  }
  if (match[1] === "scripts") {
    const script = config.scripts[index];
    return script ? { key: script.id, reason } : null;
  }
  const host = config.hosts[index];
  return host ? { key: `host:${host.toLowerCase()}`, reason } : null;
}

// MARK: - sing-box 那一条（M-2、M-3、M-6）

/** 一组同端口的名单在 sing-box 规则里的匹配字段。 */
export interface MitmFilterGroup {
  /** `null` = 所有端口（`host:0`）。 */
  ports: number[] | null;
  /** `domain` / `domain_suffix` / `domain_regex` / `ip_cidr`；空对象 = 这一组有 `*`（所有域名）。 */
  match: Record<string, string[]>;
}

/** 转义正则元字符。 */
function escapeRegex(text: string): string {
  return text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

/**
 * 把 MITM 名单编成 sing-box 路由的超集过滤（只要正向项：排除由宿主按顺序判）。
 * `*.x.com` 写成 `domain_suffix: "x.com"`（sing-box 不带点的后缀也匹配 x.com 本身——宁宽勿漏，宿主会把 x.com 透传）；
 * 其余通配写成 `domain_regex`；IPv4 / IPv6 字面量写成 `ip_cidr`。按端口分组：不带端口 = 443、`:0` = 所有端口。
 * @param hosts 生效的名单。
 * @returns 分组；一项正向的都没有为 `[]`。
 */
export function mitmFilter(hosts: readonly string[]): MitmFilterGroup[] {
  const groups = new Map<string, { ports: number[] | null; all: boolean; match: Map<string, Set<string>> }>();
  for (const raw of hosts) {
    if (raw.startsWith("-")) continue;
    let host = raw.toLowerCase();
    let port = 443;
    const bracket = /^\[([^\]]+)\](?::(\d+))?$/.exec(host);
    if (bracket) {
      host = bracket[1] as string;
      if (bracket[2] !== undefined) port = Number(bracket[2]);
    } else {
      const withPort = /^(.*):(\d+)$/.exec(host);
      if (withPort && !withPort[1].includes(":")) {
        host = withPort[1] as string;
        port = Number(withPort[2]);
      }
    }
    if (host.length === 0) continue;
    const key = port === 0 ? "all" : String(port);
    let group = groups.get(key);
    if (!group) {
      group = { ports: port === 0 ? null : [port], all: false, match: new Map() };
      groups.set(key, group);
    }
    const add = (field: string, value: string) => {
      if (!group!.match.has(field)) group!.match.set(field, new Set());
      group!.match.get(field)!.add(value);
    };
    if (host === "*") {
      group.all = true;
    } else if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
      add("ip_cidr", `${host}/32`);
    } else if (host.includes(":")) {
      add("ip_cidr", `${host}/128`);
    } else if (!/[*?]/.test(host)) {
      add("domain", host);
    } else if (/^\*\.[^*?]+$/.test(host)) {
      add("domain_suffix", host.slice(2));
    } else {
      add("domain_regex", `^${escapeRegex(host).replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
    }
  }
  return [...groups.values()].map((group) => ({
    ports: group.ports,
    match: group.all ? {} : Object.fromEntries([...group.match].map(([field, values]) => [field, [...values]])),
  }));
}
