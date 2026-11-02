/**
 * `files.actions` 的实现：一个动作「TinyPNG」，一张一张地「传上去 → 取回来」。
 *
 * - **describe** 总是报这个动作，没填 key 也报：用户在转盘上看得见它，才知道有这个能力；点了再告诉他去哪儿填 key。
 * - **run** 对每一张：`POST /shrink`（`bodyFile` = 宿主颁的文件句柄，请求体就是那张图的字节）→ 读回复 → 压完不比原图小就不交产物 →
 *   `GET output.url`（`saveTo` = 这一次的暂存目录 + 产物名，压好的图直接落盘）。产物照旧由 Jarvis 放进当前文件夹、选中、⌘Z 可撤销。
 * - 并发 1：TinyPNG 按张计额度，一张一张来，取消时停在下一张之前（已经在路上的那一次等它回来）。
 * - 一张失败不挡后面的；key 不对（401）、额度用完（429）、没授权联网时后面每一张都会一样，整批停在这里。
 */
import { JarvisError, jarvis } from "@fusionseek/jarvis-extension-sdk";
import type {
  CancelSignal,
  FileActionFile,
  FileActionsDescription,
  FileActionsEngine,
  FileActionsProgress,
  FileActionsRequest,
  FileActionsResult,
  NetFetchInit,
  NetResponse,
  ServiceContext,
} from "@fusionseek/jarvis-extension-sdk";
import { cleanSuffix, productName } from "./naming.js";
import type { Tally } from "./summary.js";
import { failureMessage, summarize } from "./summary.js";
import {
  authorizationHeader,
  compressionCount,
  contentTypeOf,
  failureOf,
  headerValue,
  isTinifyURL,
  parseShrink,
  shrinkURL,
  supportedExtensions,
  unsupportedReason,
} from "./tinify.js";

/** 动作 id（`describe` 里报的那一个）。 */
export const actionId = "compress";

/**
 * 没填 key 时的那一句。服务的偏好画在 设置 › 文件 ·「文件动作」里这个服务那一块（不在「设置 · 扩展」——那一页只写一句「开关与设置在 设置 · 文件」）。
 */
export const missingKeyMessage = "先在 设置 · 文件 · TinyPNG 里填 API key";

/** 进度说明的上限（files.actions 契约：≤ 80 字）。 */
const maximumProgressMessage = 80;

/**
 * 报给 Jarvis 的动作：认 TinyPNG 收的四种格式，只认文件、1–200 张。没有 `produces`——产物与原图同一种格式。
 * @returns `describe` 的返回。
 */
export function describeActions(): FileActionsDescription {
  return {
    actions: [
      {
        id: actionId,
        title: "TinyPNG",
        symbol: "leaf",
        extensions: [...supportedExtensions],
        files: true,
        folders: false,
        minimum: 1,
        maximum: 200,
      },
    ],
  };
}

/** 一张没压成。`fatal` = 后面每一张都会一样，整批停下。 */
class FileFailure extends Error {
  constructor(
    message: string,
    readonly fatal = false,
  ) {
    super(message);
  }
}

/** 取消：Jarvis 不再看这一次的结果。 */
function cancelledError(): JarvisError {
  return new JarvisError({ code: "cancelled", message: "已取消" });
}

/** 截到 `limit` 个字，截了的话末尾是「…」。 */
function clip(text: string, limit: number): string {
  const characters = Array.from(text);
  return characters.length <= limit ? text : `${characters.slice(0, limit - 1).join("")}…`;
}

/**
 * 发一次请求；宿主拒绝（没授权、网络不通、超时、超限）时翻成这一张的失败。取消照旧往外抛。
 * 没授权联网（`permission.denied`）或声明对不上（`capability.undeclared`）时后面每一张都一样，算整批停下。
 */
async function send(url: string, init: NetFetchInit): Promise<NetResponse> {
  try {
    return await jarvis.net.fetch(url, init);
  } catch (error) {
    if (error instanceof JarvisError) {
      if (error.code === "cancelled") throw cancelledError();
      const fatal = error.code === "permission.denied" || error.code === "capability.undeclared";
      throw new FileFailure(error.detail ? `${error.message}：${error.detail}` : error.message, fatal);
    }
    throw new FileFailure(error instanceof Error ? error.message : String(error));
  }
}

/** 一张图的结果：交了产物，或压不动。 */
type Compressed = { kind: "saved"; output: string; inputSize: number; outputSize: number } | { kind: "skipped" };

/** 压一张需要的东西。 */
interface Job {
  authorization: string;
  directory: string;
  suffix: string;
  /** 这一次已经用掉的产物名（小写）。 */
  taken: Set<string>;
  signal: CancelSignal;
  /** 读到一次 `Compression-Count`。 */
  onCount: (count: number) => void;
  /** 传上去了（这一张的一半）。 */
  onUploaded: () => void;
}

/** 压一张：传上去、读回复、取回来。 */
async function compressOne(file: FileActionFile, job: Job): Promise<Compressed> {
  const type = contentTypeOf(file.extension);
  if (file.folder || type === undefined) throw new FileFailure(unsupportedReason);

  const upload = await send(shrinkURL, {
    method: "POST",
    headers: { Authorization: job.authorization, "Content-Type": type },
    bodyFile: file.file,
  });
  // 429 的回复里也带着它：额度用完时照样写「本月已用 500 张」。
  const count = compressionCount(upload.headers);
  if (count !== undefined) job.onCount(count);
  if (upload.status < 200 || upload.status >= 300) {
    const failure = failureOf(upload.status, upload.text);
    throw new FileFailure(failure.reason, failure.fatal);
  }
  const shrink = parseShrink(upload.text, headerValue(upload.headers, "Location"));
  if (!shrink) throw new FileFailure("TinyPNG 的回复读不懂");
  job.onUploaded();
  if (shrink.outputSize >= shrink.inputSize) return { kind: "skipped" };
  if (!isTinifyURL(shrink.url)) throw new FileFailure("TinyPNG 给的下载地址不在 api.tinify.com 上");
  if (job.signal.cancelled) throw cancelledError();

  const name = productName(file.name, job.suffix, job.taken);
  const download = await send(shrink.url, {
    method: "GET",
    headers: { Authorization: job.authorization },
    saveTo: { directory: job.directory, output: name },
  });
  if (download.status < 200 || download.status >= 300) {
    const failure = failureOf(download.status, download.text);
    throw new FileFailure(failure.reason, failure.fatal);
  }
  if (!download.saved) throw new FileFailure("压好的图没存下来");
  return { kind: "saved", output: download.saved.output, inputSize: shrink.inputSize, outputSize: download.saved.byteCount };
}

/**
 * 压一批。
 * @param request 宿主的入参（文件句柄与暂存目录）。
 * @param context 服务上下文（读产物后缀）。
 * @param progress 报进度：每一张传上去报 0.5、取回来（或压不动、没压成）报 1。
 * @param signal 取消。
 * @returns 产物名与一句话；一个产物都没有而且有没压成的时抛错（Jarvis 把错误写给用户）。
 */
export async function compressFiles(
  request: FileActionsRequest,
  context: ServiceContext,
  progress: (progress: FileActionsProgress) => void,
  signal: CancelSignal,
): Promise<FileActionsResult> {
  if (request.action !== actionId) throw new JarvisError({ code: "invalid.argument", message: `不认识的动作 ${request.action}` });
  const stored = await jarvis.preferences.get<unknown>("apiKey");
  const key = typeof stored === "string" ? stored.trim() : "";
  if (key === "") throw new JarvisError({ code: "host.failure", message: missingKeyMessage });

  const authorization = authorizationHeader(key, (text) => jarvis.text.base64.encode(text));
  const suffix = cleanSuffix(context.preferences?.suffix);
  const total = request.files.length;
  const fractions = request.files.map(() => 0);
  const report = (index: number, fraction: number) => {
    fractions[index] = fraction;
    const overall = total === 0 ? 1 : fractions.reduce((sum, value) => sum + value, 0) / total;
    const name = request.files[index]?.name ?? "";
    progress({ fraction: overall, message: clip(`第 ${index + 1} / ${total} 张：${name}`, maximumProgressMessage), files: [{ index, fraction }] });
  };

  const outputs: string[] = [];
  const taken = new Set<string>();
  const tally: Tally = { produced: [], skipped: [], failed: [] };
  for (const [index, file] of request.files.entries()) {
    if (signal.cancelled) throw cancelledError();
    report(index, 0);
    try {
      const result = await compressOne(file, {
        authorization,
        directory: request.directory,
        suffix,
        taken,
        signal,
        onCount: (count) => {
          tally.compressionCount = count;
        },
        onUploaded: () => report(index, 0.5),
      });
      if (result.kind === "saved") {
        outputs.push(result.output);
        taken.add(result.output.toLowerCase());
        tally.produced.push({ inputSize: result.inputSize, outputSize: result.outputSize });
      } else {
        tally.skipped.push(file.name);
      }
    } catch (error) {
      if (!(error instanceof FileFailure)) throw error;
      if (error.fatal) {
        tally.stopped = { reason: error.message, remaining: total - index };
        break;
      }
      tally.failed.push({ name: file.name, reason: error.message });
    }
    report(index, 1);
  }

  if (outputs.length === 0 && (tally.failed.length > 0 || tally.stopped)) {
    throw new JarvisError({ code: "host.failure", message: failureMessage(tally) });
  }
  return { outputs, message: summarize(tally) };
}

export const tinifyEngine: FileActionsEngine = {
  describe() {
    return describeActions();
  },

  run(request: FileActionsRequest, context: ServiceContext, progress: (progress: FileActionsProgress) => void, signal: CancelSignal): Promise<FileActionsResult> {
    return compressFiles(request, context, progress, signal);
  },
};
