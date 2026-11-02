/**
 * 产物名（纯函数）：压好的图叫「原名 + 后缀 + 原扩展名」，扩展名照原样的大小写（`IMG_0001.JPG` → `IMG_0001-tiny.JPG`）。
 *
 * 规矩照宿主的产物名（`ExtensionFileActionsContract.isOutputName`）：1–255 个 UTF-8 字节、不以 `.` 开头、不带 `/` 与 `:`、不带控制字符。
 * 不合规的名字宿主整个拒收（`invalid.argument`），所以这里先把它们洗掉，而不是指望用户的文件名与后缀都规矩。
 */

/** 产物后缀的默认值（与 manifest `suffix` 偏好的 `default` 一致）。 */
export const defaultSuffix = "-tiny";

/** 产物名的上限：255 个 UTF-8 字节（APFS 的文件名上限，宿主按它校验）。 */
const maximumNameBytes = 255;

/** 宿主不收的字符：路径分隔符（`/`，以及 Finder 里显示成 `/` 的 `:`）与控制 / 格式字符。 */
const forbidden = /[/:\p{Cc}\p{Cf}]/gu;

/** UTF-8 字节数。 */
export function utf8ByteLength(text: string): number {
  let count = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    count += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return count;
}

/**
 * 偏好里的后缀：去掉宿主不收的字符。不是字符串（偏好还没读到）时用默认值；空串就是空串——与原图同名，宿主放进文件夹时按「名字 2」避开。
 * @param raw `context.preferences.suffix`。
 * @returns 洗过的后缀。
 */
export function cleanSuffix(raw: unknown): string {
  if (typeof raw !== "string") return defaultSuffix;
  return raw.replace(forbidden, "");
}

/**
 * 把文件名拆成名称与扩展名（不带点，大小写照原样）。没有扩展名、或名字以点开头且只有那一个点（`.png`）时扩展名为空串。
 * 名称里宿主不收的字符换成 `-`、开头的点去掉，剩不下东西时叫「未命名」。
 * @param name 原文件名（不含目录）。
 * @returns 名称与扩展名。
 */
export function splitName(name: string): { stem: string; extension: string } {
  const dot = name.lastIndexOf(".");
  const rawStem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot + 1).replace(forbidden, "") : "";
  const stem = rawStem.replace(forbidden, "-").replace(/^\.+/, "") || "未命名";
  return { stem, extension };
}

/** 从开头起截到不超过 `bytes` 个 UTF-8 字节（不切开一个字符）；至少留一个字。 */
function clip(text: string, bytes: number): string {
  let used = 0;
  let result = "";
  for (const character of text) {
    const size = utf8ByteLength(character);
    if (used + size > bytes && result !== "") break;
    used += size;
    result += character;
  }
  return result;
}

/**
 * 产物名：名称 + 后缀 + 原扩展名。同一次里已经用过的名字（不分大小写，同 APFS 默认）再加「 2」「 3」……——
 * 暂存目录里不能有两个同名的产物（宿主以 `invalid.argument` 拒绝第二个），而两张同名的图可以来自不同的文件夹（搜索结果里多选）。
 * 太长时截名称，后缀、编号与扩展名保持完整。
 * @param name 原文件名。
 * @param suffix 洗过的后缀（`cleanSuffix`）。
 * @param taken 这一次已经用掉的产物名（小写）。
 * @returns 产物名（不改 `taken`，用上了再由调用方记下）。
 */
export function productName(name: string, suffix: string, taken: ReadonlySet<string>): string {
  const { stem, extension } = splitName(name);
  const tail = extension === "" ? "" : `.${extension}`;
  for (let index = 1; ; index += 1) {
    const counter = index === 1 ? "" : ` ${index}`;
    const fixed = `${suffix}${counter}${tail}`;
    const room = maximumNameBytes - utf8ByteLength(fixed);
    const candidate = `${clip(stem, Math.max(1, room))}${fixed}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}
