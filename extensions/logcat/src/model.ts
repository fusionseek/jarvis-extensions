/**
 * 页面上那几个决定的纯函数：挑哪台设备、进程 chip 里列什么、选中的进程此刻对应哪些 pid、筛选 chip 怎么拼给 `logView`、状态行怎么说。
 * 不碰宿主、不碰定时器，单测直接调。
 */
import type { AndroidDevice, AndroidProcess, LogLevelLetter, LogViewFilter } from "@fusionseek/jarvis-extension-sdk";

/** 级别从低到高（chip 的先后）。 */
export const levelOrder: readonly LogLevelLetter[] = ["V", "D", "I", "W", "E", "F"];

/** 宿主的上限（`logView.filter`）：标签各 ≤ 16 个、正文与正则 ≤ 200 字。 */
export const limits = { tags: 16, text: 200 } as const;

/** 设备轮询的间隔：拔插要在几秒内看得见；一次 `adb devices -l` 不到 50 ms，每 3 秒一次不占什么。 */
export const devicePollMs = 3000;
/** 进程轮询的间隔：应用崩溃重启换了 pid，要在几秒内跟上；`ps -A` 一次约 100–300 ms，比设备轮询疏一档。 */
export const processPollMs = 5000;
/** 一个进程名至多记住几个 pid：应用一次次崩溃重启时只留最近的 64 个，过滤条件不至于无限长。 */
export const maximumTrackedPids = 64;
/** 进程下拉至多列几项：应用进程在前；一台手机的本地守护进程有几百个，再多就只是一列没人看的名字。 */
export const maximumProcessOptions = 200;

/** 「显示行数」的几档（偏好 `bufferLines` 的 options，值是字符串）。 */
export const bufferLineChoices: readonly { value: string; title: string }[] = [
  { value: "1000", title: "1,000 行" },
  { value: "5000", title: "5,000 行" },
  { value: "10000", title: "1 万行" },
  { value: "20000", title: "2 万行" },
  { value: "50000", title: "5 万行" },
  { value: "100000", title: "10 万行" },
];
/** 默认 1 万行（仓库主人点名的数）。 */
export const defaultBufferLines = 10_000;

/**
 * 偏好里存的行数 → 一个能交给 `android.logcat` 的整数；不认识的值回到默认。
 * @param raw `preferences.bufferLines`（select 的值是字符串）。
 * @returns 行数。
 */
export function bufferLinesFrom(raw: unknown): number {
  const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  return bufferLineChoices.some((choice) => Number(choice.value) === value) ? value : defaultBufferLines;
}

/**
 * 挑设备。
 *
 * - 选着的那台能用：留着。
 * - 选着的那台手里还有一条流（`sticky`）：掉线了、拔掉了也留着——日志区还画着那一份，等它回来自己接上；用户要换得自己在下拉里换。
 *   页面离开时流关掉了，再进来就不再死守一台不在的设备。
 * - 否则有能用的就选第一台能用的（只连着一台时就是它）；一台能用的都没有时选第一台，好说清它怎么了。
 * @param devices adb 此刻看得见的设备。
 * @param current 此刻选着的序列号。
 * @param sticky 选着的那台此刻有一条流（日志区还画着它）。
 * @returns 序列号；一台都没有、之前也没接上过时为 `null`。
 */
export function chooseSerial(devices: readonly AndroidDevice[], current: string | null, sticky = false): string | null {
  const present = current === null ? undefined : devices.find((device) => device.serial === current);
  if (present?.ready) return current;
  if (current !== null && sticky) return current;
  const ready = devices.find((device) => device.ready);
  if (ready) return ready.serial;
  return present ? current : (devices[0]?.serial ?? null);
}

/**
 * 一台读不了的设备该怎么跟用户说（与「手机应用」同一套说法）。
 * @param device 不是 `ready` 的那台。
 * @returns 标题与提示。
 */
export function deviceIssue(device: AndroidDevice): { title: string; hint: string } {
  switch (device.state) {
    case "unauthorized":
      return { title: `${device.name} 还没允许这台电脑调试`, hint: "在手机上允许 USB 调试；允许之后这里自己接上" };
    case "offline":
      return { title: `${device.name} 离线`, hint: "重新插一次 USB 线，或在手机上关掉再打开 USB 调试" };
    default:
      return { title: `${device.name} 此刻读不了日志`, hint: "它不在正常开机的系统里（recovery、sideload 之类）；开机进系统后这里自己接上" };
  }
}

/**
 * 进程名 `candidate` 算不算选中的 `selected`：同名，或是它的子进程（`包名:子进程`）。
 * @param candidate 一个进程的名字。
 * @param selected 下拉里选的名字。
 * @returns 算。
 */
export function belongsTo(candidate: string, selected: string): boolean {
  return candidate === selected || candidate.startsWith(`${selected}:`);
}

/**
 * 选中的进程此刻与曾经出现过的 pid：旧的在前、新的接在后面，超出上限丢最旧的。
 *
 * **为什么不只留此刻的**：应用崩溃重启就换了 pid，而崩溃前那一段（往往就是崩溃堆栈）正是要看的；只留此刻的，那一段会在重启的那一刻从屏幕上消失。
 * @param tracked 之前记住的。
 * @param processes 此刻的进程。
 * @param selected 选中的进程名。
 * @returns 新的 pid 列表。
 */
export function trackPids(tracked: readonly number[], processes: readonly AndroidProcess[], selected: string): number[] {
  const next = [...tracked];
  for (const process of processes) {
    if (belongsTo(process.name, selected) && !next.includes(process.pid)) next.push(process.pid);
  }
  return next.length > maximumTrackedPids ? next.slice(next.length - maximumTrackedPids) : next;
}

/** 进程下拉的一项。 */
export interface ProcessOption {
  value: string;
  title: string;
  detail?: string;
}

/** 「全部进程」那一项的值：进程名里不会出现空串。 */
export const allProcesses = "";

/**
 * 进程下拉：「全部进程」+ 应用进程（按名字）+ 其余进程（按名字），至多 {@link maximumProcessOptions} 项。
 * 选着的进程此刻没在跑时仍列一项「（未运行）」：下拉里得找得到它，才取消得了。
 * @param processes 此刻的进程；`null` = 还没读到。
 * @param selected 选中的进程名；`null` = 全部。
 * @returns 下拉的选项。
 */
export function processOptions(processes: readonly AndroidProcess[] | null, selected: string | null): ProcessOption[] {
  const options: ProcessOption[] = [{ value: allProcesses, title: "全部进程" }];
  const byName = (lhs: AndroidProcess, rhs: AndroidProcess) => lhs.name.localeCompare(rhs.name) || lhs.pid - rhs.pid;
  const list = [...(processes ?? [])];
  const seen = new Set<string>();
  const ordered = [...list.filter((process) => process.app).sort(byName), ...list.filter((process) => !process.app).sort(byName)];
  for (const process of ordered) {
    if (options.length >= maximumProcessOptions) break;
    // 同名的几个进程（极少见）只列一项：选的是名字，pid 由轮询去跟。
    if (seen.has(process.name)) continue;
    seen.add(process.name);
    options.push({ value: process.name, title: `${process.name} (${process.pid})`, detail: process.user });
  }
  if (selected !== null && selected !== allProcesses && !seen.has(selected)) {
    options.splice(1, 0, { value: selected, title: `${selected}（未运行）` });
  }
  return options;
}

// ── 筛选 ────────────────────────────────────────────────────────────────

/**
 * 「添加筛选」里能加的几种（1.0.0 过滤框能写的那几样，各成一枚 chip）。进程不在这里：它是一直在的那一枚（不能移除）；
 * 级别也不在：六颗 chip 一按就切，比收进弹层快。
 */
export type FilterKind = "tags" | "excludeTags" | "text" | "lineRegex";

/** 已加进来的一枚筛选。刚加进来还没填的不限任何东西。 */
export type ActiveFilter = TagFilter | TextFilter;
/** 标签类：多选。 */
export interface TagFilter {
  kind: "tags" | "excludeTags";
  values: string[];
}
/** 文字类：一行输入。 */
export interface TextFilter {
  kind: "text" | "lineRegex";
  text: string;
}

/**
 * 是不是标签类（`kind` 本身是联合时 TypeScript 收不窄，借这一个判别）。
 * @param filter 一枚筛选。
 * @returns 是标签类。
 */
export function isTagFilter(filter: ActiveFilter): filter is TagFilter {
  return "values" in filter;
}

/** 每种筛选的名字与说明（先后 = 「添加筛选」里的先后）。 */
export const filterCatalog: readonly { kind: FilterKind; title: string; help: string }[] = [
  { kind: "tags", title: "标签", help: "标签包含其中任意一个的行（不分大小写）；候选来自留着的这些行，也可以直接敲" },
  { kind: "excludeTags", title: "排除标签", help: "标签包含其中任意一个的行不显示（不分大小写）" },
  { kind: "text", title: "正文包含", help: "只看正文里包含这串字的行（不分大小写）" },
  { kind: "lineRegex", title: "正则", help: "整行匹配：时间、进程号、级别、标签、正文一起；不分大小写" },
];

/**
 * 「添加筛选」里此刻还能加哪几种：每种至多一枚。
 * @param active 已加进来的。
 * @returns 还没加的那几种（catalog 的先后）。
 */
export function addableFilters(active: readonly ActiveFilter[]): { value: FilterKind; title: string }[] {
  return filterCatalog.filter((entry) => !active.some((filter) => filter.kind === entry.kind)).map((entry) => ({ value: entry.kind, title: entry.title }));
}

/**
 * 加一枚：已经有这一种就不动（每种至多一枚），否则接在最后、空着。
 * @param active 已加进来的。
 * @param kind 要加的那种。
 * @returns 新的列表。
 */
export function addFilter(active: readonly ActiveFilter[], kind: FilterKind): ActiveFilter[] {
  if (active.some((filter) => filter.kind === kind)) return [...active];
  const added: ActiveFilter = kind === "tags" || kind === "excludeTags" ? { kind, values: [] } : { kind, text: "" };
  return [...active, added];
}

/**
 * 改一枚的取值；没有这一枚时不动（chip 已经被移除、回调来晚了）。
 * @param active 已加进来的。
 * @param kind 那一种。
 * @param value 标签类是数组、文字类是字符串；类型对不上的不动。
 * @returns 新的列表。
 */
export function updateFilter(active: readonly ActiveFilter[], kind: FilterKind, value: unknown): ActiveFilter[] {
  return active.map((filter) => {
    if (filter.kind !== kind) return filter;
    if (isTagFilter(filter)) {
      return Array.isArray(value) ? { kind: filter.kind, values: value.filter((item): item is string => typeof item === "string" && item !== "") } : filter;
    }
    return typeof value === "string" ? { kind: filter.kind, text: value } : filter;
  });
}

/** 拼给 `logView` 的条件，外加一句页面上要说的话。 */
export interface BuiltFilter {
  filter: LogViewFilter | undefined;
  /** 用不上的地方（标签超过上限）；没有为空数组。 */
  problems: string[];
}

/**
 * 级别 chip、选中的进程、已加的筛选 → `logView.filter`。
 *
 * - 级别：全开不写 `levels`（chip 至少留一档，见 `Session.toggleLevel`）。
 * - 进程：选了进程就是它记住的那些 pid（可能为空：还没跑起来，宿主据此一行都不显示）。
 * - 标签 / 排除标签：去重（不分大小写）后各取前 16 个；正文、正则各取前 200 字。空着的那几枚不限任何东西。
 * - 什么条件都没有时交回 `undefined`（不给 `filter`）。
 * @param levels chip 选着的级别。
 * @param filters 已加的筛选。
 * @param process 选中进程记住的 pid；`null` = 全部进程。
 * @returns 条件与问题。
 */
export function buildFilter(levels: readonly LogLevelLetter[], filters: readonly ActiveFilter[], process: readonly number[] | null): BuiltFilter {
  const problems: string[] = [];
  const filter: LogViewFilter = {};
  const allowed = levelOrder.filter((level) => levels.includes(level));
  if (allowed.length > 0 && allowed.length < levelOrder.length) filter.levels = allowed;
  if (process !== null) filter.pids = [...process];
  for (const active of filters) {
    if (isTagFilter(active)) {
      const tags = dedupe(active.values.map((value) => value.trim()).filter((value) => value !== ""));
      if (tags.length === 0) continue;
      if (tags.length > limits.tags) problems.push(`${active.kind === "tags" ? "标签" : "排除标签"}只取前 ${limits.tags} 个`);
      filter[active.kind] = tags.slice(0, limits.tags);
    } else if (active.text !== "") {
      if (active.text.length > limits.text) problems.push(`${active.kind === "text" ? "正文条件" : "正则"}只取前 ${limits.text} 个字`);
      filter[active.kind] = active.text.slice(0, limits.text);
    }
  }
  return { filter: Object.keys(filter).length > 0 ? filter : undefined, problems };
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

/**
 * 每秒几行的读数：`0`、`86`、`1,240`。
 * @param rate 行/秒。
 * @returns 给人看的字。
 */
export function formatRate(rate: number): string {
  return Math.max(0, Math.round(rate)).toLocaleString("en-US");
}

/** 页头那一行状态的输入。 */
export interface StatusInput {
  deviceName: string | null;
  connected: boolean;
  streaming: boolean;
  ended: boolean;
  process: string | null;
  processRunning: boolean;
  rate: number | null;
}

/**
 * 页头的状态行与那颗点的颜色：`Pixel 8 · com.example.chat · 每秒 120 行`。
 * @param input 此刻的状态。
 * @returns 文字与色；没选设备时文字为 `null`。
 */
export function statusLine(input: StatusInput): { text: string | null; tint: "live" | "alert" | "neutral" } {
  if (input.deviceName === null) return { text: null, tint: "neutral" };
  const parts = [input.deviceName];
  if (input.process !== null) parts.push(input.processRunning ? input.process : `${input.process}（未运行）`);
  if (!input.connected) {
    parts.push("已断开");
    return { text: parts.join(" · "), tint: "alert" };
  }
  if (input.ended) {
    parts.push("日志流断了");
    return { text: parts.join(" · "), tint: "alert" };
  }
  if (!input.streaming) {
    parts.push("正在接上");
    return { text: parts.join(" · "), tint: "neutral" };
  }
  parts.push(`每秒 ${formatRate(input.rate ?? 0)} 行`);
  return { text: parts.join(" · "), tint: "live" };
}

/**
 * 宿主的报错 → 一句可以原样显示的话（`detail` 优先，其次 `message`）。
 * @param error 拒绝的原因。
 * @param fallback 都没有时说什么。
 * @returns 错误码与那句话。
 */
export function describeError(error: unknown, fallback: string): { code: string | undefined; message: string } {
  const shape = (error ?? {}) as { code?: unknown; message?: unknown; detail?: unknown };
  const code = typeof shape.code === "string" ? shape.code : undefined;
  const detail = typeof shape.detail === "string" && shape.detail.trim() !== "" ? shape.detail : undefined;
  const message = typeof shape.message === "string" && shape.message.trim() !== "" ? shape.message : undefined;
  return { code, message: detail ?? message ?? fallback };
}

/**
 * 这句报错是不是「没装 adb」：宿主的原话是「未找到 adb：在 设置 · APK 工具 里配好 platform-tools」。
 * @param message 报错的那句话。
 * @returns 是。
 */
export function isADBMissing(message: string): boolean {
  return message.includes("未找到 adb");
}
