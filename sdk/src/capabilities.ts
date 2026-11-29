/**
 * 宿主能力接口：扩展里那个全局 `jarvis` 对象长什么样。
 *
 * 每个命名空间对应 `docs/06-capabilities.md` 的一节。**需要用户点头的**在 manifest 的
 * `capabilities` 里声明，第一次进入扩展（或第一次在设置里启用它的服务）时由宿主的授权屏一次问完；
 * 没点头就调用，Promise 以 `permission.denied` 拒绝，不会弹窗、不会抛到别处。
 *
 * v2 的目录**只列宿主真的做得到的**：声明得到、调不到的能力会让用户在授权屏上点了头，
 * 扩展却永远走不到那条路，而两边都不会报错。
 */
import type { CapabilityID } from "./manifest.js";
import type { FileHandle } from "./ui.js";
import type {
  BrowserActiveTab,
  BrowserActiveTabPage,
  DaemonEvent,
  DaemonReloadRequest,
  DaemonRequest,
  DaemonResponse,
  DaemonStartRequest,
  DaemonStatus,
  FilesPickRequest,
  FilesPickResult,
  InterceptConfig,
  InterceptLogEvent,
  InterceptStatus,
  AppIcon,
  FrontmostApp,
  HUDOptions,
  InputSource,
  InputSourceSelection,
  InputSourcesEvent,
  LogStreamEvent,
  MenuBarExtra,
  MenuBarExtraCapture,
  MenuBarExtrasChange,
  MenuBarExtrasMoveResult,
  MenuBarExtrasPressResult,
  MenuBarMenuState,
  MenuBarModel,
  MenuBarMoveTarget,
  MenuBarPointerEvent,
  OrbMeterModel,
  ScreenInfo,
  SystemProxyEnableRequest,
  SystemProxyStatus,
  TunnelRequest,
  TunnelStartRequest,
  TunnelStatus,
} from "./bridge.js";

/** 结构化错误码。 */
export type JarvisErrorCode =
  /** 用户没有授予这项能力，或后来在设置里撤销了。 */
  | "permission.denied"
  /** 能力本身依赖的系统权限（屏幕录制 / 辅助功能）没有授予 Jarvis。 */
  | "permission.unavailable"
  /** manifest 没有声明这项能力，或参数超出了声明的对象（没声明的可执行文件、参数组合、路径、脚本）。 */
  | "capability.undeclared"
  | "capability.unknown"
  /** 这一面不存在：后台会话里调了界面类能力（`panel.*`、`ui.*`、`window.open`），或扩展没有入驻那个域。 */
  | "surface.unavailable"
  /** 超过调用频率或体积上限。 */
  | "rate.limited"
  | "invalid.argument"
  /** 宿主侧执行失败（服务没起来、文件不在了、网络不通 …）。`detail` 里是给人读的一句话。 */
  | "host.failure"
  /** 用户在宿主的框选 / 确认里取消了，或宿主取消了这次服务调用。取消不是失败，但调用方仍要收尾。 */
  | "cancelled"
  /**
   * 要动的那个东西此刻动不了（SDK 2.12）：不在屏幕范围里、已经不在了。`detail` 给原因（`offscreen` / `missing`）。
   * 参数是对的、只是时机不对：等一下（比如等图标挪进屏幕）可以再试。
   */
  | "target.unavailable";

/** 一个结构化错误的形状。 */
export interface JarvisErrorShape {
  code: JarvisErrorCode;
  message: string;
  detail?: string | undefined;
}

/** 宿主拒绝时，Promise 以它拒绝。 */
export class JarvisError extends Error implements JarvisErrorShape {
  readonly code: JarvisErrorCode;
  readonly detail: string | undefined;

  constructor(shape: JarvisErrorShape) {
    super(shape.message);
    this.name = "JarvisError";
    this.code = shape.code;
    this.detail = shape.detail;
  }
}

/** 取消订阅。 */
export type Unsubscribe = () => void;

// ---------------------------------------------------------------------------
// 隐式能力（不需要点头）
// ---------------------------------------------------------------------------

/** 宿主版本。 */
export interface HostInfo {
  /** `CFBundleShortVersionString`。 */
  version: string;
  channel: "release" | "development";
}

/** 辅助功能与区域。 */
export interface EnvironmentInfo {
  reduceMotion: boolean;
  reduceTransparency: boolean;
  increaseContrast: boolean;
  /** 形如 `zh-Hans-CN`。 */
  locale: string;
}

/** `panel.hold` 的句柄。 */
export interface HoldHandle {
  release(): void;
}

/** 面板（工具箱域）。后台会话里一律 `surface.unavailable`。 */
export interface PanelAPI {
  /**
   * 告诉容器「此刻别自动收回」。文件正在读、传输正在跑、用户正在输入框里打字——这些事跨越
   * 指针离开，15 秒倒计时到点会把这块内容连同工作一起收走。事情做完必须 `release()`；
   * 离开扩展时宿主兜底释放。原地弹窗同样尊重它。
   */
  hold(reason: string): HoldHandle;
  /** 把面板收成那颗球。只允许在用户动作的回调里调用（1 秒内），否则拒绝。 */
  collapse(): Promise<void>;
  /** 把面板展开到**这个扩展的页面**。只在用户动作（含快捷键与 `/` 指令）之后 1 秒内放行。 */
  present(): Promise<void>;
}

/** 窗口域。后台会话里、或没有入驻窗口域时一律 `surface.unavailable`。 */
export interface WindowAPI {
  /** 在 Jarvis 工作区窗口里打开这个扩展的标签（已经开着就切过去）。前台会话随之 activate 在窗口那一面。 */
  open(): Promise<void>;
}

/** 命令。 */
export interface CommandsAPI {
  /**
   * 运行 manifest 里声明的一条命令，与快捷键触发同一条路（`trigger = "page"`）。
   *
   * 第二个参数可以是原来的字符串（`/` 指令后面那段字），也可以是 `{ argument?, anchor? }`（SDK 2.12）：
   * `anchor.statusItem` 让 `popover` 命令的弹窗挂在你自己的那一枚状态项正下方（manifest `contributes.menuBar.items` 里的 id）；
   * 那一枚此刻没画出来时退回指针旁边。再点那一枚状态项 = 关掉弹窗，这一下不再发 `press`。
   */
  run(id: string, argument?: string | CommandRunOptions): Promise<void>;
}

/** `jarvis.commands.run` 的选项（SDK 2.12）。 */
export interface CommandRunOptions {
  argument?: string;
  anchor?: { statusItem: string };
}

/** 扩展自己的键值存储（与偏好分开存）。 */
export interface StorageAPI {
  get<T = unknown>(key: string): Promise<T | undefined>;
  /** 值必须可 JSON 序列化，单条 ≤ 64 KB。 */
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

/** 偏好（设置域与服务的设置）。 */
export interface PreferencesAPI {
  /** 读 manifest 里声明的偏好（含服务的 `preferences`）。`secret` 也从这里读。 */
  get<T = unknown>(key: string): Promise<T>;
  /** 全部偏好；`secret` 类型**不在**里面，只能按 key 单独取。 */
  all(): Promise<Record<string, unknown>>;
  /**
   * 改自己声明过的一项偏好（SDK 2.10，jarvis-mac `specs/20261028-130540-proxy-walkthrough-fixes` W-6）：菜单、页面里的开关与设置页同一份真源。
   * 只认 `toggle`（布尔）、`select`（选项里的值）、`number`（在 minimum…maximum 且合 step）；`text` / `secret` / `urlList` / `directory` / `multiselect`
   * 永远只能用户在设置页写——宿主拒绝（`invalid.argument`）。写完与设置页编辑同一条通知：每个活着的会话（包括调用者自己）收到一次 `onChange`。
   * 每个会话每分钟至多 60 次。
   */
  set(key: string, value: boolean | string | number): Promise<void>;
  onChange(listener: (changes: Record<string, unknown>) => void): Unsubscribe;
}

/** 借来的系统权限。 */
export type SystemPermissionKind = "screenRecording" | "accessibility";

/** `permissions.request` 的结果。 */
export interface GrantResult {
  granted: CapabilityID[];
  denied: CapabilityID[];
}

/** 授权。 */
export interface PermissionsAPI {
  granted(): Promise<CapabilityID[]>;
  /**
   * 授权变了（用户在授权屏或设置里点了头 / 收回）时回调，带此刻的授权（SDK 2.13）。只在本地监听宿主已有的事件，线缆不变。
   * 后台会话靠它在用户点了「允许」之后补上订阅——那里没有 `activate`。
   */
  onChange(listener: (granted: CapabilityID[]) => void): Unsubscribe;
  /**
   * 再问一次。只允许在用户动作的回调里调用（1 秒内），且只能问 manifest 里声明过的能力；
   * 后台会话里没有授权屏，返回此刻的授权、不弹窗。
   */
  request(ids: CapabilityID[]): Promise<GrantResult>;
  /** 打开系统设置的对应隐私面板并上「把 Jarvis 拖进列表」那扇浮窗。 */
  openSystemSettings(kind: SystemPermissionKind): Promise<void>;
}

/**
 * 菜单栏域（SDK 2.9）。隐式能力——不要点头：它只改这个扩展自己那枚图标；但只对入驻了菜单栏域（manifest `contributes.menuBar`）的扩展放行，
 * 别的一律 `surface.unavailable`。
 */
export interface MenuBarAPI {
  /**
   * 推一份菜单栏模型（`menuBar.update`）。宿主缓存最后一份、按 250 ms 合并只画最后一份；后台会话被收掉之后图标与菜单照旧在。
   *
   * @param model 图标、短字（2.10 起可以两行）、悬停提示与菜单项（2.10 起有流量曲线 `chart`）。超出上限（≤ 300 项、子菜单至多三层）的部分宿主丢掉并记警告，不整份拒绝。
   * @returns 宿主收下即兑现（不等画完）。
   */
  update(model: MenuBarModel): Promise<void>;
  /**
   * 订阅菜单栏上的指针（SDK 2.11，能力 `menuBar.pointer`）：指针进出菜单栏那一条、在那里点击与滚动。
   *
   * **只订要的那几种**：宿主只装这几种监听。`enter` / `exit` 要一个随鼠标移动触发的全局监听（每秒上百次唤醒），
   * 用不着就别订——点击与滚动的监听只在用户点、滚的时候醒。订阅跟着这个会话走。
   *
   * @param types 要哪几种（1–4 种）。
   * @param listener 每来一条调一次。
   * @returns 退订。
   */
  observePointer(types: MenuBarPointerEvent["type"][], listener: (event: MenuBarPointerEvent) => void): Unsubscribe;
}

/**
 * 读菜单栏上的项（SDK 2.11，能力 `menuBarExtras.read`，借 Jarvis 的辅助功能权限；没有时报 `permission.unavailable`）。
 *
 * 宿主只在菜单栏变了时才问 AX：稳态一次 `list()` 只按已知窗口号读位置（约 0.2 ms），所以要位置时直接调，不必自己缓存。
 */
export interface MenuBarExtrasAPI {
  /** 此刻菜单栏上的全部图标，从左到右。 */
  list(): Promise<MenuBarExtra[]>;
  /**
   * 订阅「有哪些项」的变化（250 ms 合并）。只报来了、走了；位置随时在变（别人的读数一变宽，左边的都挪），要位置就 `list()`。
   * 有订阅者时宿主每 10 s 兜底看一眼屏幕上的窗口（约 0.6 ms）——用完就退订。
   */
  observe(listener: (change: MenuBarExtrasChange) => void): Unsubscribe;
  /**
   * 截这几颗的样子（SDK 2.12，能力 `menuBarExtras.capture`，借屏幕录制；没有时报 `permission.unavailable`）。
   * `ids` 是 `list()` 给的，1–40 个。此刻在屏幕上的当场截；藏着的交回最近一次露着时截到的（`live: false`）——
   * 所以要藏着时也有图，就在它露着的时候截一次。宿主自己从不截，也不为了截去动菜单栏。
   */
  capture(ids: string[]): Promise<MenuBarExtraCapture[]>;
  /**
   * 点开一颗（SDK 2.12，能力 `menuBarExtras.control`，借辅助功能）。先 AXPress，那个应用不接时在它中点合成一次点击、再把指针放回原处。
   * 它被挤出屏幕时报 `target.unavailable`（`detail: "offscreen"`）——宿主不替你把它挪出来，先露出来、等它进屏幕再点；刘海下面的可以点。
   * `onMenu`：这一次点开之后那个应用的菜单开了、关了，或者根本没开菜单（`none`）；`closed` / `none` 之后不再推。
   */
  press(id: string, options?: { button?: "left" | "right"; onMenu?: (state: MenuBarMenuState) => void }): Promise<MenuBarExtrasPressResult>;
  /**
   * 把一颗挪到另一颗的左边（`{ before }`）或右边（`{ after }`）（SDK 2.16，能力 `menuBarExtras.control`，借辅助功能；宿主 ≥ 3.3.7）。
   * 宿主合成一次 ⌘ 拖动、做完把指针放回原处，再读回一次位置核对。
   *
   * 护栏写死在宿主、对谁都一样：一次只挪一个（正在挪报 `rate.limited`，`detail: "busy"`）、每分钟 ≤ 30 次；钉死的系统项不挪（`invalid.argument`）；
   * 要挪的与锚点都得**此刻看得见**——在屏幕外、刘海下的报 `target.unavailable`（`detail`：`missing` / `offscreen` / `notch`），宿主不替你露出来；
   * 用户中途动了鼠标或按了键就中止、放回原位，报 `cancelled`（`detail: "userInput"`）。**不自动重试**：`moved: false` 时看 `frame` 自己决定。
   */
  move(id: string, target: MenuBarMoveTarget): Promise<MenuBarExtrasMoveResult>;
}

/**
 * 键盘输入源（SDK 2.13）。读与订阅要 `inputSources.read`，切要 `inputSources.select`；都不借系统权限。
 *
 * 系统只在真的切换时通知，宿主有订阅者才注册那两条通知：订阅着不花任何东西，直到用户或谁切了一次。
 */
export interface InputSourcesAPI {
  /** 此刻启用、可选的输入源，顺序同系统输入法菜单。 */
  list(): Promise<InputSource[]>;
  /** 此刻的输入源。 */
  current(): Promise<{ id: string }>;
  /**
   * 切到一个启用着的输入源（`inputSources.select`）。不在 `list()` 里的以 `target.unavailable` 拒绝。每分钟 ≤ 120 次。
   * 切完宿主读回一次：`effective` 为假说明系统没接（极少见，记一条日志就好，别重试打架）。
   */
  select(id: string): Promise<InputSourceSelection>;
  /** 订阅变化。订阅跟着这个会话走；后台会话持有它就常驻（不参与 60 秒空闲回收）。 */
  observe(listener: (event: InputSourcesEvent) => void): Unsubscribe;
}

/**
 * 前台应用（SDK 2.13，能力 `system.activity`，不借系统权限）。不抢前台的浮层（Spotlight、Alfred、Jarvis 的全局搜索）不算换了前台。
 */
export interface FrontmostAppAPI {
  /** 此刻在前台的应用；没有带 bundle id 的前台进程时为 `null`。每分钟 ≤ 60 次。 */
  current(): Promise<FrontmostApp | null>;
  /**
   * 订阅前台的变化：**订阅时先补发一条此刻的**，之后每换一次推一条。Jarvis 自己成为前台也照报。
   * 订阅跟着这个会话走；后台会话持有它就常驻。
   */
  observe(listener: (app: FrontmostApp) => void): Unsubscribe;
}

/** 一闪而过的提示（SDK 2.13，能力 `hud.show`，低档）。 */
export interface HUDAPI {
  /**
   * 弹一枚小牌子：宿主画、不抢焦点、鼠标穿透，`duration` 之后自己消失。同一扩展同一时刻只有一枚，新的顶掉旧的。
   * 后台会话可以调——静默命令的执行反馈就该用它，而不是系统横幅。每分钟 ≤ 60 次。
   */
  show(options: HUDOptions): Promise<void>;
}

/** 屏幕几何（SDK 2.11，隐式）：每块屏的位置、菜单栏高度、刘海两侧。 */
export interface ScreensAPI {
  /** 此刻每块屏，主屏在前。 */
  list(): Promise<ScreenInfo[]>;
  /** 屏幕配置变了（接上 / 拔掉显示器、改分辨率）：每次推完整的新列表。 */
  observe(listener: (screens: ScreenInfo[]) => void): Unsubscribe;
}

/** 日志级别。 */
export type LogLevel = "debug" | "info" | "warn" | "error";

/** 日志。设置页那块扩展面板与开发者能看到。 */
export interface LogAPI {
  debug(message: string, data?: unknown): void;
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, data?: unknown): void;
}

// 纯函数工具：把工具箱里那几块面板背后的领域函数原样露出来。不需要点头，同步返回。

/** Base64。 */
export interface Base64API {
  encode(text: string, options?: { urlSafe?: boolean; omitPadding?: boolean; wrapAt76?: boolean }): string;
  /** 宽进严出：省略的 `=` 补齐、URL-safe 自动兼容、非法字符报错并给出 1 基位置。 */
  decode(text: string, options?: { ignoreWhitespace?: boolean }): { text: string } | { error: string; position?: number };
}

/** 摘要算法。 */
export type HashAlgorithm = "md5" | "sha1" | "sha256" | "sha512";

/** 哈希。 */
export interface HashAPI {
  digest(algorithm: HashAlgorithm, text: string, options?: { uppercase?: boolean }): string;
}

/** 语言检测结果。 */
export interface LanguageDetection {
  /** BCP-47，如 `zh-Hans`、`en`、`ja`；判不出为 `null`。 */
  code: string | null;
  /** 0…1。 */
  confidence: number;
  candidates: { code: string; confidence: number }[];
}

/** 语言检测与本地化语言名，走系统 `NaturalLanguage` 与 `Locale`。 */
export interface LanguageAPI {
  detect(text: string, options?: { hints?: string[] }): LanguageDetection;
  /** 按当前区域给出语言名，如 `zh-Hans` → 「简体中文」；认不出时原样返回 code。 */
  displayName(code: string): string;
}

/**
 * 文本工具：同步纯函数，与工具箱里那几块面板背后的同一份领域函数。
 *
 * **只列宿主真的答得上的**：Base64、摘要与语言检测。JSON / URL / 正则 / 时间 / 颜色那几样曾经写在 SDK 1 的类型里，
 * 宿主从没接上——调用只会拿到 `capability.unknown`。v2 把它们拿掉，等宿主真的接上再加回来。
 */
export interface TextToolsAPI {
  base64: Base64API;
  hash: HashAPI;
  language: LanguageAPI;
}

// ---------------------------------------------------------------------------
// 需要点头的能力
// ---------------------------------------------------------------------------

/** 剪贴板。 */
export interface ClipboardAPI {
  /** `clipboard.read`。密码管理器标记为机密的内容读回 `null`，宿主不放行。 */
  read(): Promise<string | null>;
  /** `clipboard.read`。剪贴板里是一张图时给出它的句柄（宿主落临时文件）；不是图为 `null`。 */
  readImage(): Promise<FileHandle | null>;
  /** `clipboard.write`。 */
  write(text: string): Promise<void>;
}

/** 一台连着快传的设备。 */
export interface QuickTransferPeer {
  label: string;
  address: string;
  paired: boolean;
}

/** 快传此刻的状态。 */
export interface QuickTransferStatus {
  state: "stopped" | "starting" | "running" | "failed";
  /** 运行中才有。 */
  url?: string;
  peers: QuickTransferPeer[];
  activeTransfers: number;
  failureReason?: string;
}

/** 快传。 */
export interface QuickTransferAPI {
  /** `quickTransfer.status`。 */
  status(): Promise<QuickTransferStatus>;
  /** `quickTransfer.status`。状态变化时回调。 */
  observe(listener: (status: QuickTransferStatus) => void): Unsubscribe;
  /** `quickTransfer.control`。开一个对局域网敞开的端口——这是全部能力里最重的一项。 */
  start(): Promise<QuickTransferStatus>;
  /** `quickTransfer.control`。 */
  stop(): Promise<void>;
  /** `quickTransfer.send`。服务没开着时以 `host.failure` 拒绝，不会替用户把服务打开。 */
  sendText(text: string): Promise<void>;
}

/** OCR 认出的一行。 */
export interface OCRLine {
  text: string;
  /** 行墨迹盒，**相对整张图归一化到 0…1**，原点左上。 */
  box: { x: number; y: number; width: number; height: number };
  /** Vision 给的置信度 0…1。宿主不拿它做门（实测 0.5 的行全对），扩展也不该。 */
  confidence: number;
}

/** OCR 结果。 */
export interface OCRResult {
  /** 按行拼好的纯文本（行之间 `\n`，同一行的碎片按空格连），**不合并段落**。要段落用 `ocr.mergeLines`。 */
  text: string;
  lines: OCRLine[];
}

/** OCR 选项。 */
export interface OCROptions {
  /** Vision 的识别语言，如 `["zh-Hans", "en-US"]`；省略用宿主默认的中英。 */
  languages?: string[];
  level?: "accurate" | "fast";
}

/** 截图选项。 */
export interface ScreenshotCaptureOptions {
  mode?: "region" | "longshot";
  /** 只框选、松手即完成，不进标注工具条。截屏翻译 / 识字这类"框一块就走"的场景用它。 */
  selectionOnly?: boolean;
  /** 顺手把 OCR 也做了，结果放在 `ocr` 字段；省略则不识别。 */
  recognizeText?: boolean;
  /** `recognizeText` 时的 OCR 选项。 */
  ocr?: OCROptions;
  /** 框选期间画在选框下方那句提示（≤ 16 字），如「松手即翻译」。只对 `selectionOnly` 有意义。 */
  hint?: string;
  /** 这一次框选长什么样。只对 `selectionOnly` 有意义；省略时与宿主自己的截图一模一样。 */
  appearance?: ScreenshotCaptureAppearance;
}

/** 只框选那次会话的外观。 */
export interface ScreenshotCaptureAppearance {
  /** 背景压暗。默认 `true`。 */
  dim?: boolean;
  /** 整屏网格、十字参照线与放大镜——给构图用的。默认 `true`。`false` 时指针换成短准星。 */
  guides?: boolean;
  /** 跟在光标尾巴上那枚 SF Symbol（仅在 `guides: false` 时生效）。 */
  cursorSymbol?: string;
}

/** 截图结果。 */
export interface ScreenshotResult {
  /** PNG 文件，落在宿主的临时目录，会话结束即清理。 */
  file: FileHandle;
  width: number;
  height: number;
  ocr?: OCRResult;
}

/** 截图。 */
export interface ScreenshotAPI {
  /**
   * `screenshot.capture`。宿主收起面板、盖遮罩、由用户框选；用户按 Esc 时以 `cancelled` 拒绝。
   * 依赖 Jarvis 自己的屏幕录制权限：没有时以 `permission.unavailable` 拒绝。
   */
  capture(options?: ScreenshotCaptureOptions): Promise<ScreenshotResult>;
}

/** 识字。 */
export interface OCRAPI {
  /** `ocr.recognize`。对一个句柄（截图、剪贴板里的图）跑 Vision。图 ≤ 20 MB。 */
  recognize(file: FileHandle, options?: OCROptions): Promise<OCRResult>;
}

/** 朗读。 */
export interface SpeechAPI {
  /** `speech.speak`。系统语音朗读；再次调用打断上一次。`language` 为 BCP-47。 */
  speak(text: string, options?: { language?: string; rate?: number }): Promise<void>;
  stop(): Promise<void>;
}

/** 系统横幅。 */
export interface NotificationsAPI {
  /** `notifications.post`。走通知中心；副标题恒为扩展名。声音由宿主的提示音设置决定。 */
  post(content: { title: string; body: string }): Promise<void>;
}

/** 一条 Inbox 消息。 */
export interface InboxMessage {
  /** ≤ 60 字。 */
  title: string;
  /** ≤ 400 字。 */
  body: string;
  /** 默认 `info`。 */
  level?: "info" | "success" | "warning" | "error";
}

/** Inbox。 */
export interface InboxAPI {
  /** `inbox.post`。投一条消息（与 WebSocket 进来的消息同一张卡，标题前缀扩展名）；10 秒内最多投一次。 */
  post(message: InboxMessage): Promise<void>;
}

/** SDK 2.15：带了 `saveTo` 且响应是 2xx 时，响应体已经写进的那个产物。 */
export interface NetSavedOutput {
  /** 暂存目录里的产物名（就是 `saveTo.output`）：把它放进 `files.actions · run` 交回的 `outputs`。 */
  output: string;
  /** 写下的字节数（≤ 256 MiB）。 */
  byteCount: number;
}

/** 一个 HTTPS 响应。 */
export interface NetResponse {
  status: number;
  /** 响应头。名字的大小写照服务器给的原样，读的时候按不分大小写比。 */
  headers: Record<string, string>;
  /** UTF-8 文本；响应 ≤ 5 MB；非 UTF-8 的为空串。响应体存成了产物（`saved`）时为空串。 */
  text: string;
  /** SDK 2.15：只在带了 `saveTo` 且响应是 2xx 时有。非 2xx 不存，照旧以 `text` 返回，读得到服务的错误说明。 */
  saved?: NetSavedOutput;
}

/**
 * SDK 2.15：把响应存成 `files.actions · run` 暂存目录里的一个产物（形状真源是 jarvis-mac bridge schema 的 `$defs.netFetchRequest.saveTo`）。
 */
export interface NetSaveTarget {
  /**
   * 暂存目录的句柄（`dir-` + 32 位十六进制）：**只认这一次 `files.actions · run` 颁的 `request.directory`**。
   * `code.format` 的工作目录句柄不行——那是用户自己的文件夹；别的一律 `capability.undeclared`。
   */
  directory: string;
  /**
   * 产物名：1–255 个 UTF-8 字节、不以 `.` 开头、不带 `/` `:` 与控制字符（与 `process.run` 的 `{ output }` 同一条规矩，不合规 `invalid.argument`）。
   * 暂存目录里已经有这个名字时 `invalid.argument`——同一次 `run` 里两个产物要起不同的名字。
   */
  output: string;
}

/** `net.fetch` 的方法、请求头与 SDK 2.15 的 `saveTo`。 */
interface NetFetchInitBase {
  /** 省略为 `GET`。 */
  method?: "GET" | "POST" | "PUT" | "DELETE";
  /** 由扩展决定（含 `Content-Type`、`Authorization`）；宿主只追加 `X-Jarvis-Extension`。 */
  headers?: Record<string, string>;
  /**
   * SDK 2.15：2xx 的响应体不进 `text`，而是从网络直接写进暂存目录里的一个产物（≤ 256 MiB；超限或写到一半失败，宿主删掉半截、以 `host.failure` 拒绝），
   * 结果里 `text` 为空串、多一个 `saved`。非 2xx 照旧以文本返回（≤ 5 MB），扩展读得到服务的错误说明。
   */
  saveTo?: NetSaveTarget;
}

/**
 * `net.fetch` 的 `init`（形状真源是 jarvis-mac bridge schema 的 `$defs.netFetchRequest`）。`body` 与 `bodyFile`（SDK 2.15）**二选一**：
 *
 * - `body`：请求体文本（UTF-8）。
 * - `bodyFile`：一个文件句柄（`file-` + 32 位十六进制）——**只认这一次服务调用颁的**（`files.actions · run` / `files.details · inspect`
 *   入参 `request.files[].file`），别的一律 `capability.undeclared`。请求体就是那个文件的字节，宿主从磁盘流式上传；不能是文件夹（`invalid.argument`），
 *   ≤ 256 MiB（`host.failure`）。宿主**不猜** `Content-Type`，扩展自己在 `headers` 里写。
 */
export type NetFetchInit = NetFetchInitBase & ({ body?: string; bodyFile?: never } | { bodyFile: string; body?: never });

/** 网络。 */
export interface NetAPI {
  /**
   * `network.https`。只放行 manifest `network.hosts` 里的主机（完全相等，请求发出之前就拦）、只走 HTTPS、30 秒无响应超时；
   * 没有 cookie、没有重定向到白名单之外的主机。宿主追加一个 `X-Jarvis-Extension: <id>/<version>`。
   * SDK 2.9 起还放行 `network.preferenceHosts` 点名的 `urlList` 偏好里、用户此刻填着的地址的主机（请求那一刻现读）。
   *
   * SDK 2.15（jarvis-mac `specs/20261102-153251-files-image-resize-tinypng` H-1 / H-2）：文件动作里可以**把选中的文件当请求体**（`bodyFile`）、
   * **把响应存成产物**（`saveTo`）——「传上去、取回来」由扩展自己拼（传几次、先传后取、怎么认证），句柄只在这一次调用里有效，写只写进暂存目录，
   * 产物照旧由 Jarvis 放进当前文件夹（可撤销）。
   *
   * @param url `https://` 地址（≤ 8192 字）。
   * @param init 方法、请求头、请求体（`body` 或 `bodyFile`）与 `saveTo`；省略为一次不带请求体的 GET。
   * @returns 响应；存成了产物时 `text` 为空串、带 `saved`。被拦下以 `permission.denied` / `capability.undeclared` / `invalid.argument` 拒绝，
   *   网络不通、超时、超限以 `host.failure` 拒绝。
   */
  fetch(url: string, init?: NetFetchInit): Promise<NetResponse>;
}

/** 一次 `process.run` 的结果。 */
export interface ProcessResult {
  /** 退出码；被信号终止时为负的信号值。 */
  exitCode: number;
  /** stderr 的最后 4 KB。 */
  stderr: string;
  /** SDK 2.7：`output: "text"` 时的整份标准输出（按 UTF-8 解码，≤ 4 MiB）；逐行推送时没有。 */
  stdout?: string;
}

/**
 * `process.run` 的一个参数（SDK 2.13）：字符串逐字比对 manifest 声明的参数组；manifest 里写 `"{file}"` 的那一位传 `{ file: 句柄 }`
 * （`files.actions · run` 或 `files.details · inspect` 入参里的文件句柄），写 `"{output}"` 的那一位传 `{ output: 产物名 }`（同时要带 `directory`，Jarvis 换成「那个目录 / 名字」）。
 * `{file}` 只给声明了 `files.actions` 或 `files.details` 服务的扩展写，`{output}` 只给声明了 `files.actions` 的——详情不产出文件，没有暂存目录可写。
 */
export type ProcessArgument = string | { file: string } | { output: string };

/** `process.run` 的选项。 */
export interface ProcessRunOptions {
  executable: string;
  arguments: ProcessArgument[];
  /** 逐行推送的标准输出（不收整份时）。 */
  onLine?: (line: string) => void;
  /**
   * SDK 2.7：写进标准输入的文字（≤ 1 MiB）。只对 manifest 里声明了 `stdin: true` 的可执行文件放行，
   * 否则以 `capability.undeclared` 拒绝。省略时 stdin 接空设备（原来的样子）。
   */
  stdin?: string;
  /**
   * SDK 2.7：工作目录的句柄——只认宿主在这一次服务调用里给的那一个（`code.format · format`、`files.actions · run` 的 `request.directory`），
   * 别的一律 `capability.undeclared`。格式化工具据此按文件所在目录找 `.clang-format` / `.editorconfig` / `pyproject.toml`。
   * 省略时工作目录是主目录。
   */
  directory?: string;
  /**
   * SDK 2.7：`"text"` = 不逐行推，进程结束后在结果的 `stdout` 里交回整份输出（逐行推会吞掉空行，交回一份源码必须是整份）。
   */
  output?: "text";
}

/** 一次 `process.run` 的句柄。 */
export interface ProcessHandle {
  /** 进程结束时兑现；取消后以 `cancelled` 拒绝。 */
  readonly result: Promise<ProcessResult>;
  /** 中断进程（SIGINT）。已经结束时是空操作。 */
  cancel(): void;
}

/**
 * `process.locate` 的结论。找不到不是错误，是「还没装」或「填错了」——各自给用户的出路不一样：
 * 前者装一个，后者去设置里改。
 */
export type ExecutableLocation =
  | { path: string; source: "custom" | "discovered" }
  | {
      path: null;
      /** `notFound` = 按名字在固定位置里没找到；`missing` = 填的路径不存在；`notExecutable` = 填的路径不是可执行文件。 */
      problem: "notFound" | "missing" | "notExecutable";
    };

/** 受限执行（指令域）。 */
export interface ProcessAPI {
  /**
   * `process.run`。按名字（manifest `process.executables[].name`）在 Homebrew、`~/.local/bin`、`~/bin` 与 Nix 的固定位置里找，最后是系统自带的 `/usr/bin`、`/bin`（Jarvis 3.3.2 起：`sips`、`textutil` 这类只在那里）；
   * 带 `/` 或 `~` 的当作用户填的路径——**坏了就报坏，不悄悄回落到自动探测**。路径的文件名必须等于声明的名字，
   * 否则以 `capability.undeclared` 拒绝。
   */
  locate(executable: string): Promise<ExecutableLocation>;
  /**
   * `process.run`。跑一个声明过的可执行文件，参数必须与声明的某一组逐项相等。
   * 不经 shell；stdin 接空设备（非交互，SDK 2.7 起声明了 `stdin` 的可以写入一段文字）；工作目录是主目录（或宿主给的目录句柄）；
   * PATH 补上 Homebrew 与常见工具链目录；`NO_COLOR=1`。
   * 标准输出逐行交给 `onLine`（宿主按 100ms 合批推过来），或 `output: "text"` 时整份放在结果里。**进程继承 Jarvis 的全部系统权限**（含完全磁盘访问）。
   */
  run(options: ProcessRunOptions): ProcessHandle;
}

/** `files.stat` 的结果。 */
export interface FileStat {
  size: number;
  /** inode；换了 inode = 文件被换掉了（例如日志轮转）。 */
  inode: number;
}

/** `files.tail` 的结果。 */
export interface FileTail {
  /** 从 `offset` 起读到的**完整**行（不含换行）。最后一个换行之后的半行不读，留到下一次。 */
  lines: string[];
  /** 下一次从这里读。 */
  offset: number;
  size: number;
  inode: number;
}

/** 读声明过的文件。 */
export interface FilesAPI {
  /** `files.read`。文件不在时为 `null`。 */
  stat(path: string): Promise<FileStat | null>;
  /** `files.read`。从字节偏移 `offset` 起读完整的行，一次 ≤ 1 MB。文件不在时为 `null`。 */
  tail(path: string, offset: number): Promise<FileTail | null>;
  /**
   * `files.pick`（SDK 2.10）。宿主画打开面板让用户挑一个文件，交回文件名与 UTF-8 正文（≤ 4 MiB）——**拿不到路径**。
   * 只在前台会话（要用户在场）；后台会话里 `surface.unavailable`。每分钟 ≤ 10 次。用户取消为 `null`。
   *
   * @param request 面板提示、起点目录（可以用 `~`）、可挑的扩展名（不带点）。
   * @returns 文件名与正文；取消为 `null`。
   */
  pick(request?: FilesPickRequest): Promise<FilesPickResult>;
}

/** 终端。 */
export interface TerminalAPI {
  /** `terminal.run`。打开一个终端，逐字执行 manifest `process.terminal` 里那段 id 的脚本。打开即返回，不等它跑完。 */
  run(scriptId: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// 常驻进程与系统代理（SDK 2.9，jarvis-mac `specs/20261028-091917-proxy-extension-menubar-daemon` P-3 / P-4 / P-6）
// ---------------------------------------------------------------------------

/**
 * 常驻进程（`process.daemon`）。跑的是 manifest `process.daemons` 里逐字声明的那条命令：扩展能决定的只有配置文件的内容与何时起停。
 *
 * 与 `process.run` 不同，**生死归宿主**：后台会话闲下来被收、页面关掉，进程照样跑；停止只在扩展自己 `stop`、扩展停用 / 卸载 / 更新、
 * Jarvis 退出时（退出时同步收：全部 SIGTERM，合计至多等 2 秒，剩下的 SIGKILL）。Jarvis 崩溃留下的那一个，下次启动时宿主按参数认出来收掉。
 * 有在跑的常驻进程时，这个扩展的后台会话不因空闲被收——退出事件与菜单栏点选要有人接。
 *
 * 以用户身份运行（不提权）、不经 shell、stdin 接空设备、补 PATH、`NO_COLOR=1`，工作目录是它自己的 `{workdir}`。
 * **进程继承 Jarvis 的全部系统权限**（含完全磁盘访问），与 `process.run` 一样高风险。测试进程里一律拒绝。
 */
export interface DaemonAPI {
  /**
   * 起一个常驻进程。宿主等 1 秒：这期间退出算启动失败，以 `host.failure` 拒绝，`detail` 里带它输出的最后 20 行；
   * 已经在跑时同样拒绝（先 `stop`）；声明了 `config` 却没带配置正文 → `invalid.argument`；没声明的 id → `capability.undeclared`。
   *
   * @param request id、配置正文、用户填的路径（可省）、控制口（可省）。
   * @returns `running` 的状态。
   */
  start(request: DaemonStartRequest): Promise<DaemonStatus>;
  /**
   * 停掉它：SIGTERM，3 秒不退 SIGKILL。没在跑时照样兑现（幂等）。订阅者收到一条 `expected: true` 的 `exit`。
   *
   * @param id manifest `process.daemons[].id`。
   * @returns 停下之后的状态。
   */
  stop(id: string): Promise<DaemonStatus>;
  /**
   * 此刻的状态。`executable` 是此刻定位到的路径（运行中 = 正在跑的那一份），找不到为空串——据此画「没装」那一屏。
   *
   * @param id manifest `process.daemons[].id`。
   * @param executable 用户在偏好里填的路径；省略 = 宿主自动定位。给了就按它答，坏了就报空，不悄悄回落到自动探测。
   * @returns 状态。
   */
  status(id: string, executable?: string): Promise<DaemonStatus>;
  /**
   * 最近 500 行输出（stdout 与 stderr 合流，每行 ≤ 2 KB，旧的在前）。窗口里的「日志」先读它补齐，再 `observe` 接着往下记。
   *
   * @param id manifest `process.daemons[].id`。
   * @returns 输出行。
   */
  logs(id: string): Promise<string[]>;
  /**
   * 经本机控制口与它说话（P-4）：发往 `http://127.0.0.1:<start 时报的 controlPort><path>`，只在它 `running` 时放行，**不经任何代理**。
   * 没报控制口、没在跑 → `host.failure`；路径 / 方法 / 请求头不合规矩 → `invalid.argument`。不做流式：要速率就每秒读一次快照算差值。
   *
   * @param request 方法、路径、三个可用的请求头、请求体、超时。
   * @returns 与 `net.fetch` 同一形状的响应。
   */
  request(request: DaemonRequest): Promise<DaemonResponse>;
  /**
   * 换配置不断进程（SDK 2.10）：宿主重写同一个配置文件，再发 manifest `process.daemons[].reload` 声明的信号（本期只有 SIGHUP）。
   * 没声明 `reload` → `capability.undeclared`；没在跑 → `host.failure`；声明了 `config` 却没带 → `invalid.argument`。
   * 状态保持 `running`——系统代理不会被当成「内核没了」还原。工具自己读新配置失败时（sing-box 会留着旧的那份接着跑），错误在它的输出里。
   *
   * @param request id 与新的配置正文。
   * @returns 此刻的状态。
   */
  reload(request: DaemonReloadRequest): Promise<DaemonStatus>;
  /**
   * 订阅它的输出与退出（`daemon.observe` / `daemon.unsubscribe`，token 由 SDK 生成）。输出 100 ms 合批推一次；退出推一条 `exit`。
   * 订阅跟着**这个会话**走：前台页面与后台会话各订各的，会话没了订阅也就没了。宿主拒绝订阅（没授权、没声明）时不抛，记一条 warn。
   *
   * @param id manifest `process.daemons[].id`。
   * @param listener 每来一条调一次。
   * @returns 取消订阅。
   */
  observe(id: string, listener: (event: DaemonEvent) => void): Unsubscribe;
}

/**
 * TUN 增强模式（`network.tunnel`，SDK 2.10，jarvis-mac `specs/20261028-111714-proxy-tun-orb-traffic-page-rules` T-2…T-4）。
 *
 * 以管理员身份运行 sing-box 接管整机网络：命令行工具、不认系统代理的 App 也走它。跑的不是用户目录里那一份，而是**安装那一刻**拷进
 * root 目录、校验过哈希的副本，由宿主的网络助手（root LaunchDaemon）起停。**第一次打开时**（以及助手版本不对、`brew upgrade` 之后副本不对时）
 * 宿主当场弹管理员密码框装上 / 换掉它；用户取消 → `permission.denied`。
 *
 * 扩展能决定的：配置正文（过守卫）、何时起停、不进 TUN 的路由。宿主硬拦的：TUN 段宿主填、配置里不许有任何文件路径与非回环监听、
 * 发 `start` 的那条连接是租约——Jarvis 退出、崩溃、被杀，内核立刻停，TUN 不会在 Jarvis 不在的时候接着接管网络。卸载助手只在宿主的设置里，扩展做不了。
 *
 * 同一时刻只有一个扩展的内核在跑。与系统代理可以共存：`systemProxy.enable` 认「在跑的常驻进程**或** TUN 内核」。
 */
export interface TunnelAPI {
  /**
   * 此刻的状态：内核、网络助手、用户那份 sing-box 与副本是不是同一版、有没有别的 VPN 占着主网卡。
   *
   * @param executable 用户在偏好里填的 sing-box 路径；省略 = 宿主自动定位。
   * @returns 状态。
   */
  status(executable?: string): Promise<TunnelStatus>;
  /**
   * 起 TUN 内核。网络助手没装 / 版本不对 / 副本不对 → 宿主先装（管理员密码），再起。等 1.5 秒：期间退出算启动失败（`host.failure`，`detail` 带输出末尾 20 行）。
   * 别的 VPN 占着主网卡时**不启动、不拒绝**：返回 `stopped` 且带 `blocker`。配置没过守卫 → `invalid.argument`；已经在跑 → `host.failure`。
   *
   * @param request 配置正文、Clash API 端口、sing-box 路径（可省）、不进 TUN 的路由、协议栈、IPv6。
   * @returns `running` 的状态（或带 `blocker` 的 `stopped`）。
   */
  start(request: TunnelStartRequest): Promise<TunnelStatus>;
  /**
   * 换配置不断进程：网络助手重写配置、过守卫、SIGHUP（sing-box 原进程重载，pid 不变）。没在跑 → `host.failure`；没过守卫 → `invalid.argument`。
   *
   * @param config 新的配置正文。
   * @returns 此刻的状态。
   */
  reload(config: string): Promise<TunnelStatus>;
  /**
   * 停内核：路由表随 sing-box 退出由它自己还原。没在跑时照样兑现。订阅者收到一条 `expected: true` 的 `exit`。
   *
   * @returns 停下之后的状态。
   */
  stop(): Promise<TunnelStatus>;
  /**
   * 最近 500 行输出（旧的在前）。
   *
   * @returns 输出行。
   */
  logs(): Promise<string[]>;
  /**
   * 经 TUN 内核的本机控制口说话：与 `daemon.request` 相同，只是不带 `id`。
   *
   * @param request 方法、路径、三个可用的请求头、请求体、超时。
   * @returns 与 `net.fetch` 同一形状的响应。
   */
  request(request: TunnelRequest): Promise<DaemonResponse>;
  /**
   * 订阅输出与退出（`tunnel.observe` / `tunnel.unsubscribe`），事件形状与 `daemon.observe` 相同。订阅跟着这个会话走。
   *
   * @param listener 每来一条调一次。
   * @returns 取消订阅。
   */
  observe(listener: (event: DaemonEvent) => void): Unsubscribe;
}

/**
 * 悬浮球那一层（SDK 2.10）。隐式能力——不要点头：它只改悬浮球上属于这个扩展的那一层；但只对声明了 manifest `contributes.orb` 的扩展放行，
 * 别的一律 `surface.unavailable`。画法宿主定（外圈成败环、球心空着时两行速率），用户可以在 设置 · 扩展 里关掉「在悬浮球上显示」。
 */
export interface OrbAPI {
  /**
   * 推一份读数（`orb.update`）；`null` 撤掉。宿主按 250 ms 合并，5 秒没有更新自动撤掉——要它一直在就每秒推一次。
   *
   * @param model 读数或 `null`。
   * @returns 宿主收下即兑现。
   */
  update(model: OrbMeterModel): Promise<void>;
}

/** 浏览器（SDK 2.10）。 */
export interface BrowserAPI {
  /**
   * `browser.activeTab`。前台浏览器（不是前台就用最近一次激活过的那个）当前标签的地址与标题，经一条只读的 Apple Event 读：
   * Safari、Chrome、Edge、Brave、Arc、Vivaldi、Chromium；Firefox 为 `unsupported`。第一次对某个浏览器读时系统弹「自动化」授权。
   * 每分钟 ≤ 60 次。从没用过任何浏览器为 `null`。
   *
   * @returns 读到的那一页与状态。
   */
  activeTab(): Promise<BrowserActiveTab>;
  /**
   * `browser.activeTab.watch`（SDK 2.13，高档）。订阅**此刻前台那一个浏览器**的当前页：订阅时前台是浏览器就先补发一条；
   * 之后浏览器成为前台、换标签、翻页（窗口标题变了）时推一条。宿主 120 ms 合并；同一浏览器 `status` 与 `url` 都没变时不推——
   * 切走再切回来、地址没变也不推，扩展要自己留着每个浏览器的上一页。浏览器不在前台时什么都不推。
   *
   * 读法同 `activeTab`（经「自动化」）。换标签就知道要 Jarvis 有辅助功能权限；没有时只在切到浏览器时读一次。
   * 改地址不改标题的单页应用收不到。订阅跟着这个会话走；后台会话持有它就常驻。
   *
   * @param listener 每推一次调一次（`frontmost` 恒为真）。
   * @returns 退订。
   */
  watchActiveTab(listener: (page: BrowserActiveTabPage) => void): Unsubscribe;
}

/**
 * 系统代理（`system.proxy`）。只能指向本机：主机写死 `127.0.0.1`，且这个扩展此刻必须有一个 `running` 的常驻进程（SDK 2.10 起或 TUN 内核）。
 *
 * 宿主对每个启用的、有网卡的网络服务设 HTTP / HTTPS（与 SOCKS）代理；没有网卡的服务（VPN / 代理工具自己注册的那种）不碰——往别人的服务里写代理是越界。
 * 接管前每个服务原来的设置存进宿主的库，还原时只还原**此刻仍指着这个端口**的服务（别人在期间改过的不动）。
 * 同一时刻只有一个主人。宿主兜底的还原时机（扩展不需要也不能阻止）：主人的常驻进程全部停止或意外退出、主人停用 / 卸载 / 更新、Jarvis 退出、
 * Jarvis 启动时发现上次崩溃留下的备份。
 */
export interface SystemProxyAPI {
  /**
   * 此刻的系统代理：谁接管着、是否真的生效、有效的是什么、有没有被别的工具拦着。
   *
   * @returns 状态。
   */
  status(): Promise<SystemProxyStatus>;
  /**
   * 把系统代理指向 `127.0.0.1:<port>`。没有在跑的常驻进程、另一个扩展已经接管着 → `host.failure`（`message` 写明是谁）；
   * 端口越界 → `invalid.argument`。被别的工具拦着时**不写、不拒绝**：返回的状态带 `blocker`，把它的 `message` 原样给用户。
   *
   * @param request 端口、要不要连 SOCKS 一起设（省略 = 要）、追加的例外。
   * @returns 接管之后（或被拦着时）的状态。
   */
  enable(request: SystemProxyEnableRequest): Promise<SystemProxyStatus>;
  /**
   * 还原接管前的设置。不是主人时是空操作。
   *
   * @returns 还原之后的状态。
   */
  disable(): Promise<SystemProxyStatus>;
}

/**
 * 拦截代理（`network.intercept`，SDK 2.19，jarvis-mac `specs/20261129-232136-proxy-mitm-rewrite-scripts` M-11）。
 *
 * 宿主在 `127.0.0.1` 上跑**一个**拦截代理（每个扩展至多一个），按你给的主机名单解密 HTTPS、按你给的规则表改请求与响应、
 * 在宿主的沙箱里跑 `$request` / `$response` / `$done` 脚本，再经你指定的本机上游 HTTP 代理出去。
 * 宿主不存规则、不认识任何配置语法；名单与规则每次整份交给它（`start` / `update`）。
 *
 * 证书是 Jarvis 自己的本机 CA：私钥只在登录钥匙串与 Jarvis 进程里，不经桥、不进日志。这台 Mac 信任它（`trust`）要用户输一次系统密码。
 * CA 没被信任时拦截器照样跑，但客户端拒绝证书的主机本次会话改为透传（`status().rejectedHosts`）。
 *
 * 宿主兜底的停止时机：扩展停用 / 卸载 / 更新、Jarvis 退出。它不跨进程、不落盘状态：Jarvis 重启后由扩展重新 `start`。
 */
export interface InterceptAPI {
  /**
   * 起监听（系统分配端口，见返回的 `port`）。已经在跑时等同 `update`。
   * 配置不合法（正则编不出来、超过上限、上游不是回环）→ `invalid.argument`，`detail` 带 JSON Pointer（`/rules/12/url: …`）；
   * 钥匙串或监听失败 → `host.failure`。
   *
   * @param config 上游、解密名单、规则、脚本。
   * @returns 起来之后的状态。
   */
  start(config: InterceptConfig): Promise<InterceptStatus>;
  /**
   * 整份替换名单、规则与脚本；正在进行的交换用开始时的快照，新交换用新的。没在跑时 → `host.failure`。
   *
   * @param config 新配置。
   * @returns 替换之后的状态。
   */
  update(config: InterceptConfig): Promise<InterceptStatus>;
  /**
   * 停：关监听、断开全部连接。没在跑时是空操作。
   *
   * @returns 停之后的状态。
   */
  stop(): Promise<InterceptStatus>;
  /**
   * 此刻的状态：在不在跑、端口、CA 状态、计数、规则与脚本的命中、拒绝证书的主机。CA 的 `trusted` 是静默评估，不弹框。
   *
   * @returns 状态。
   */
  status(): Promise<InterceptStatus>;
  /**
   * 把本机 CA 加进登录钥匙串并设为 SSL 信任根。**系统弹一次密码框**，Promise 等到用户答复；取消 → `cancelled`。
   * CA 还没生成时先生成。
   *
   * @returns 信任之后的状态。
   */
  trust(): Promise<InterceptStatus>;
  /**
   * 撤掉信任并删掉钥匙串里的证书项（同样弹框；取消 → `cancelled`）。
   *
   * @returns 撤销之后的状态。
   */
  untrust(): Promise<InterceptStatus>;
  /**
   * 订阅拦截日志：脚本的 `console.log` 与失败、规则执行失败、客户端拒绝证书。每 250 ms 至多一批、至多 50 条，丢最旧（`dropped`）。
   * 订阅跟着这个会话走；后台会话持有它就常驻。
   *
   * @param listener 每批调一次。
   * @returns 退订。
   */
  watch(listener: (event: InterceptLogEvent) => void): Unsubscribe;
}

// ---------------------------------------------------------------------------
// Git 操作域（要入驻 Git 域：manifest `contributes.git`）
// ---------------------------------------------------------------------------

/** Jarvis 最近打开过的一个仓库。**不给本机路径**：扩展要的是「它是谁」，不是「它在哪」。 */
export interface GitRepositorySummary {
  /** 仓库目录名。 */
  name: string;
  /** 远端主机，如 `github.com`；`origin` 读不出主机时省略。 */
  host?: string;
  /** 远端身份 `owner/name`；`origin` 读不出时省略。 */
  repository?: string;
}

/**
 * token 对 Projects 的权限，由宿主从 classic token 的 scope 推断：
 * `readWrite` = 有 `project`；`readOnly` = 只有 `read:project`；`none` = 两个都没有；
 * `unknown` = fine-grained token 不报 scope，只能试了才知道。
 */
export type GitProjectAccess = "readWrite" | "readOnly" | "none" | "unknown";

/** `git.hosting.viewer` 的结果：此刻那把 token 是谁、能做什么。 */
export interface GitHostingViewer {
  /** token 的登录名；读不出时省略。 */
  login?: string;
  /** classic token 的 scope；fine-grained token 没有，省略。 */
  scopes?: string[];
  projectAccess: GitProjectAccess;
}

/** 一次 GraphQL 请求。 */
export interface GitGraphQLRequest {
  /** 托管服务标识，必须在 `contributes.git.hosting` 里。只声明了一个时可以省略；声明了多个就显式传。 */
  hosting?: string;
  /** 一份 GraphQL 文档：**恰好一个操作**，可以带具名片段；≤ 64 KB。用户给的值一律放 `variables`，不要拼进文档。 */
  query: string;
  /** 变量，任意 JSON 对象。 */
  variables?: Record<string, unknown>;
}

/** GraphQL 响应里的一条错误（GitHub 的形状）。 */
export interface GitGraphQLError {
  message: string;
  /** GitHub 的错误类型，如 `NOT_FOUND`、`FORBIDDEN`、`INSUFFICIENT_SCOPES`。 */
  type?: string;
  path?: (string | number)[];
  locations?: { line: number; column: number }[];
  extensions?: Record<string, unknown>;
}

/**
 * GraphQL 响应原样：`data` 与 `errors` 可以同时出现（部分成功）——**宿主不把部分成功当失败**，
 * 是否接受由扩展决定。整次失败（服务没开、没 token、`gh` 没装、超时）才以 `host.failure` 拒绝。
 */
export interface GitGraphQLResponse<T = unknown> {
  data?: T | null;
  errors?: GitGraphQLError[];
}

/** 托管服务的读写（经宿主的 Git 服务执行；token 只在宿主的钥匙串里）。 */
export interface GitHostingAPI {
  /** `git.hosting.read`。此刻那把 token 的身份与 Projects 权限。服务没开、没添加、缺 token 时以 `host.failure` 拒绝。 */
  viewer(options?: { hosting?: string }): Promise<GitHostingViewer>;
  /**
   * `git.hosting.read`。执行一份**查询**；文档里出现 `mutation` / `subscription` 以 `invalid.argument` 拒绝。
   * 每分钟 ≤ 240 次。
   */
  query<T = unknown>(request: GitGraphQLRequest): Promise<GitGraphQLResponse<T>>;
  /**
   * `git.hosting.write`。执行一份变更（查询也放行）：顶层字段名必须都在 manifest `git.mutations` 里，
   * 否则以 `capability.undeclared` 拒绝；顶层不能用片段展开（不让变更字段藏进片段里）。每分钟 ≤ 60 次。
   */
  mutate<T = unknown>(request: GitGraphQLRequest): Promise<GitGraphQLResponse<T>>;
}

/** Git 操作域。没有入驻 Git 域的扩展声明不了这几项能力。 */
export interface GitAPI {
  /** `git.repository.read`。Jarvis 最近打开过的仓库（至多 20 个，读不出 `origin` 的跳过）。每分钟 ≤ 60 次。 */
  repositories(): Promise<GitRepositorySummary[]>;
  hosting: GitHostingAPI;
}

// ---------------------------------------------------------------------------
// Android 操作域（SDK 2.4）
// ---------------------------------------------------------------------------

/**
 * 一台经 adb 看得见的设备。
 *
 * `state` 是 `adb devices` 那一列的归类：`device` = 连着且允许了调试；`unauthorized` = 手机上还没点「允许 USB 调试」；
 * `offline` = adb 认得它但此刻说不上话（多半是线松了或刚重启）；其余一律 `other`（`recovery`、`sideload` 之类，读不了应用）。
 * 只有 `ready` 为真的设备能拿去 `apps` / `appDetails`——它就是 `state === "device"`，单列出来是为了让扩展不必自己记这条规则。
 */
export interface AndroidDevice {
  /** adb 的序列号；`apps` / `appDetails` 按它点名设备。 */
  serial: string;
  /** 给人看的名字：读得出型号就是型号，读不出就是序列号。 */
  name: string;
  state: "device" | "unauthorized" | "offline" | "other";
  ready: boolean;
}

/** 列哪些应用：`user` = 只列用户自己装的（第三方）应用；`all` = 连同系统应用一起列。 */
export type AndroidAppScope = "user" | "all";

/**
 * 设备上装着的一个应用：列表那一步就拿得到的事实（不拉安装包）。
 *
 * 三个大小是**彼此不重叠**的三块，加起来是这个应用在手机上占的地方；设备不报（老系统、没有权限读 `diskstats`）时为 `null`——
 * `null` 是「不知道」，不是 0，汇总时跳过它，不要当 0 加。
 */
export interface AndroidApp {
  /** 包名，例如 `com.tencent.mm`。 */
  package: string;
  /** 系统应用（预装、在 system 分区）。`scope: "user"` 时恒为 `false`。 */
  system: boolean;
  /** 安装包（APK 与拆分包）的字节数。 */
  apkBytes: number | null;
  /** 应用数据的字节数（不含缓存）。 */
  dataBytes: number | null;
  /** 缓存的字节数。 */
  cacheBytes: number | null;
}

/** `android.apps` 的结果。 */
export interface AndroidAppList {
  apps: AndroidApp[];
}

/**
 * 一个应用读安装包才拿得到的东西：应用名、版本、图标。
 *
 * 宿主为它把 APK 拉到本机临时目录、用 aapt2 读、读完即删——**每个包要几百毫秒到几秒**，因此单列成一个调用，
 * 由扩展按屏、按批去要。某一个包读不出来时不让整批失败：那一项 `problem` 写一句人话，其余照常。
 */
export interface AndroidAppDetail {
  package: string;
  /** 应用名（按系统语言挑的那一个）；读不出为 `null`。 */
  label: string | null;
  /** `versionName`，例如 `8.0.50`；读不出为 `null`。 */
  versionName: string | null;
  /** 应用图标：宿主颁发的图片句柄（与截图、剪贴板里的图同一种），只在本次会话内有效；读不出为 `null`。 */
  icon: FileHandle | null;
  /** 这一个包为什么读不出来（例如「安装包拉不下来」）；读出来了为 `null`。 */
  problem: string | null;
}

/**
 * 手机上正在跑的一个进程（`android.processes`，SDK 2.17）。
 *
 * 宿主跑写死的 `adb -s <serial> shell ps -A -o PID,USER,NAME`（设备的 `ps` 不认 `-A` 时退回 `ps`、按表头认列），去掉内核线程（`[kthreadd]` 这种方括号名）。
 * 顺序原样（多半按 pid 升序），排序归扩展。
 */
export interface AndroidProcess {
  pid: number;
  /** 进程的用户，例如 `u0_a123`、`system`、`root`。 */
  user: string;
  /** 进程名：应用进程是包名，多进程应用的子进程是 `包名:子进程名`。 */
  name: string;
  /** `user` 是应用沙箱用户（`u<N>_a<M>`）：用户能点开的那种应用进程。 */
  app: boolean;
}

/** `android.logcat` 至少留几行。 */
export const minimumLogcatLines = 1000;
/** `android.logcat` 至多留几行：20 万行约几十 MB 宿主内存，再多就该存成文件去日志查看器里读了。 */
export const maximumLogcatLines = 200_000;

/**
 * `android.logcat` 的结果（SDK 2.17）：一条宿主里的日志流。
 *
 * `stream` 是宿主颁的句柄（`logstream-` + 32 位十六进制），只在这个会话里有效：交给 `layout.logView` 画出来，或经 `jarvis.logStream` 清空、关掉、看统计。
 * `format` 恒为 `"logcat-threadtime"`（列怎么切；本期只有这一种）。
 */
export interface AndroidLogcatStream {
  stream: string;
  format: "logcat-threadtime";
}

/** 内置的哪一个工具：`apkScan` = 工具箱「APK 扫描」；`dataExport` = 工具箱「数据导出」。 */
export type AndroidTool = "apkScan" | "dataExport";

/**
 * 一次 `appDetails` 至多问几个包。
 *
 * 每个包都要拉一次安装包、跑一次 aapt2，8 个是「一屏露出来的那几行」的量级：再多，一次调用就要十几秒，
 * 这期间页面上什么都不变，用户会以为它卡住了。宿主对超出的调用以 `invalid.argument` 拒绝。
 */
export const maximumAndroidAppDetailsPerCall = 8;

/**
 * Android 操作域。宿主经**它自己的** adb 执行写死的那几条命令（列设备、列应用、读安装包；SDK 2.17 起还有列进程、开日志流），扩展只给设备序列号、包名与行数——
 * 因此不需要 `process.run`，也没有声明对象。找不到 adb、没有 aapt2、设备中途拔掉、adb 超时，一律以 `host.failure` 拒绝，
 * `message` 是一句可以原样显示的人话（「未找到 adb」「没有 aapt2，读不出应用名和图标」）。
 */
export interface AndroidAPI {
  /** `android.apps.read`。此刻 adb 看得见的设备（含没授权调试、离线的）。每分钟与另两个读方法共 ≤ 120 次。 */
  devices(): Promise<AndroidDevice[]>;
  /**
   * `android.apps.read`。一台设备上装了哪些应用与它们的大小。`scope` 省略为 `user`。
   * 设备不在、不是 `ready` → `host.failure`；`serial` 为空、`scope` 不认识 → `invalid.argument`。
   */
  apps(options: { serial: string; scope?: AndroidAppScope }): Promise<AndroidAppList>;
  /**
   * `android.apps.read`。读几个包的应用名、版本与图标：每个包交回一项，按 `package` 对上（不要靠顺序）。
   * `packages` 必须是 1…{@link maximumAndroidAppDetailsPerCall} 个，否则 `invalid.argument`。
   * **慢**（每个包几百毫秒到几秒）：按屏分批、一次只让一批在途，不要一进页面就把整张表都要一遍。
   */
  appDetails(options: { serial: string; packages: string[] }): Promise<AndroidAppDetail[]>;
  /**
   * `android.tools.open`。在面板里打开内置的「APK 扫描」或「数据导出」，包名预填好；开始仍由用户在那里按。
   * 打开之后这一页随之离开（前台会话 deactivate）。只该在用户按下的回调里调。每分钟 ≤ 30 次。
   */
  openTool(options: { tool: AndroidTool; package: string }): Promise<void>;
  /**
   * `android.apps.read`（SDK 2.17）。这台设备上此刻在跑的进程（不含内核线程）。与 `devices` / `apps` / `appDetails` 共用每分钟 120 次。
   * 设备不在、不是 `ready` → `host.failure`；`serial` 为空 → `invalid.argument`。
   */
  processes(options: { serial: string }): Promise<AndroidProcess[]>;
  /**
   * `android.logcat.read`（SDK 2.17，宿主 ≥ 3.3.7）。开一条日志流：宿主跑写死的 `adb -s <serial> logcat -v threadtime -T <lines>`，
   * 先补上手机里最近的 `lines` 行，再接着收；宿主里只留最近 `lines` 行（环形窗口）。**行不进扩展**：交回的只是句柄，用 `layout.logView` 画。
   *
   * `lines` 是 {@link minimumLogcatLines}…{@link maximumLogcatLines} 的整数，否则 `invalid.argument`。设备不在、不是 `ready`、找不到 adb → `host.failure`。
   * 每分钟 ≤ 30 次；一个会话同时至多开 4 条（换设备、刷新先关旧的）。会话收摊时宿主关掉它开的每一条。
   */
  logcat(options: { serial: string; lines: number }): Promise<AndroidLogcatStream>;
}

/**
 * 日志流的句柄操作（SDK 2.17，隐式、不要点头）：只认这个会话自己经 `android.logcat` 拿到的句柄，别的一律 `invalid.argument`。
 * 它们碰不到任何一行正文——清空、关掉、看几个数。
 */
export interface LogStreamAPI {
  /** 清空宿主里这条流已留的行（手机不动），接着收。 */
  clear(stream: string): Promise<void>;
  /** 停掉这条流（adb 退出）、丢掉缓冲。之后这个句柄在 `logView` 里画成「日志流已关闭」。关过的再关一次照常兑现。 */
  close(stream: string): Promise<void>;
  /**
   * 订阅统计与结束（`logStream.observe` / `logStream.unsubscribe`，token 由 SDK 生成）：`stats` 至多每秒一次、变了才推；adb 退出推一条 `ended`。
   * **宿主不自动重连**。宿主拒绝订阅（句柄不是你的）时不抛，记一条 warn。
   *
   * @param stream `android.logcat` 交回的句柄。
   * @param listener 每来一条调一次。
   * @returns 取消订阅。
   */
  observe(stream: string, listener: (event: LogStreamEvent) => void): Unsubscribe;
}

/** 应用在哪一处应用目录：`applications` = `/Applications`（含子目录）；`system` = `/System/Applications`；`user` = `~/Applications`；`other` = 别处。 */
export type MacAppLocation = "applications" | "system" | "user" | "other";

/**
 * 这台 Mac 上装着的一个应用（`apps.read`，SDK 2.5）。宿主扫三处应用目录得到，结果在宿主里缓存 5 分钟。
 *
 * `id` 就是路径：同一个 Bundle ID 装了两份是两个应用。时刻是 Unix 毫秒，Spotlight 没记为 `null`。
 */
export interface MacApp {
  /** 应用 id（标准化之后的路径）；交回 `launcher.apps · catalog` 的组里用的就是它。 */
  id: string;
  /** 访达里显示的名字（本地化、不带 `.app`）。 */
  name: string;
  bundleId: string | null;
  path: string;
  /** App Store 分类（`public.app-category.developer-tools`；游戏子类归到 `public.app-category.games`）；没有 / 认不出为 `null`。 */
  category: string | null;
  /** 分类的中文名（没有为「其他」）。 */
  categoryTitle: string;
  version: string | null;
  location: MacAppLocation;
  /** 位置的中文名（「应用程序」「系统」「我的应用」「其他位置」）。 */
  locationTitle: string;
  /** 最近一次打开。 */
  lastUsedAt: number | null;
  /** 放进应用目录的时刻。 */
  addedAt: number | null;
  /** 系统自带（`/System` 下）。 */
  system: boolean;
  /** 所在目录可写、不是系统应用：全局搜索的编辑态里出不出 ✕（真删之前宿主还会查它是不是正开着）。 */
  deletable: boolean;
}

/** 本机应用（SDK 2.5）。读不出时以 `host.failure` 拒绝。 */
export interface AppsAPI {
  /** `apps.read`。这台 Mac 装了哪些应用，按名字排。每分钟 ≤ 60 次（宿主缓存 5 分钟，不必自己再缓存）。 */
  list(): Promise<MacApp[]>;
  /**
   * `apps.read`（SDK 2.13）。这几个应用的图标，与入参同序：1–40 个 bundle id、不重复（重复的 SDK 先去掉）。
   * 没装的没有 `icon`。宿主每个图标在主线程上画一次（约 1 ms），一次要一屏的量就好；和 `list` 共用每分钟 60 次。
   */
  icons(bundleIds: string[]): Promise<AppIcon[]>;
}

/** 系统。 */
export interface SystemAPI {
  /** `system.openURL`。只放行 https。 */
  openURL(url: string): Promise<void>;
  /** 打开设置窗口里这个扩展的那一块（偏好、授权、快捷键都在那里）。隐式能力。 */
  openExtensionSettings(): Promise<void>;
}

/** 界面。 */
export interface UIAPI {
  /** 让宿主再调一次 `render()`。同一拍多次调用会被合并；没有哪一面开着时是空操作。 */
  update(): void;
  /**
   * 撤掉这一轮的原地弹窗：这一轮没什么可给用户看的（比如框到的那块里根本没有文字）。
   * 在命令返回之前 `await` 它，SDK 那次自动提交就不会再开弹窗了。
   */
  dismissPopover(): Promise<void>;
}

/** 扩展里那个全局对象。 */
export interface Jarvis {
  readonly sdk: { version: string };
  readonly host: HostInfo;
  readonly environment: EnvironmentInfo;
  readonly ui: UIAPI;
  readonly panel: PanelAPI;
  readonly window: WindowAPI;
  readonly commands: CommandsAPI;
  readonly storage: StorageAPI;
  readonly preferences: PreferencesAPI;
  readonly permissions: PermissionsAPI;
  readonly log: LogAPI;
  /** SDK 2.9。 */
  readonly menuBar: MenuBarAPI;
  /** SDK 2.11。 */
  readonly menuBarExtras: MenuBarExtrasAPI;
  /** SDK 2.11。 */
  readonly screens: ScreensAPI;
  /** SDK 2.13。 */
  readonly inputSources: InputSourcesAPI;
  /** SDK 2.13。 */
  readonly frontmostApp: FrontmostAppAPI;
  /** SDK 2.13。 */
  readonly hud: HUDAPI;
  readonly text: TextToolsAPI;
  readonly clipboard: ClipboardAPI;
  readonly quickTransfer: QuickTransferAPI;
  readonly screenshot: ScreenshotAPI;
  readonly ocr: OCRAPI;
  readonly speech: SpeechAPI;
  readonly notifications: NotificationsAPI;
  readonly inbox: InboxAPI;
  readonly net: NetAPI;
  readonly process: ProcessAPI;
  readonly files: FilesAPI;
  readonly terminal: TerminalAPI;
  /** SDK 2.9。 */
  readonly daemon: DaemonAPI;
  /** SDK 2.9。 */
  readonly systemProxy: SystemProxyAPI;
  /** SDK 2.10。 */
  readonly tunnel: TunnelAPI;
  /** SDK 2.10。 */
  readonly orb: OrbAPI;
  /** SDK 2.10。 */
  readonly browser: BrowserAPI;
  /** SDK 2.19。 */
  readonly intercept: InterceptAPI;
  readonly git: GitAPI;
  readonly android: AndroidAPI;
  /** SDK 2.17。 */
  readonly logStream: LogStreamAPI;
  readonly apps: AppsAPI;
  readonly system: SystemAPI;
}
