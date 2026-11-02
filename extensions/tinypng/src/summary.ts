/**
 * 一批压完之后的那一句话（纯函数）。
 *
 * - 有产物：`files.actions · run` 的 `message`（≤ 200 字），「3 张，省下 62%；本月已用 15 张」，后面跟上压不动的、没压成的、停在哪里；
 * - 一个产物都没有、也没有出错（全都压不动）：同样是 `message`——Jarvis 在一个产物都没有时把它写给用户；
 * - 一个产物都没有、而且有没压成的：抛错用的那一句（`failureMessage`），与「文件转换」一样每张一行、至多三行。
 */

/** 一批的账。 */
export interface Tally {
  /** 每一张交了产物的：原图与压好的字节数。 */
  produced: { inputSize: number; outputSize: number }[];
  /** 压完不比原图小、没交产物的（文件名）。 */
  skipped: string[];
  /** 没压成的（文件名与原因）。 */
  failed: { name: string; reason: string }[];
  /** 整批停下了（key 不对、额度用完）：原因，与包括出错那一张在内还剩几张没压。 */
  stopped?: { reason: string; remaining: number };
  /** 这个 key 本月已用张数（最后一次 `/shrink` 回复的 `Compression-Count`）。 */
  compressionCount?: number;
}

/** `message` 的上限（files.actions 契约）。 */
const maximumMessageLength = 200;

/** 截到上限，截了的话末尾是「…」。 */
function clip(text: string, limit = maximumMessageLength): string {
  const characters = Array.from(text);
  return characters.length <= limit ? text : `${characters.slice(0, limit - 1).join("")}…`;
}

/**
 * 省下了百分之几：按字节总数算（大图省下的多，按张平均会把它冲淡）。
 * @param produced 交了产物的那几张。
 * @returns 0–100 的整数。
 */
export function savedPercent(produced: Tally["produced"]): number {
  const input = produced.reduce((sum, entry) => sum + entry.inputSize, 0);
  const output = produced.reduce((sum, entry) => sum + entry.outputSize, 0);
  if (input <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - output / input) * 100)));
}

/** 「这张」/「这 3 张」。 */
function these(count: number): string {
  return count === 1 ? "这张" : `这 ${count} 张`;
}

/**
 * `run` 交回的 `message`。
 * @param tally 这一批的账。
 * @returns 一句话（≤ 200 字）。
 */
export function summarize(tally: Tally): string {
  const parts: string[] = [];
  if (tally.produced.length > 0) {
    parts.push(`${tally.produced.length} 张，省下 ${savedPercent(tally.produced)}%`);
  } else if (tally.skipped.length > 0) {
    parts.push(`${these(tally.skipped.length)}已经压不动了（TinyPNG 压完不比原图小）`);
  }
  if (tally.compressionCount !== undefined) parts.push(`本月已用 ${tally.compressionCount} 张`);
  if (tally.produced.length > 0 && tally.skipped.length > 0) parts.push(`${tally.skipped.length} 张已经压不动了`);
  const first = tally.failed[0];
  if (first) parts.push(`${tally.failed.length} 张没压成（${first.name}：${first.reason}）`);
  if (tally.stopped) parts.push(`${tally.stopped.reason}，剩下 ${tally.stopped.remaining} 张没压`);
  return clip(parts.join("；"));
}

/**
 * 一个产物都没有、又有没压成的时，抛错用的那一句。整批停下了就先写停下的原因（「API key 不对」）；每张一行，至多三行。
 * @param tally 这一批的账。
 * @returns 写给用户的那一句。
 */
export function failureMessage(tally: Tally): string {
  const lines: string[] = [];
  if (tally.stopped) {
    const tried = tally.failed.length + tally.skipped.length;
    lines.push(tried === 0 ? tally.stopped.reason : `${tally.stopped.reason}，剩下 ${tally.stopped.remaining} 张没压`);
  }
  for (const failure of tally.failed.slice(0, 3)) lines.push(`${failure.name}：${failure.reason}`);
  if (tally.failed.length > 3) lines.push(`另有 ${tally.failed.length - 3} 张没压成`);
  if (tally.skipped.length > 0) lines.push(`另有 ${tally.skipped.length} 张已经压不动了`);
  return lines.join("\n");
}
