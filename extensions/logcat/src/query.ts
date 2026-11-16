/**
 * 过滤框里那一行字 → `logView` 的条件。纯函数：不碰宿主、不碰时间，单测直接调。
 *
 * 写法（与 Android Studio 新版 Logcat 的查询同一种口味，只留最常用的几样）：
 *
 * | 写法 | 意思 |
 * | --- | --- |
 * | `tag:OkHttp` | 标签包含 OkHttp（不分大小写）；写几个就是「其一即可」 |
 * | `-tag:chatty` | 标签包含 chatty 的不看 |
 * | `level:W` / `level:warn` | 只看 W 及以上（与页面上的级别 chip 取交集） |
 * | `pid:1234` | 只看这个进程（与「进程」下拉取交集） |
 * | `/time.*out/` | 正文按正则找（不分大小写）；斜杠里可以有空格 |
 * | 其余的字 | 正文包含这一串（按空格原样拼回去） |
 *
 * **只认得这几种前缀**：`http://x` 这种带冒号的普通文字照常当正文，不会被当成一个不认识的条件吞掉。
 */
import type { LogLevelLetter } from "@fusionseek/jarvis-extension-sdk";

/** 从低到高。`level:W` = W 与它右边的几档。 */
export const levelOrder: readonly LogLevelLetter[] = ["V", "D", "I", "W", "E", "F"];

/** 宿主的上限（`logView.filter`）：标签各 ≤ 16 个、正文 ≤ 200 字、pid ≤ 256 个。 */
export const limits = { tags: 16, text: 200, pids: 256 } as const;

/** 一行过滤字解析出来的条件。 */
export interface ParsedQuery {
  tags: string[];
  excludeTags: string[];
  /** `level:` 给的最低一档；没写为 `null`。 */
  minimumLevel: LogLevelLetter | null;
  pids: number[];
  /** 正文条件；没写为空串。 */
  text: string;
  /** `text` 是 `/…/` 里的正则。 */
  regex: boolean;
  /** 写了却用不上的那几处（「level:xyz 不认识」）：页面上小字说一句，其余照常生效。 */
  problems: string[];
}

const levelWords: Record<string, LogLevelLetter> = {
  v: "V",
  verbose: "V",
  d: "D",
  debug: "D",
  i: "I",
  info: "I",
  w: "W",
  warn: "W",
  warning: "W",
  e: "E",
  error: "E",
  f: "F",
  fatal: "F",
  a: "F",
  assert: "F",
};

/**
 * 解析过滤框。
 * @param input 用户敲的那一行。
 * @returns 条件；空串得到「什么都不限」。
 */
export function parseQuery(input: string): ParsedQuery {
  const result: ParsedQuery = { tags: [], excludeTags: [], minimumLevel: null, pids: [], text: "", regex: false, problems: [] };
  const words: string[] = [];
  const tokens = input.trim().split(/\s+/).filter((token) => token !== "");
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    // `/…/`：从一个以 / 开头的词起，吃到第一个以 / 结尾的词（斜杠里可以有空格）。
    if (token.startsWith("/") && !result.regex) {
      let end = index;
      while (end < tokens.length && !(tokens[end]!.endsWith("/") && (end > index || tokens[end]!.length > 1))) end += 1;
      if (end < tokens.length) {
        const pattern = tokens.slice(index, end + 1).join(" ").slice(1, -1);
        if (pattern !== "") {
          result.text = pattern;
          result.regex = true;
          index = end;
          continue;
        }
      }
    }
    const lower = token.toLowerCase();
    if (lower.startsWith("tag:") && token.length > 4) {
      result.tags.push(token.slice(4));
      continue;
    }
    if (lower.startsWith("-tag:") && token.length > 5) {
      result.excludeTags.push(token.slice(5));
      continue;
    }
    if (lower.startsWith("level:") && token.length > 6) {
      const level = levelWords[lower.slice(6)];
      if (level) result.minimumLevel = level;
      else result.problems.push(`不认识的级别「${token.slice(6)}」：只认 V D I W E F`);
      continue;
    }
    if (lower.startsWith("pid:") && token.length > 4) {
      const pid = Number(token.slice(4));
      if (Number.isInteger(pid) && pid > 0) result.pids.push(pid);
      else result.problems.push(`「${token}」不是一个进程号`);
      continue;
    }
    words.push(token);
  }
  if (!result.regex) result.text = words.join(" ");
  else if (words.length > 0) result.problems.push("有正则时其余的字不再当正文条件");
  result.tags = dedupe(result.tags).slice(0, limits.tags);
  result.excludeTags = dedupe(result.excludeTags).slice(0, limits.tags);
  result.pids = [...new Set(result.pids)].slice(0, limits.pids);
  if (result.text.length > limits.text) {
    result.text = result.text.slice(0, limits.text);
    result.problems.push(`正文条件只取前 ${limits.text} 个字`);
  }
  if (result.regex && !isValidRegex(result.text)) result.problems.push("正则写得不对：这一条不生效");
  return result;
}

/** `level:W` → W E F。 */
export function levelsFrom(minimum: LogLevelLetter): LogLevelLetter[] {
  return levelOrder.slice(levelOrder.indexOf(minimum));
}

function dedupe(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isValidRegex(pattern: string): boolean {
  try {
    new RegExp(pattern, "i");
    return true;
  } catch {
    return false;
  }
}
