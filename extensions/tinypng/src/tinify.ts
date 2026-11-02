/**
 * TinyPNG（Tinify）HTTP API 的那一小块（纯函数）：地址、认证头、读 `/shrink` 的回复、把错误响应翻成一句人话。
 *
 * 一张图两步（https://tinypng.com/developers/reference）：
 * 1. `POST https://api.tinify.com/shrink`，请求体是图片字节 → `201 Created`，JSON `{ input: { size, type }, output: { size, type, width, height, ratio, url } }`，
 *    `Location` 头也是 `output.url`，`Compression-Count` 头是这个 key 本月已经压过的张数；
 * 2. `GET output.url`（同样带认证）→ 压好的图。
 * 认证是 HTTP Basic，用户名固定 `api`、密码是 API key。出错时回 JSON `{ error, message }`。
 */

/** 唯一会访问的主机（manifest `network.hosts` 只写它）。 */
export const tinifyHost = "api.tinify.com";
/** 上传的那个地址。 */
export const shrinkURL = `https://${tinifyHost}/shrink`;

/** TinyPNG 收的格式（小写扩展名）→ 上传时写的 `Content-Type`。宿主不猜请求体的类型，由扩展自己写。 */
const contentTypes: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  avif: "image/avif",
};

/** 动作认的扩展名（`describe` 里报给 Jarvis）。 */
export const supportedExtensions: readonly string[] = Object.keys(contentTypes);

/**
 * 上传时的 `Content-Type`。
 * @param extension 小写扩展名（宿主给的 `file.extension`）。
 * @returns MIME 类型；TinyPNG 不收的为 `undefined`。
 */
export function contentTypeOf(extension: string): string | undefined {
  return contentTypes[extension.toLowerCase()];
}

/**
 * HTTP Basic 认证头：`Basic base64("api:<key>")`。
 * @param key API key（已去掉首尾空白）。
 * @param encodeBase64 把文字编成 Base64 的函数（扩展里是 `jarvis.text.base64.encode`，测试里是 node 的 `Buffer`）。
 * @returns `Authorization` 头的值。
 */
export function authorizationHeader(key: string, encodeBase64: (text: string) => string): string {
  return `Basic ${encodeBase64(`api:${key}`)}`;
}

/**
 * 不分大小写地读一个响应头：宿主照服务器给的原样交回名字（`Compression-Count` / `compression-count` 都可能）。
 * @param headers 响应头。
 * @param name 头的名字。
 * @returns 值；没有为 `undefined`。
 */
export function headerValue(headers: Readonly<Record<string, string>>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

/**
 * 本月已用张数（`Compression-Count` 头）。
 * @param headers 响应头。
 * @returns 非负整数；没有或读不懂为 `undefined`。
 */
export function compressionCount(headers: Readonly<Record<string, string>>): number | undefined {
  const raw = headerValue(headers, "Compression-Count")?.trim();
  if (raw === undefined || !/^\d+$/.test(raw)) return undefined;
  return Number(raw);
}

/**
 * 下载地址只认 `https://api.tinify.com/…`：照字面比，`api.tinify.com.evil.tld`、`api.tinify.com@evil.tld` 都不算。
 * 宿主本来也会拦白名单之外的主机，这里先拦是为了给一句说得清的话，而不是一句「没有声明要访问」。
 * @param url `/shrink` 回复里的 `output.url`（或 `Location` 头）。
 * @returns 是不是 TinyPNG 自己的地址。
 */
export function isTinifyURL(url: string): boolean {
  return /^https:\/\/api\.tinify\.com(?::443)?\//i.test(url);
}

/** `/shrink` 回复里用得上的几项。 */
export interface ShrinkResult {
  /** 原图字节数（TinyPNG 收到的）。 */
  inputSize: number;
  /** 压好的字节数。 */
  outputSize: number;
  /** 压好的那一份在哪儿取。 */
  url: string;
}

/**
 * 读 `/shrink` 的 JSON 回复。`output.url` 缺了时用 `Location` 头（两者是同一个地址）。
 * @param text 响应正文。
 * @param location `Location` 头。
 * @returns 读出来的几项；不是那个形状为 `undefined`。
 */
export function parseShrink(text: string, location?: string): ShrinkResult | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof json !== "object" || json === null) return undefined;
  const { input, output } = json as { input?: { size?: unknown }; output?: { size?: unknown; url?: unknown } };
  const inputSize = input?.size;
  const outputSize = output?.size;
  if (typeof inputSize !== "number" || typeof outputSize !== "number" || !(inputSize >= 0) || !(outputSize >= 0)) return undefined;
  const url = typeof output?.url === "string" && output.url !== "" ? output.url : location;
  if (url === undefined || url === "") return undefined;
  return { inputSize, outputSize, url };
}

/**
 * 错误响应里 TinyPNG 写的那一句（`message`，退而求其次 `error`）。
 * @param text 响应正文。
 * @returns 那一句（≤ 120 字）；不是 JSON 或没有为 `undefined`。
 */
export function serviceMessage(text: string): string | undefined {
  try {
    const json = JSON.parse(text) as { message?: unknown; error?: unknown };
    const message = typeof json?.message === "string" && json.message.trim() !== "" ? json.message : typeof json?.error === "string" ? json.error : undefined;
    const trimmed = message?.trim();
    if (!trimmed) return undefined;
    return trimmed.length > 120 ? `${trimmed.slice(0, 119)}…` : trimmed;
  } catch {
    return undefined;
  }
}

/** 一张图没压成的原因。`fatal` = 换下一张也一样（key 不对、额度用完），整批停在这里。 */
export interface Failure {
  reason: string;
  fatal: boolean;
}

/** 401：key 填错了。后面每一张都会一样，停下。 */
export const unauthorizedReason = "API key 不对";
/** 429：这个 key 本月的免费额度（或付费上限）用完了。后面每一张都会一样，停下。 */
export const quotaReason = "这个 key 本月的额度用完了";
/** 415：TinyPNG 认不出这张图（扩展名对、内容不是）。 */
export const unsupportedReason = "TinyPNG 不收这种文件";

/**
 * 把一个非 2xx 的响应翻成一句人话。
 * @param status HTTP 状态码。
 * @param text 响应正文（TinyPNG 的错误 JSON）。
 * @returns 原因与要不要停下整批。
 */
export function failureOf(status: number, text: string): Failure {
  if (status === 401) return { reason: unauthorizedReason, fatal: true };
  if (status === 429) return { reason: quotaReason, fatal: true };
  if (status === 415) return { reason: unsupportedReason, fatal: false };
  return { reason: serviceMessage(text) ?? `HTTP ${status}`, fatal: false };
}
