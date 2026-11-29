/**
 * 宿主替身：让扩展在 node 里跑单测（SDK 2）。
 *
 * 装上一个假的 `__jarvisHost`，把能力调用路由到你给的桩，把每一次 UI 提交攒下来，
 * 并提供 `dispatch()` 让测试自己触发 `activate` / `command` / `ui` 事件、`callService()` 调服务扩展点。
 *
 * **它不是宿主，只是线缆另一端的一个玩偶**：不画界面、不校验节点、不管授权、不查 manifest 声明。
 * 它证明的是"扩展的逻辑在没有 Jarvis 的机器上也能被断言"，仅此而已。
 *
 * 用法（先装替身，再 import 扩展或 SDK）：
 *
 * ```ts
 * import { createTestHost } from "@fusionseek/jarvis-extension-sdk/testing";
 * const host = createTestHost({ async: { "clipboard.read": async () => "hello" } });
 * const { defineExtension, jarvis } = await import("@fusionseek/jarvis-extension-sdk");
 * ```
 *
 * Android 操作域（SDK 2.4）另有一台假手机 `fakeAndroid()`：它按宿主的规则答 `android.*`（1…8 个包、设备要 ready），
 * 记下每一次调用与同时在途的 `appDetails` 个数，并能挂住、能让下一次失败——「一次一批」「换设备丢掉旧结果」靠它断言。
 * SDK 2.17：它还答 `android.processes`、`android.logcat` 与 `logStream.*`，记下开着的日志流；`streamStats()` / `endStream()` 往订阅者推事件——
 * 「拔线之后说一声、点重新连接再开一条」靠它断言（替身不演任何一行日志：行本来就不进扩展）。
 *
 * 菜单栏域（SDK 2.9）由替身自己接住：`menuBar.update` 不用给桩，收下的模型攒在 `menuBarModels`；`menuBarEvent()` 发 `start` / `open` / `select`。
 * 常驻进程与系统代理另有 `fakeDaemons()`：按宿主的规则答 `daemon.*` 与 `systemProxy.*`，`output()` / `crash()` 往订阅者推事件，
 * 进程没了就照宿主兜底把系统代理还原——「内核死了、横幅一条、系统代理已还原」靠它断言。
 *
 * SDK 2.10：`orb.update` 同样由替身接住，收下的读数（含撤掉的 `null`）攒在 `orbModels`；`fakeDaemons()` 多答 `daemon.reload` 与 `tunnel.*`——
 * 网络助手装没装、用户取消管理员授权、别的 VPN 占着主网卡、配置没过守卫（守卫照宿主那张表演了最常见的几条），都能演。
 *
 * SDK 2.15：`serviceHandles()` 答「此刻在途的服务调用颁出去、还没收回的句柄」；`fakeNet()` 按宿主的规则答 `net.fetch`——
 * 主机白名单与 HTTPS 在「发出去」之前拦、`bodyFile` / `saveTo` 只认这一次调用颁的句柄、只有 2xx 存成产物、同一个暂存目录里不许重名，
 * 「文件传上去、结果取回来」的扩展（图片压缩、图床、云转换）靠它断言。
 */
import type {
  CommitRequest,
  DaemonEvent,
  DaemonRequest,
  DaemonResponse,
  DaemonStatus,
  HostEvent,
  InvokeRequest,
  InvokeResult,
  LogStreamEvent,
  MenuBarActionItem,
  MenuBarItem,
  MenuBarModel,
  MenuBarModifier,
  OrbMeterModel,
  SerializedNode,
  ServiceCall,
  SystemProxyBlocker,
  SystemProxyStatus,
  TunnelBlocker,
  TunnelHelperState,
  TunnelRequest,
  TunnelStartRequest,
  TunnelStatus,
} from "./bridge.js";
import type { InterceptCAState, InterceptConfig, InterceptLogEvent, InterceptRuleStats, InterceptScriptStats, InterceptStatus, NetFetchRequest } from "./bridge.js";
import type { AndroidApp, AndroidAppDetail, AndroidAppScope, AndroidDevice, AndroidProcess, AndroidTool, JarvisErrorShape, NetResponse, NetSaveTarget } from "./capabilities.js";
import { maximumAndroidAppDetailsPerCall, maximumLogcatLines, minimumLogcatLines } from "./capabilities.js";
import type { ServicePoint } from "./manifest.js";
import type { CodeFormatRequest, CodeHighlightRequest, FileActionFile, FileActionsRequest, FileDetailsRequest, ProjectEngineRequest } from "./services.js";

/** 异步桩。第二个参数可以往订阅 token 上推事件（`process.run` 推输出行就靠它）。 */
export type AsyncStub = (params: unknown, host: TestHost) => Promise<unknown> | unknown;
/** 同步桩。 */
export type SyncStub = (params: unknown) => unknown;

/** 替身的配置。 */
export interface TestHostOptions {
  /** `namespace.method` → 异步桩。返回值就是 Promise 的结果；抛 `JarvisErrorShape` 形状的对象等于宿主拒绝。 */
  async?: Record<string, AsyncStub>;
  /** `namespace.method` → 同步桩（`text.*` / `host.*`）。 */
  sync?: Record<string, SyncStub>;
  hostInfo?: { version: string; channel: "release" | "development" };
  environment?: { reduceMotion: boolean; reduceTransparency: boolean; increaseContrast: boolean; locale: string };
}

/**
 * SDK 2.15：此刻在途的服务调用颁出去的句柄（`TestHost.serviceHandles()`）。调用一交回就收回，与宿主一样——
 * 句柄「只在这一次调用里有效」，桩照这个查。
 */
export interface ServiceHandles {
  /** 文件句柄 → 颁它的那一次调用与那一项（`files.actions · run` / `files.details · inspect` 的 `request.files`）。 */
  files: ReadonlyMap<string, { callId: number; file: FileActionFile }>;
  /**
   * 目录句柄 → 颁它的那一次调用。`writable` 只对 `files.actions · run` 的暂存目录为真；`code.format · format` 的工作目录是用户自己的文件夹，只读。
   */
  directories: ReadonlyMap<string, { callId: number; writable: boolean }>;
}

/** 一次服务调用的结果。 */
export interface ServiceOutcome {
  result: InvokeResult;
  /** 这次调用里扩展报过的全部进度，按先后。 */
  progress: unknown[];
}

/** 替身。 */
export interface TestHost {
  /** 每一次提交的树，最新的在最后。 */
  commits: SerializedNode[];
  /** 与 `commits` 一一对应：那棵树画在哪一面（`toolbox` / `popover` / `window`）。 */
  surfaces: string[];
  /** 最新一次提交画在哪一面；还没提交过为 `undefined`。 */
  readonly latestSurface: string | undefined;
  /** 每一次能力调用（不含 `service.resolve` / `service.progress`）。 */
  invocations: InvokeRequest[];
  logs: { level: string; message: string; data: unknown }[];
  /** 最新一棵树；还没提交过为 `undefined`。 */
  readonly latest: SerializedNode | undefined;
  /**
   * SDK 2.9：每一份被收下的 `jarvis.menuBar.update` 模型，按先后。替身默认收下一切（宿主的 250 ms 合并与上限它不演）；
   * 要演「没入驻菜单栏域」就给 `menuBar.update` 一个抛 `surface.unavailable` 的桩，被拒的模型不进这里。
   */
  menuBarModels: MenuBarModel[];
  /** 最新一份菜单栏模型：宿主只缓存、只画这一份。还没推过为 `undefined`。 */
  readonly latestMenuBar: MenuBarModel | undefined;
  /** 在最新一份菜单栏模型里按 id 找一项可点的条目（含子菜单里的）；没有为 `undefined`。 */
  menuItem(id: string): MenuBarActionItem | undefined;
  /** SDK 2.10：每一份被收下的 `jarvis.orb.update` 读数（撤掉是 `null`），按先后。宿主的 250 ms 合并与 5 秒过期替身不演。 */
  orbModels: OrbMeterModel[];
  /** 最新一份悬浮球读数；还没推过为 `undefined`，撤掉了为 `null`。 */
  readonly latestOrb: OrbMeterModel | undefined;
  /**
   * SDK 2.9：发一次 `menuBar` 事件并等落定。`select` 要带 `itemId`，且这一项必须在最新一份模型里、用户点得到
   * （它与它所在的子菜单都没有 `enabled: false`）——否则抛错：用户点不到的东西，测试也不该点到。
   */
  menuBarEvent(
    event: "start" | "open" | "select" | "press",
    options?: { itemId?: string; statusItem?: string; modifiers?: MenuBarModifier[]; granted?: string[]; preferences?: Record<string, unknown> },
  ): Promise<void>;
  /**
   * SDK 2.11：某一枚状态项此刻生效的那份模型（`menuBar.update` 按 `statusItem` 分开记，省略 = 第一枚 `main`）。
   * 还没推过为 `undefined`。
   */
  statusItem(id: string): MenuBarModel | undefined;
  /**
   * 某个命名空间最近一次订阅的 token（`menuBarPointer` / `menuBarExtras` / `screens` …）；没订过为 `undefined`。
   * `method` 省略为 `observe`；不叫 `observe` 的订阅（SDK 2.13 `browser.watchActiveTab`）要写出来。
   */
  subscriptionToken(namespace: string, method?: string): string | undefined;
  /** 给 SDK 发一个宿主事件。 */
  dispatch(event: HostEvent): void;
  /** 往一个订阅 token 上推一次事件。 */
  emit(token: string, payload: unknown): void;
  /**
   * 调一次服务扩展点的方法，等扩展交回结果。`point` 省略时是 `junkClean.engine`；
   * `project.engine` 的方法入参放在 `request`（线缆上的 `params.request`）。
   */
  callService(request: {
    point?: ServicePoint;
    service: string;
    method: ServiceCall["method"];
    preferences?: Record<string, unknown>;
    granted?: string[];
    actionId?: string;
    request?: ProjectEngineRequest | CodeFormatRequest | CodeHighlightRequest | FileActionsRequest | FileDetailsRequest;
  }): Promise<ServiceOutcome>;
  /** 取消一次进行中的服务调用（发 `serviceCancel`）。`callService` 之前先拿 `nextCallId`。 */
  cancelService(callId: number): void;
  /** 下一次 `callService` 会用的 callId。 */
  readonly nextCallId: number;
  /**
   * SDK 2.15：此刻在途（发出了、扩展还没交回）的服务调用颁出去的文件句柄与目录句柄。
   * 桩要演「句柄只认这一次调用颁的」就查它——`fakeNet()` 的 `bodyFile` / `saveTo` 就是这么查的。
   */
  serviceHandles(): ServiceHandles;
  /** 等待所有在途的能力调用与合并的提交落定。 */
  settle(): Promise<void>;
  /** 按节点 `key` 或 `kind` 找到第一个节点。 */
  find(predicate: (node: SerializedNode) => boolean): SerializedNode | undefined;
  /** 触发某个节点上的某个事件，如 `press` / `change`。 */
  fire(node: SerializedNode, event: string, payload?: unknown): Promise<void>;
  /** 卸掉替身。 */
  uninstall(): void;
}

function isErrorShape(value: unknown): value is JarvisErrorShape {
  return typeof value === "object" && value !== null && "code" in value && "message" in value;
}

/** 在一列菜单项里按 id 找可点的条目。`reachable` 为假时找到也算点不到（它或它所在的子菜单被禁用了）。 */
function findMenuItem(items: MenuBarItem[], id: string, reachable = true): { item: MenuBarActionItem; reachable: boolean } | undefined {
  for (const item of items) {
    if (item.kind === "item" && item.id === id) return { item, reachable: reachable && item.enabled !== false };
    if (item.kind === "submenu") {
      const hit = findMenuItem(item.items, id, reachable && item.enabled !== false);
      if (hit) return hit;
    }
  }
  return undefined;
}

function walk(node: SerializedNode, visit: (node: SerializedNode) => boolean): SerializedNode | undefined {
  if (visit(node)) return node;
  for (const child of node.children ?? []) {
    const hit = walk(child, visit);
    if (hit) return hit;
  }
  return undefined;
}

/** 装上宿主替身。必须在 SDK 第一次调宿主之前调用。 */
export function createTestHost(options: TestHostOptions = {}): TestHost {
  const commits: SerializedNode[] = [];
  const surfaces: string[] = [];
  const menuBarModels: MenuBarModel[] = [];
  const orbModels: OrbMeterModel[] = [];
  const invocations: InvokeRequest[] = [];
  const logs: { level: string; message: string; data: unknown }[] = [];
  let inflight: Promise<unknown>[] = [];
  let callCounter = 1;
  const serviceWaiters = new Map<
    number,
    { resolve: (outcome: ServiceOutcome) => void; progress: unknown[]; point: ServicePoint; method: ServiceCall["method"]; request: unknown }
  >();
  // 替身自己接住的隐式能力：给了同名的桩就用桩（演拒绝）。
  const asyncStubs: Record<string, AsyncStub> = {
    "menuBar.update": () => null,
    "orb.update": () => null,
    ...(options.async ?? {}),
  };
  const syncStubs: Record<string, SyncStub> = {
    "host.info": () => options.hostInfo ?? { version: "0.0.0-test", channel: "development" },
    "host.environment": () =>
      options.environment ?? { reduceMotion: false, reduceTransparency: false, increaseContrast: false, locale: "zh-Hans-CN" },
    ...(options.sync ?? {}),
  };

  const dispatchToRuntime = (event: HostEvent) => {
    const runtime = globalThis.__jarvisRuntime;
    if (!runtime) throw new Error("SDK 还没注册 __jarvisRuntime：先 defineExtension() 或调一次能力。");
    runtime.dispatch(JSON.stringify(event));
  };

  const host: TestHost = {
    commits,
    surfaces,
    invocations,
    logs,
    get latest() {
      return commits[commits.length - 1];
    },
    get latestSurface() {
      return surfaces[surfaces.length - 1];
    },
    menuBarModels,
    get latestMenuBar() {
      return menuBarModels[menuBarModels.length - 1];
    },
    menuItem(id) {
      const latest = menuBarModels[menuBarModels.length - 1];
      return latest ? findMenuItem(latest.items, id)?.item : undefined;
    },
    orbModels,
    get latestOrb() {
      return orbModels.length === 0 ? undefined : orbModels[orbModels.length - 1];
    },
    async menuBarEvent(event, eventOptions = {}) {
      const granted = eventOptions.granted ?? [];
      const preferences = eventOptions.preferences ?? {};
      if (event === "select") {
        const itemId = eventOptions.itemId;
        if (itemId === undefined) throw new Error("menuBarEvent(\"select\") 要带 itemId。");
        const latest = eventOptions.statusItem === undefined ? menuBarModels[menuBarModels.length - 1] : host.statusItem(eventOptions.statusItem);
        const hit = latest ? findMenuItem(latest.items, itemId) : undefined;
        if (!hit) throw new Error(`最新一份菜单栏模型里没有「${itemId}」这一项。`);
        if (!hit.reachable) throw new Error(`菜单项「${itemId}」被禁用了（它或它所在的子菜单 enabled: false），用户点不到。`);
        const statusItem = eventOptions.statusItem;
        dispatchToRuntime({ type: "menuBar", menuBar: statusItem === undefined ? { event, itemId, granted, preferences } : { event, itemId, statusItem, granted, preferences } });
      } else if (event === "press") {
        const statusItem = eventOptions.statusItem;
        if (statusItem === undefined) throw new Error("menuBarEvent(\"press\") 要带 statusItem。");
        if (host.statusItem(statusItem)?.primaryClick !== "event") {
          throw new Error(`状态项「${statusItem}」的最新模型不是 primaryClick: "event"：宿主不会为它发 press。`);
        }
        dispatchToRuntime({ type: "menuBar", menuBar: { event, statusItem, modifiers: eventOptions.modifiers ?? [], granted, preferences } });
      } else if (event === "open") {
        const statusItem = eventOptions.statusItem;
        dispatchToRuntime({ type: "menuBar", menuBar: statusItem === undefined ? { event, granted, preferences } : { event, statusItem, granted, preferences } });
      } else {
        dispatchToRuntime({ type: "menuBar", menuBar: { event, granted, preferences } });
      }
      await host.settle();
    },
    statusItem(id) {
      return [...menuBarModels].reverse().find((model) => (model.statusItem ?? "main") === id);
    },
    subscriptionToken(namespace, method = "observe") {
      const request = [...invocations].reverse().find((entry) => entry.namespace === namespace && entry.method === method);
      return (request?.params as { token?: string } | undefined)?.token;
    },
    get nextCallId() {
      return callCounter;
    },
    dispatch: dispatchToRuntime,
    emit(token, payload) {
      dispatchToRuntime({ type: "subscription", token, payload });
    },
    callService(request) {
      const callId = callCounter++;
      const point = request.point ?? "junkClean.engine";
      return new Promise<ServiceOutcome>((resolve) => {
        serviceWaiters.set(callId, { resolve, progress: [], point, method: request.method, request: request.request });
        dispatchToRuntime({
          type: "service",
          call: {
            callId,
            point,
            service: request.service,
            method: request.method,
            params: {
              preferences: request.preferences ?? {},
              granted: request.granted ?? [],
              ...(request.actionId !== undefined ? { actionId: request.actionId } : {}),
              ...(request.request !== undefined ? { request: request.request } : {}),
            },
          },
        });
      });
    },
    cancelService(callId) {
      dispatchToRuntime({ type: "serviceCancel", callId });
    },
    serviceHandles() {
      const files = new Map<string, { callId: number; file: FileActionFile }>();
      const directories = new Map<string, { callId: number; writable: boolean }>();
      for (const [callId, waiter] of serviceWaiters) {
        const request = (waiter.request ?? {}) as { files?: unknown; directory?: unknown };
        const issuesFiles =
          (waiter.point === "files.actions" && waiter.method === "run") || (waiter.point === "files.details" && waiter.method === "inspect");
        if (issuesFiles && Array.isArray(request.files)) {
          for (const file of request.files as FileActionFile[]) {
            if (typeof file?.file === "string") files.set(file.file, { callId, file });
          }
        }
        if (typeof request.directory === "string") {
          if (waiter.point === "files.actions" && waiter.method === "run") directories.set(request.directory, { callId, writable: true });
          if (waiter.point === "code.format" && waiter.method === "format") directories.set(request.directory, { callId, writable: false });
        }
      }
      return { files, directories };
    },
    async settle() {
      // 在途调用会触发新的调用与提交，循环到没有新东西为止。SDK 里的合并提交与扩展的
      // `await` 续体都是微任务，因此每轮多让几拍微任务就够了。
      const drain = async () => {
        for (let i = 0; i < 16; i += 1) await Promise.resolve();
      };
      while (inflight.length) {
        const batch = inflight;
        inflight = [];
        await Promise.all(batch);
        await drain();
      }
      await drain();
    },
    find(predicate) {
      const latest = commits[commits.length - 1];
      return latest ? walk(latest, predicate) : undefined;
    },
    async fire(node, event, payload = {}) {
      const handler = node.on?.[event];
      if (!handler) throw new Error(`节点 ${node.kind}${node.key ? `#${node.key}` : ""} 上没有 ${event} 事件。`);
      dispatchToRuntime({ type: "ui", handler, payload });
      await host.settle();
    },
    uninstall() {
      globalThis.__jarvisHost = undefined;
    },
  };

  globalThis.__jarvisHost = {
    invoke(requestJSON) {
      const request = JSON.parse(requestJSON) as InvokeRequest;
      const key = `${request.namespace}.${request.method}`;
      // 服务调用的两个回话由替身自己接住：它们是线缆的一部分，不是能力。
      if (key === "service.progress" || key === "service.resolve") {
        const params = request.params as { callId: number; progress?: unknown; result?: InvokeResult };
        const waiter = serviceWaiters.get(params.callId);
        if (waiter && key === "service.progress") waiter.progress.push(params.progress);
        if (waiter && key === "service.resolve" && params.result) {
          serviceWaiters.delete(params.callId);
          waiter.resolve({ result: params.result, progress: waiter.progress });
        }
        const done = Promise.resolve().then(() => dispatchToRuntime({ type: "settle", id: request.id, result: { ok: true, value: null } }));
        inflight.push(done);
        return;
      }
      invocations.push(request);
      const stub = asyncStubs[key];
      const run = (async (): Promise<InvokeResult> => {
        if (!stub) return { ok: false, error: { code: "capability.unknown", message: `测试替身没有桩：${key}` } };
        try {
          const value = await stub(request.params, host);
          // 宿主只画收下了的那份模型：被拒的不进 menuBarModels。
          if (key === "menuBar.update") menuBarModels.push(request.params as MenuBarModel);
          if (key === "orb.update") orbModels.push(request.params as OrbMeterModel);
          return { ok: true, value };
        } catch (error) {
          if (isErrorShape(error)) return { ok: false, error };
          return { ok: false, error: { code: "host.failure", message: error instanceof Error ? error.message : String(error) } };
        }
      })().then((result) => dispatchToRuntime({ type: "settle", id: request.id, result }));
      inflight.push(run);
    },
    commit(commitJSON) {
      const request = JSON.parse(commitJSON) as CommitRequest;
      commits.push(request.root);
      surfaces.push(request.surface);
    },
    log(level, message, dataJSON) {
      logs.push({ level, message, data: dataJSON === null ? undefined : JSON.parse(dataJSON) });
    },
    invokeSync(requestJSON) {
      const request = JSON.parse(requestJSON) as InvokeRequest;
      const key = `${request.namespace}.${request.method}`;
      const stub = syncStubs[key];
      if (!stub) return JSON.stringify({ ok: false, error: { code: "capability.unknown", message: `测试替身没有同步桩：${key}` } });
      try {
        return JSON.stringify({ ok: true, value: stub(request.params) });
      } catch (error) {
        return JSON.stringify({ ok: false, error: isErrorShape(error) ? error : { code: "host.failure", message: String(error) } });
      }
    },
  };

  return host;
}

// ---------------------------------------------------------------------------
// Android 操作域的假手机（SDK 2.4）
// ---------------------------------------------------------------------------

/** 替身那一侧的一台设备。 */
export interface FakeAndroidDevice {
  serial: string;
  /** 省略 = 序列号（与宿主读不出型号时一样）。 */
  name?: string;
  /** 省略 = `device`（连着且允许了调试）。 */
  state?: AndroidDevice["state"];
  /** 装着的应用（含系统应用；`scope: "user"` 时替身按 `system` 滤掉）。 */
  apps?: AndroidApp[];
  /** 包名 → 读安装包得到的东西；省略的字段为 `null`。装着却不在表里的包，应用名、版本、图标都是 `null`。 */
  details?: Record<string, Partial<Omit<AndroidAppDetail, "package">>>;
  /** SDK 2.17：此刻在跑的进程（`android.processes` 原样交回）；省略为一个都没有。 */
  processes?: AndroidProcess[];
}

/** SDK 2.17：替身那一侧的一条日志流。 */
export interface FakeLogStream {
  /** 句柄：`logstream-` + 32 位十六进制。 */
  stream: string;
  serial: string;
  lines: number;
  /** 被 `logStream.close` 关了，或 `endStream()` 演了 adb 退出。 */
  open: boolean;
  /** `endStream()` 演过 adb 退出。 */
  ended: boolean;
  /** 被 `logStream.clear` 清过几次。 */
  clears: number;
}

/** `fakeAndroid()` 收到的一次调用。 */
export interface FakeAndroidCall {
  method:
    | "devices"
    | "apps"
    | "appDetails"
    | "openTool"
    | "processes"
    | "logcat"
    | "logStream.clear"
    | "logStream.close"
    | "logStream.observe"
    | "logStream.unsubscribe";
  params: unknown;
}

/** 一台假手机（其实是一排）。字段都可以在测试之间改，下一次调用读到的就是改过的。 */
export interface FakeAndroid {
  devices: FakeAndroidDevice[];
  /**
   * 交给 `createTestHost({ async })` 的桩：`android.devices` / `android.apps` / `android.appDetails` / `android.openTool`，
   * SDK 2.17 起还有 `android.processes` / `android.logcat` 与 `logStream.clear` / `close` / `observe` / `unsubscribe`。
   */
  readonly stubs: Record<string, AsyncStub>;
  /** SDK 2.17：开过的每一条日志流（含已关的），按先后。 */
  readonly streams: FakeLogStream[];
  /** SDK 2.17：此刻开着的日志流。 */
  readonly openStreams: FakeLogStream[];
  /** SDK 2.17：往订阅这条流的人推一条 `stats`。 */
  streamStats(stream: string, stats: { received: number; retained: number; rate: number }): void;
  /** SDK 2.17：演 adb 退出——这条流不再开着，订阅者收一条 `ended`。 */
  endStream(stream: string, message?: string): void;
  /** 每一次调用（含被拒的），按先后。 */
  readonly calls: FakeAndroidCall[];
  /** `openTool` 成功交出去的。 */
  readonly opened: { tool: AndroidTool; package: string }[];
  /** 下一次（只一次）调用这个方法时以 `error` 拒绝：模拟「未找到 adb」「没有 aapt2」。 */
  failNext(method: FakeAndroidCall["method"], error: JarvisErrorShape): void;
  /**
   * 挂住 `appDetails`：从现在起的调用都等到返回的 `release()` 被调才答。
   * 挂着的时候**别调 `host.settle()`**——它会一直等那几次调用落定。
   */
  holdDetails(): () => void;
  /** 此刻在途的 `appDetails` 个数。 */
  readonly detailsInFlight: number;
  /** 到目前为止同时在途的 `appDetails` 最多有几个。 */
  readonly maxDetailsInFlight: number;
}

const androidTools: readonly AndroidTool[] = ["apkScan", "dataExport"];
const androidScopes: readonly AndroidAppScope[] = ["user", "all"];

/**
 * 装一排假手机。规则照宿主（`docs/06-capabilities.md`「Android 操作域」）：
 *
 * - `apps` / `appDetails`：`serial` 为空 → `invalid.argument`；设备不在或不是 `ready` → `host.failure`；
 * - `apps`：`scope` 省略为 `user`，不认识 → `invalid.argument`；
 * - `appDetails`：`packages` 不是 1…8 个非空字符串 → `invalid.argument`；设备上没装的包 `problem` 写一句，其余照常；
 * - `openTool`：`tool` 只认 `apkScan` / `dataExport`，`package` 不能为空，否则 `invalid.argument`。
 * - `processes`（SDK 2.17）：设备要 ready，原样交回 `processes`；
 * - `logcat`（SDK 2.17）：设备要 ready；`lines` 不是 1000…200000 的整数 → `invalid.argument`；已经开着 4 条 → `rate.limited`；
 * - `logStream.*`（SDK 2.17）：句柄不是它颁的 → `invalid.argument`；`close` 幂等；`clear` 只对开着的流计数。
 *
 * 它不画任何东西、不拉任何安装包；图标句柄由测试自己在 `details` 里给。
 *
 * @param options.devices 一开始连着的设备；省略为一台都没有。
 * @returns 假手机：把 `stubs` 摊进 `createTestHost({ async })`。
 */
export function fakeAndroid(options: { devices?: FakeAndroidDevice[] } = {}): FakeAndroid {
  const calls: FakeAndroidCall[] = [];
  const opened: { tool: AndroidTool; package: string }[] = [];
  const failures = new Map<FakeAndroidCall["method"], JarvisErrorShape>();
  let gate: Promise<void> | null = null;
  let inFlight = 0;
  let maxInFlight = 0;

  const invalid = (message: string): JarvisErrorShape => ({ code: "invalid.argument", message });
  const streams: FakeLogStream[] = [];
  /** 订阅 token → 流的句柄。 */
  const streamObservers = new Map<string, string>();
  let attached: TestHost | null = null;
  let streamCounter = 0;
  const maximumOpenStreams = 4;
  const streamOf = (stream: unknown): FakeLogStream => {
    const found = typeof stream === "string" ? streams.find((candidate) => candidate.stream === stream) : undefined;
    if (!found) throw invalid(`不认识的日志流：${String(stream)}`);
    return found;
  };
  const pushStream = (stream: string, event: LogStreamEvent) => {
    if (!attached) return;
    for (const [token, observed] of streamObservers) if (observed === stream) attached.emit(token, event);
  };
  const record = (method: FakeAndroidCall["method"], params: unknown) => {
    calls.push({ method, params });
    const failure = failures.get(method);
    if (failure) {
      failures.delete(method);
      throw failure;
    }
  };
  const readyDevice = (serial: unknown): FakeAndroidDevice => {
    if (typeof serial !== "string" || serial === "") throw invalid("serial 不能为空");
    const device = fake.devices.find((candidate) => candidate.serial === serial);
    if (!device) throw { code: "host.failure", message: `设备 ${serial} 没有连着` } satisfies JarvisErrorShape;
    const state = device.state ?? "device";
    if (state === "unauthorized") throw { code: "host.failure", message: "手机上还没有允许 USB 调试" } satisfies JarvisErrorShape;
    if (state !== "device") throw { code: "host.failure", message: `设备 ${serial} 此刻读不了（${state}）` } satisfies JarvisErrorShape;
    return device;
  };

  const stubs: Record<string, AsyncStub> = {
    "android.devices": async (params) => {
      record("devices", params);
      return fake.devices.map((device) => {
        const state = device.state ?? "device";
        return { serial: device.serial, name: device.name ?? device.serial, state, ready: state === "device" };
      });
    },
    "android.apps": async (params) => {
      record("apps", params);
      const { serial, scope } = (params ?? {}) as { serial?: unknown; scope?: unknown };
      if (scope !== undefined && !androidScopes.includes(scope as AndroidAppScope)) throw invalid(`不认识的 scope：${String(scope)}`);
      const device = readyDevice(serial);
      const apps = device.apps ?? [];
      return { apps: (scope ?? "user") === "user" ? apps.filter((app) => !app.system) : [...apps] };
    },
    "android.appDetails": async (params) => {
      record("appDetails", params);
      const { serial, packages } = (params ?? {}) as { serial?: unknown; packages?: unknown };
      if (
        !Array.isArray(packages) ||
        packages.length < 1 ||
        packages.length > maximumAndroidAppDetailsPerCall ||
        packages.some((name) => typeof name !== "string" || name === "")
      ) {
        throw invalid(`packages 要 1…${maximumAndroidAppDetailsPerCall} 个包名`);
      }
      const device = readyDevice(serial);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        if (gate) await gate;
        const installed = new Set((device.apps ?? []).map((app) => app.package));
        return (packages as string[]).map((name): AndroidAppDetail => {
          if (!installed.has(name)) return { package: name, label: null, versionName: null, icon: null, problem: "设备上没有这个应用" };
          return { label: null, versionName: null, icon: null, problem: null, ...(device.details?.[name] ?? {}), package: name };
        });
      } finally {
        inFlight -= 1;
      }
    },
    "android.openTool": async (params) => {
      record("openTool", params);
      const { tool, package: name } = (params ?? {}) as { tool?: unknown; package?: unknown };
      if (!androidTools.includes(tool as AndroidTool)) throw invalid(`不认识的工具：${String(tool)}`);
      if (typeof name !== "string" || name === "") throw invalid("package 不能为空");
      opened.push({ tool: tool as AndroidTool, package: name });
      return null;
    },
    "android.processes": async (params) => {
      record("processes", params);
      const { serial } = (params ?? {}) as { serial?: unknown };
      const device = readyDevice(serial);
      return (device.processes ?? []).map((process) => ({ ...process }));
    },
    "android.logcat": async (params) => {
      record("logcat", params);
      const { serial, lines } = (params ?? {}) as { serial?: unknown; lines?: unknown };
      if (typeof lines !== "number" || !Number.isInteger(lines) || lines < minimumLogcatLines || lines > maximumLogcatLines) {
        throw invalid(`lines 要 ${minimumLogcatLines}…${maximumLogcatLines} 的整数`);
      }
      const device = readyDevice(serial);
      if (streams.filter((candidate) => candidate.open).length >= maximumOpenStreams) {
        throw { code: "rate.limited", message: `一个会话同时至多开 ${maximumOpenStreams} 条日志流` } satisfies JarvisErrorShape;
      }
      streamCounter += 1;
      const stream = `logstream-${streamCounter.toString(16).padStart(32, "0")}`;
      streams.push({ stream, serial: device.serial, lines, open: true, ended: false, clears: 0 });
      return { stream, format: "logcat-threadtime" };
    },
    "logStream.clear": async (params) => {
      record("logStream.clear", params);
      const found = streamOf((params as { stream?: unknown } | undefined)?.stream);
      if (found.open) found.clears += 1;
      return null;
    },
    "logStream.close": async (params) => {
      record("logStream.close", params);
      streamOf((params as { stream?: unknown } | undefined)?.stream).open = false;
      return null;
    },
    "logStream.observe": async (params, host) => {
      record("logStream.observe", params);
      const { stream, token } = (params ?? {}) as { stream?: unknown; token?: unknown };
      const found = streamOf(stream);
      if (typeof token !== "string" || token === "") throw invalid("token 不能为空");
      attached = host;
      streamObservers.set(token, found.stream);
      return null;
    },
    "logStream.unsubscribe": async (params) => {
      record("logStream.unsubscribe", params);
      const { token } = (params ?? {}) as { token?: unknown };
      if (typeof token === "string") streamObservers.delete(token);
      return null;
    },
  };

  const fake: FakeAndroid = {
    devices: options.devices ?? [],
    stubs,
    calls,
    opened,
    streams,
    get openStreams() {
      return streams.filter((candidate) => candidate.open);
    },
    streamStats(stream, stats) {
      streamOf(stream);
      pushStream(stream, { kind: "stats", ...stats });
    },
    endStream(stream, message = "adb 退出了：设备可能被拔掉了") {
      const found = streamOf(stream);
      found.open = false;
      found.ended = true;
      pushStream(stream, { kind: "ended", message });
    },
    failNext(method, error) {
      failures.set(method, error);
    },
    holdDetails() {
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      gate = held;
      return () => {
        if (gate === held) gate = null;
        release();
      };
    },
    get detailsInFlight() {
      return inFlight;
    },
    get maxDetailsInFlight() {
      return maxInFlight;
    },
  };
  return fake;
}

// ---------------------------------------------------------------------------
// 常驻进程与系统代理的替身（SDK 2.9）
// ---------------------------------------------------------------------------

/** 替身那一侧的一个常驻进程（manifest `process.daemons[]` 的一项）。 */
export interface FakeDaemonDeclaration {
  /** manifest `process.daemons[].id`。 */
  id: string;
  /**
   * 宿主此刻定位到的可执行文件路径；**空串 = 没装**（`status` 答空串、`start` 以 `host.failure` 拒绝）。
   * 省略 = `/opt/homebrew/bin/<id>`。可以在测试之间改（演「在终端里装好了」）。
   */
  located?: string;
  /** manifest 声明了 `config`：`start` 必须带配置正文，没声明却带了同样拒绝。 */
  config?: boolean;
  /** SDK 2.10：manifest 声明了 `reload: "SIGHUP"`。没声明时 `daemon.reload` 以 `capability.undeclared` 拒绝。 */
  reload?: boolean;
}

/** `fakeDaemons()` 认的方法（线缆上的 `namespace.method`）。 */
export type FakeDaemonMethod =
  | "daemon.start"
  | "daemon.stop"
  | "daemon.status"
  | "daemon.logs"
  | "daemon.request"
  | "daemon.observe"
  | "daemon.unsubscribe"
  | "daemon.reload"
  | "systemProxy.status"
  | "systemProxy.enable"
  | "systemProxy.disable"
  | "tunnel.status"
  | "tunnel.start"
  | "tunnel.reload"
  | "tunnel.stop"
  | "tunnel.logs"
  | "tunnel.request"
  | "tunnel.observe"
  | "tunnel.unsubscribe";

/** `fakeDaemons()` 收到的一次调用。 */
export interface FakeDaemonCall {
  method: FakeDaemonMethod;
  params: unknown;
}

/** 常驻进程与系统代理的替身。字段都可以在测试之间改，下一次调用读到的就是改过的。 */
export interface FakeDaemons {
  /** 声明过的常驻进程。 */
  daemons: FakeDaemonDeclaration[];
  /** 交给 `createTestHost({ async })` 的桩：`daemon.*` 八个、`systemProxy.*` 三个与 `tunnel.*` 八个（SDK 2.10）。 */
  readonly stubs: Record<string, AsyncStub>;
  /** 每一次调用（含被拒的），按先后。 */
  readonly calls: FakeDaemonCall[];
  /** 每个 id 最近一次**起来了的** `start`（或 2.10 的 `reload`）交来的配置正文（没带为 `undefined`）：断言生成的配置就看它。 */
  readonly configs: Record<string, string | undefined>;
  /** SDK 2.10：每个 id 被 `daemon.reload` 过几次。 */
  readonly reloads: Record<string, number>;
  /** 每一次放行到控制口的 `daemon.request` 与 `tunnel.request`（被拒的不在这里；TUN 的没有 `id`）。 */
  readonly requests: (DaemonRequest | TunnelRequest)[];
  /** 控制口的应答（常驻进程与 TUN 内核共用）。省略时一律 `404`、空正文。 */
  respond: (request: DaemonRequest | TunnelRequest) => DaemonResponse | Promise<DaemonResponse>;
  /** 一个常驻进程此刻的状态（与 `daemon.status` 不带 `executable` 时答的一样）。 */
  status(id: string): DaemonStatus;
  /** 它此刻有几个订阅者。 */
  observers(id: string): number;
  /** 进程打了几行输出：记进日志（至多 500 行），推给订阅者一条 `output`。 */
  output(id: string, lines: string[]): void;
  /**
   * 进程自己死了（`kill -9`、配置热加载失败）：状态 `exited`，推给订阅者一条 `expected: false` 的 `exit`（带最后 20 行），
   * 这个扩展再没有在跑的常驻进程时，照宿主兜底把它接管着的系统代理还原。
   */
  crash(id: string, exit?: { exitCode?: number; signal?: number; lines?: string[] }): void;
  /**
   * 下一次调用这个方法时以 `error` 拒绝：演「1 秒内就退出了」这种启动失败。`times`（SDK 2.10，默认 1）连着拒几次——
   * 扩展遇到端口冲突会先停自己的内核再试一次，演「真被别的程序占着」要连拒两次。
   */
  failNext(method: FakeDaemonMethod, error: JarvisErrorShape, times?: number): void;
  /** 系统代理此刻的状态（与 `systemProxy.status` 答的一样）。 */
  readonly systemProxy: SystemProxyStatus;
  /** 让系统代理被别的工具拦着（Surge 增强模式）；`null` 撤掉。拦着时 `enable` 不写、返回带 `blocker` 的状态。 */
  blockSystemProxy(blocker: SystemProxyBlocker | null): void;
  /** 让另一个扩展接管着系统代理（`enable` 以 `host.failure` 拒绝并写明是谁）；`null` 放手。 */
  claimSystemProxy(otherName: string | null): void;
  /**
   * SDK 2.10：TUN 那一侧可以改的东西。`located` 是用户那份 sing-box（空串 = 没装）；`helper` 是网络助手此刻的样子；
   * `matchesInstalled` 是用户那份与 root 目录里的副本是不是同一版。`start` 遇到没装 / 版本不对 / 副本不对时替身演「当场装好」
   * （`installs` 加一，`helper` 变 `ready`、`matchesInstalled` 变真），除非 `cancelNextInstall()` 过。
   */
  readonly tunnel: { located: string; helper: TunnelHelperState; matchesInstalled: boolean; kernelVersion: string };
  /** TUN 内核此刻的状态（与 `tunnel.status` 不带 `executable` 时答的一样）。 */
  tunnelStatus(): TunnelStatus;
  /** 最近一次起来了的 `tunnel.start` / `tunnel.reload` 的配置正文。 */
  readonly tunnelConfig: string | undefined;
  /** 最近一次起来了的 `tunnel.start` 的入参（配置之外的那几项断言看它）。 */
  readonly tunnelStart: TunnelStartRequest | undefined;
  /** 替身演了几次安装（每次 = 用户输了一次管理员密码）。 */
  readonly installs: number;
  /** `tunnel.reload` 了几次。 */
  readonly tunnelReloads: number;
  /** 下一次需要安装时用户取消了管理员授权：`tunnel.start` 以 `permission.denied` 拒绝，什么都没装。 */
  cancelNextInstall(): void;
  /** 让主网卡被别的 utun 占着（Surge 增强模式）；`null` 撤掉。占着时 `tunnel.start` 不启动、返回带 `blocker` 的 `stopped`。 */
  blockTunnel(blocker: TunnelBlocker | null): void;
  /** TUN 内核打了几行输出。 */
  tunnelOutput(lines: string[]): void;
  /** TUN 内核自己死了：状态 `exited`、推一条 `expected: false` 的 `exit`，再没有在跑的内核时照宿主兜底还原系统代理。 */
  crashTunnel(exit?: { exitCode?: number; signal?: number; lines?: string[] }): void;
}

/** 替身里一个常驻进程的运行状态。 */
interface FakeDaemonRun {
  state: DaemonStatus["state"];
  pid?: number;
  startedAt?: number;
  exitCode?: number;
  signal?: number;
  controlPort?: number;
  executable?: string;
  logs: string[];
}

const daemonRequestMethods = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const daemonRequestHeaders = ["Authorization", "Content-Type", "Accept"];
/** 与 bridge schema `$defs.daemonRequest.path` 同一条：以 / 开头，不含 //、反斜杠、# 与空白。 */
const daemonRequestPath = /^(?!.*\/\/)\/[^\s#\\]*$/;
const maximumDaemonLogLines = 500;
const daemonExitTailLines = 20;
/** 与 bridge schema `$defs.cidr` 同一条。 */
const cidrPattern = /^([0-9]{1,3}(\.[0-9]{1,3}){3}\/[0-9]{1,2}|[0-9A-Fa-f:]+\/[0-9]{1,3})$/;
/** 宿主网络助手的配置守卫里认的顶层键（jarvis-mac T-4）。 */
const tunnelTopLevelKeys = ["log", "dns", "ntp", "inbounds", "outbounds", "route", "experimental", "http_clients"];

/**
 * 替身那一份 TUN 配置守卫：照宿主网络助手那张表演最常见的几条（真守卫在 root 那一侧，见 jarvis-mac T-4）。
 * 返回第一条违规的说明；通过为 `null`。
 */
function tunnelGuardViolation(config: unknown, controlPort: number): string | null {
  if (typeof config !== "object" || config === null || Array.isArray(config)) return "配置要是一个 JSON 对象";
  const root = config as Record<string, unknown>;
  for (const key of Object.keys(root)) if (!tunnelTopLevelKeys.includes(key)) return `顶层键「${key}」不允许`;
  const log = root.log as Record<string, unknown> | undefined;
  if (log && "output" in log) return "log.output 不允许：TUN 模式下 sing-box 以管理员身份运行，不能把日志写到任意路径";
  const visit = (value: unknown, path: string, inTransport: boolean): string | null => {
    if (Array.isArray(value)) {
      for (const [index, item] of value.entries()) {
        const hit = visit(item, `${path}[${index}]`, inTransport);
        if (hit) return hit;
      }
      return null;
    }
    if (typeof value !== "object" || value === null) return null;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const here = path ? `${path}.${key}` : key;
      if (key.endsWith("_path") || key === "data_directory" || key === "acme") return `${here} 不允许：以管理员身份读写任意文件`;
      if (key === "path" && !(inTransport && typeof child === "string" && child.startsWith("/"))) return `${here} 不允许：只有 transport 里的 URL 路径可以叫 path`;
      const hit = visit(child, here, key === "transport");
      if (hit) return hit;
    }
    return null;
  };
  const deep = visit(root, "", false);
  if (deep) return deep;
  for (const [index, inbound] of ((root.inbounds as Record<string, unknown>[] | undefined) ?? []).entries()) {
    if (!["mixed", "http", "socks"].includes(String(inbound.type))) return `inbounds[${index}] 的 type「${String(inbound.type)}」不允许：TUN 段由宿主填`;
    if (!["127.0.0.1", "::1"].includes(String(inbound.listen))) return `inbounds[${index}] 只能监听回环地址`;
    if ("set_system_proxy" in inbound) return `inbounds[${index}].set_system_proxy 不允许：系统代理归 system.proxy`;
  }
  for (const [index, set] of ((((root.route as Record<string, unknown> | undefined)?.rule_set) as Record<string, unknown>[] | undefined) ?? []).entries()) {
    if (set.type === "local") return `route.rule_set[${index}] 不能是 local`;
  }
  const experimental = (root.experimental ?? {}) as Record<string, unknown>;
  if ("v2ray_api" in experimental) return "experimental.v2ray_api 不允许";
  const clash = experimental.clash_api as Record<string, unknown> | undefined;
  if (clash && Object.keys(clash).some((key) => key.startsWith("external_ui"))) return "experimental.clash_api.external_ui 不允许";
  if (clash?.external_controller !== `127.0.0.1:${controlPort}`) return `experimental.clash_api.external_controller 必须是 127.0.0.1:${controlPort}`;
  return null;
}

/**
 * 装一套常驻进程与系统代理的替身。规则照宿主（`docs/06-capabilities.md`「常驻进程」「系统代理」，jarvis-mac
 * `specs/20261028-091917-proxy-extension-menubar-daemon` P-3 / P-4 / P-6）：
 *
 * - `daemon.*`：没声明的 id → `capability.undeclared`；`start` 已在跑 → `host.failure`；没装（`located` 为空串、也没给路径）→ `host.failure`；
 *   `config` 该带没带、不该带带了，控制口不在 1024–65535 → `invalid.argument`；
 * - `daemon.request`：没在跑、启动时没报控制口 → `host.failure`；方法、路径、请求头、超时不合规矩 → `invalid.argument`；放行的交给 `respond`；
 * - `daemon.stop`：幂等；在跑的停下并推一条 `expected: true` 的 `exit`；
 * - `systemProxy.enable`：端口越界、例外超过 64 条或带空白 → `invalid.argument`；这个扩展没有在跑的常驻进程、别的扩展接管着 → `host.failure`；
 *   被拦着时什么都不写，返回带 `blocker` 的状态；
 * - 兜底还原：这个扩展的常驻进程全部停下或死掉时，它接管着的系统代理回到没人接管。
 *
 * 它不起任何进程、不碰这台机器的系统代理。
 *
 * @param options.daemons 声明过的常驻进程；省略为一个都没有。
 * @returns 替身：把 `stubs` 摊进 `createTestHost({ async })`。
 */
export function fakeDaemons(options: { daemons?: FakeDaemonDeclaration[] } = {}): FakeDaemons {
  const calls: FakeDaemonCall[] = [];
  const configs: Record<string, string | undefined> = {};
  const requests: (DaemonRequest | TunnelRequest)[] = [];
  const failures = new Map<FakeDaemonMethod, { error: JarvisErrorShape; remaining: number }>();
  const runs = new Map<string, FakeDaemonRun>();
  /** token → 订阅的是哪一个进程。 */
  const observers = new Map<string, string>();
  let attached: TestHost | null = null;
  let nextPid = 4242;
  const proxy: { owner: SystemProxyStatus["owner"]; port?: number; otherName?: string; blocker?: SystemProxyBlocker } = { owner: "none" };
  const reloads: Record<string, number> = {};
  const tunnelSide = { located: "/opt/homebrew/bin/sing-box", helper: "notInstalled" as TunnelHelperState, matchesInstalled: false, kernelVersion: "1.14.4" };
  const tunnelRun: FakeDaemonRun = { state: "stopped", logs: [] };
  const tunnelObservers = new Set<string>();
  let tunnelConfig: string | undefined;
  let tunnelStart: TunnelStartRequest | undefined;
  let tunnelBlocker: TunnelBlocker | undefined;
  let installs = 0;
  let tunnelReloads = 0;
  let cancelInstall = false;

  const invalid = (message: string): JarvisErrorShape => ({ code: "invalid.argument", message });
  const failure = (message: string): JarvisErrorShape => ({ code: "host.failure", message });
  const record = (method: FakeDaemonMethod, params: unknown) => {
    calls.push({ method, params });
    const pending = failures.get(method);
    if (pending) {
      if (pending.remaining <= 1) failures.delete(method);
      else pending.remaining -= 1;
      throw pending.error;
    }
  };
  const declaration = (id: unknown): FakeDaemonDeclaration => {
    const found = fake.daemons.find((candidate) => candidate.id === id);
    if (!found) throw { code: "capability.undeclared", message: `manifest 没有声明常驻进程「${String(id)}」` } satisfies JarvisErrorShape;
    return found;
  };
  const located = (decl: FakeDaemonDeclaration) => decl.located ?? `/opt/homebrew/bin/${decl.id}`;
  const run = (id: string): FakeDaemonRun => {
    let current = runs.get(id);
    if (!current) {
      current = { state: "stopped", logs: [] };
      runs.set(id, current);
    }
    return current;
  };
  const statusOf = (decl: FakeDaemonDeclaration, executable?: string): DaemonStatus => {
    const current = run(decl.id);
    const status: DaemonStatus = {
      id: decl.id,
      state: current.state,
      executable: current.state === "running" ? (current.executable ?? "") : (executable ?? located(decl)),
    };
    if (current.pid !== undefined) status.pid = current.pid;
    if (current.startedAt !== undefined) status.startedAt = current.startedAt;
    if (current.exitCode !== undefined) status.exitCode = current.exitCode;
    if (current.signal !== undefined) status.signal = current.signal;
    if (current.controlPort !== undefined) status.controlPort = current.controlPort;
    return status;
  };
  const appendLogs = (current: FakeDaemonRun, lines: string[]) => {
    current.logs.push(...lines);
    if (current.logs.length > maximumDaemonLogLines) current.logs.splice(0, current.logs.length - maximumDaemonLogLines);
  };
  const push = (id: string, event: DaemonEvent) => {
    if (!attached) return;
    for (const [token, observed] of observers) if (observed === id) attached.emit(token, event);
  };
  const proxyStatus = (): SystemProxyStatus => {
    const status: SystemProxyStatus = { owner: proxy.owner, effective: proxy.owner === "self" && !proxy.blocker };
    if (proxy.owner === "self" && proxy.port !== undefined) status.port = proxy.port;
    if (proxy.owner === "other" && proxy.otherName !== undefined) status.otherName = proxy.otherName;
    if (proxy.blocker) {
      status.current = proxy.blocker.address;
      status.blocker = { ...proxy.blocker };
    } else if (proxy.owner === "self" && proxy.port !== undefined) {
      status.current = `127.0.0.1:${proxy.port}`;
    }
    return status;
  };
  /** 这个扩展此刻有没有在跑的内核：常驻进程或（2.10）TUN 内核。 */
  const anyKernelRunning = () => tunnelRun.state === "running" || [...runs.values()].some((current) => current.state === "running");
  const tunnelStatusOf = (executable?: string): TunnelStatus => {
    const status: TunnelStatus = {
      state: tunnelRun.state,
      helper: { state: tunnelSide.helper },
      kernel: { executable: executable ?? tunnelSide.located, matchesInstalled: tunnelSide.matchesInstalled },
    };
    if (tunnelSide.helper === "ready") {
      status.helper.version = "1";
      status.helper.kernelVersion = tunnelSide.kernelVersion;
    }
    if (tunnelRun.pid !== undefined) status.pid = tunnelRun.pid;
    if (tunnelRun.startedAt !== undefined) status.startedAt = tunnelRun.startedAt;
    if (tunnelRun.exitCode !== undefined) status.exitCode = tunnelRun.exitCode;
    if (tunnelRun.signal !== undefined) status.signal = tunnelRun.signal;
    if (tunnelRun.controlPort !== undefined) status.controlPort = tunnelRun.controlPort;
    if (tunnelBlocker) status.blocker = { ...tunnelBlocker };
    return status;
  };
  const pushTunnel = (event: DaemonEvent) => {
    if (!attached) return;
    for (const token of tunnelObservers) attached.emit(token, event);
  };
  /** 守卫：正文要是 JSON，再过替身那一份表。 */
  const guard = (config: unknown, controlPort: number) => {
    if (typeof config !== "string" || config.length < 2) throw invalid("config 要是非空的配置正文");
    let parsed: unknown;
    try {
      parsed = JSON.parse(config);
    } catch {
      throw invalid("config 不是合法的 JSON");
    }
    const violation = tunnelGuardViolation(parsed, controlPort);
    if (violation) throw invalid(violation);
  };
  /** 宿主兜底：主人的常驻进程（与 TUN 内核）全部停下或死掉，系统代理还原。 */
  const restoreIfOrphaned = () => {
    if (proxy.owner !== "self") return;
    if (anyKernelRunning()) return;
    proxy.owner = "none";
    delete proxy.port;
  };
  const isPort = (value: unknown) => Number.isInteger(value) && (value as number) >= 1024 && (value as number) <= 65535;
  /** 换到一个新状态：清掉上一段的运行期字段与退出方式；停下或死掉时把这一次的退出方式留给 status 读。 */
  const settleExit = (current: FakeDaemonRun, exit: { exitCode?: number; signal?: number }, state: DaemonStatus["state"]) => {
    current.state = state;
    delete current.pid;
    delete current.startedAt;
    delete current.controlPort;
    delete current.executable;
    delete current.exitCode;
    delete current.signal;
    if (exit.exitCode !== undefined) current.exitCode = exit.exitCode;
    if (exit.signal !== undefined) current.signal = exit.signal;
  };

  const stubs: Record<string, AsyncStub> = {
    "daemon.start": async (params) => {
      record("daemon.start", params);
      const { id, config, executable, controlPort } = (params ?? {}) as { id?: unknown; config?: unknown; executable?: unknown; controlPort?: unknown };
      const decl = declaration(id);
      const current = run(decl.id);
      if (current.state === "running") throw failure(`常驻进程「${decl.id}」已经在运行，先 stop`);
      if (decl.config && typeof config !== "string") throw invalid(`常驻进程「${decl.id}」声明了 config，start 必须带配置正文`);
      if (!decl.config && config !== undefined) throw invalid(`常驻进程「${decl.id}」没有声明 config，不收配置正文`);
      if (controlPort !== undefined && !isPort(controlPort)) throw invalid("controlPort 必须是 1024–65535 的整数");
      if (executable !== undefined && (typeof executable !== "string" || executable === "")) throw invalid("executable 必须是非空路径");
      const path = (executable as string | undefined) ?? located(decl);
      if (path === "") throw failure(`找不到常驻进程「${decl.id}」的可执行文件`);
      settleExit(current, {}, "running");
      current.pid = nextPid++;
      current.startedAt = Date.now();
      current.executable = path;
      if (controlPort !== undefined) current.controlPort = controlPort as number;
      current.logs = [];
      configs[decl.id] = config as string | undefined;
      return statusOf(decl);
    },
    "daemon.stop": async (params) => {
      record("daemon.stop", params);
      const decl = declaration((params as { id?: unknown } | undefined)?.id);
      const current = run(decl.id);
      if (current.state === "running") {
        settleExit(current, { exitCode: 0 }, "stopped");
        push(decl.id, { kind: "exit", expected: true, exitCode: 0, lines: current.logs.slice(-daemonExitTailLines) });
        restoreIfOrphaned();
      }
      return statusOf(decl);
    },
    "daemon.status": async (params) => {
      record("daemon.status", params);
      const { id, executable } = (params ?? {}) as { id?: unknown; executable?: unknown };
      return statusOf(declaration(id), typeof executable === "string" ? executable : undefined);
    },
    "daemon.logs": async (params) => {
      record("daemon.logs", params);
      return [...run(declaration((params as { id?: unknown } | undefined)?.id).id).logs];
    },
    "daemon.request": async (params) => {
      record("daemon.request", params);
      const request = (params ?? {}) as DaemonRequest;
      const decl = declaration(request.id);
      if (!daemonRequestMethods.includes(request.method)) throw invalid(`不认识的方法：${String(request.method)}`);
      if (typeof request.path !== "string" || !daemonRequestPath.test(request.path)) throw invalid(`路径不合规矩：${String(request.path)}`);
      for (const name of Object.keys(request.headers ?? {})) {
        if (!daemonRequestHeaders.includes(name)) throw invalid(`请求头「${name}」不放行：只认 ${daemonRequestHeaders.join(" / ")}`);
      }
      if (request.timeout !== undefined && (!Number.isInteger(request.timeout) || request.timeout < 1 || request.timeout > 30)) {
        throw invalid("timeout 是 1–30 秒的整数");
      }
      const current = run(decl.id);
      if (current.state !== "running") throw failure(`常驻进程「${decl.id}」没有在运行`);
      if (current.controlPort === undefined) throw failure(`常驻进程「${decl.id}」启动时没有报控制口`);
      requests.push(request);
      return fake.respond(request);
    },
    "daemon.observe": async (params, host) => {
      record("daemon.observe", params);
      const { id, token } = (params ?? {}) as { id?: unknown; token?: unknown };
      const decl = declaration(id);
      if (typeof token !== "string" || token === "") throw invalid("token 不能为空");
      attached = host;
      observers.set(token, decl.id);
      return null;
    },
    "daemon.unsubscribe": async (params) => {
      record("daemon.unsubscribe", params);
      const { token } = (params ?? {}) as { token?: unknown };
      if (typeof token === "string") observers.delete(token);
      return null;
    },
    "systemProxy.status": async (params) => {
      record("systemProxy.status", params);
      return proxyStatus();
    },
    "systemProxy.enable": async (params) => {
      record("systemProxy.enable", params);
      const { port, bypass } = (params ?? {}) as { port?: unknown; bypass?: unknown };
      if (!isPort(port)) throw invalid("port 必须是 1024–65535 的整数");
      if (bypass !== undefined && (!Array.isArray(bypass) || bypass.length > 64 || bypass.some((entry) => typeof entry !== "string" || !/^\S+$/.test(entry)))) {
        throw invalid("bypass 至多 64 条、每条不带空白");
      }
      if (!anyKernelRunning()) {
        throw failure("这个扩展没有在运行的常驻进程或 TUN 内核：系统代理指着一个没人监听的端口，等于整机断网");
      }
      if (proxy.owner === "other") throw failure(`系统代理已由「${proxy.otherName ?? "另一个扩展"}」接管`);
      if (proxy.blocker) return proxyStatus();
      proxy.owner = "self";
      proxy.port = port as number;
      return proxyStatus();
    },
    "systemProxy.disable": async (params) => {
      record("systemProxy.disable", params);
      if (proxy.owner === "self") {
        proxy.owner = "none";
        delete proxy.port;
      }
      return proxyStatus();
    },
    "daemon.reload": async (params) => {
      record("daemon.reload", params);
      const { id, config } = (params ?? {}) as { id?: unknown; config?: unknown };
      const decl = declaration(id);
      if (!decl.reload) throw { code: "capability.undeclared", message: `常驻进程「${decl.id}」没有声明 reload` } satisfies JarvisErrorShape;
      const current = run(decl.id);
      if (current.state !== "running") throw failure(`常驻进程「${decl.id}」没有在运行`);
      if (decl.config && typeof config !== "string") throw invalid(`常驻进程「${decl.id}」声明了 config，reload 必须带配置正文`);
      if (!decl.config && config !== undefined) throw invalid(`常驻进程「${decl.id}」没有声明 config，不收配置正文`);
      configs[decl.id] = config as string | undefined;
      reloads[decl.id] = (reloads[decl.id] ?? 0) + 1;
      return statusOf(decl);
    },
    "tunnel.status": async (params) => {
      record("tunnel.status", params);
      const { executable } = (params ?? {}) as { executable?: unknown };
      return tunnelStatusOf(typeof executable === "string" ? executable : undefined);
    },
    "tunnel.start": async (params) => {
      record("tunnel.start", params);
      const request = (params ?? {}) as TunnelStartRequest;
      if (tunnelRun.state === "running") throw failure("TUN 内核已经在运行，先 stop");
      if (!isPort(request.controlPort)) throw invalid("controlPort 必须是 1024–65535 的整数");
      if (request.excludeRoutes !== undefined) {
        if (!Array.isArray(request.excludeRoutes) || request.excludeRoutes.length > 256) throw invalid("excludeRoutes 至多 256 条");
        for (const route of request.excludeRoutes) if (typeof route !== "string" || !cidrPattern.test(route)) throw invalid(`不是 CIDR：${String(route)}`);
      }
      if (request.stack !== undefined && !["mixed", "system", "gvisor"].includes(request.stack)) throw invalid(`不认识的协议栈：${String(request.stack)}`);
      guard(request.config, request.controlPort);
      const path = request.executable ?? tunnelSide.located;
      if (path === "") throw failure("找不到 sing-box：先装上它");
      if (tunnelBlocker) return tunnelStatusOf();
      if (tunnelSide.helper !== "ready" || !tunnelSide.matchesInstalled) {
        if (cancelInstall) {
          cancelInstall = false;
          throw { code: "permission.denied", message: "没有装上网络助手：管理员授权被取消" } satisfies JarvisErrorShape;
        }
        installs += 1;
        tunnelSide.helper = "ready";
        tunnelSide.matchesInstalled = true;
      }
      settleExit(tunnelRun, {}, "running");
      tunnelRun.pid = nextPid++;
      tunnelRun.startedAt = Date.now();
      tunnelRun.controlPort = request.controlPort;
      tunnelRun.logs = [];
      tunnelConfig = request.config;
      tunnelStart = { ...request };
      return tunnelStatusOf();
    },
    "tunnel.reload": async (params) => {
      record("tunnel.reload", params);
      const { config } = (params ?? {}) as { config?: unknown };
      if (tunnelRun.state !== "running" || tunnelRun.controlPort === undefined) throw failure("TUN 内核没有在运行");
      guard(config, tunnelRun.controlPort);
      tunnelConfig = config as string;
      tunnelReloads += 1;
      return tunnelStatusOf();
    },
    "tunnel.stop": async (params) => {
      record("tunnel.stop", params);
      if (tunnelRun.state === "running") {
        settleExit(tunnelRun, { exitCode: 0 }, "stopped");
        pushTunnel({ kind: "exit", expected: true, exitCode: 0, lines: tunnelRun.logs.slice(-daemonExitTailLines) });
        restoreIfOrphaned();
      }
      return tunnelStatusOf();
    },
    "tunnel.logs": async (params) => {
      record("tunnel.logs", params);
      return [...tunnelRun.logs];
    },
    "tunnel.request": async (params) => {
      record("tunnel.request", params);
      if (typeof params === "object" && params !== null && "id" in params) throw invalid("tunnel.request 不带 id");
      const request = (params ?? {}) as TunnelRequest;
      if (!daemonRequestMethods.includes(request.method)) throw invalid(`不认识的方法：${String(request.method)}`);
      if (typeof request.path !== "string" || !daemonRequestPath.test(request.path)) throw invalid(`路径不合规矩：${String(request.path)}`);
      for (const name of Object.keys(request.headers ?? {})) {
        if (!daemonRequestHeaders.includes(name)) throw invalid(`请求头「${name}」不放行：只认 ${daemonRequestHeaders.join(" / ")}`);
      }
      if (tunnelRun.state !== "running") throw failure("TUN 内核没有在运行");
      requests.push(request);
      return fake.respond(request);
    },
    "tunnel.observe": async (params, host) => {
      record("tunnel.observe", params);
      const { token } = (params ?? {}) as { token?: unknown };
      if (typeof token !== "string" || token === "") throw invalid("token 不能为空");
      attached = host;
      tunnelObservers.add(token);
      return null;
    },
    "tunnel.unsubscribe": async (params) => {
      record("tunnel.unsubscribe", params);
      const { token } = (params ?? {}) as { token?: unknown };
      if (typeof token === "string") tunnelObservers.delete(token);
      return null;
    },
  };

  const fake: FakeDaemons = {
    daemons: options.daemons ?? [],
    stubs,
    calls,
    configs,
    reloads,
    requests,
    respond: () => ({ status: 404, headers: {}, text: "" }),
    status(id) {
      return statusOf(declaration(id));
    },
    observers(id) {
      return [...observers.values()].filter((observed) => observed === id).length;
    },
    output(id, lines) {
      const current = run(declaration(id).id);
      appendLogs(current, lines);
      push(id, { kind: "output", lines: [...lines] });
    },
    crash(id, exit = {}) {
      const current = run(declaration(id).id);
      if (exit.lines) appendLogs(current, exit.lines);
      const how = exit.signal !== undefined ? { signal: exit.signal, ...(exit.exitCode !== undefined ? { exitCode: exit.exitCode } : {}) } : { exitCode: exit.exitCode ?? 1 };
      settleExit(current, how, "exited");
      push(id, { kind: "exit", expected: false, ...how, lines: current.logs.slice(-daemonExitTailLines) });
      restoreIfOrphaned();
    },
    failNext(method, error, times = 1) {
      failures.set(method, { error, remaining: Math.max(1, Math.floor(times)) });
    },
    get systemProxy() {
      return proxyStatus();
    },
    blockSystemProxy(blocker) {
      if (blocker) proxy.blocker = { ...blocker };
      else delete proxy.blocker;
    },
    claimSystemProxy(otherName) {
      if (otherName === null) {
        if (proxy.owner === "other") proxy.owner = "none";
        delete proxy.otherName;
        return;
      }
      proxy.owner = "other";
      proxy.otherName = otherName;
      delete proxy.port;
    },
    tunnel: tunnelSide,
    tunnelStatus() {
      return tunnelStatusOf();
    },
    get tunnelConfig() {
      return tunnelConfig;
    },
    get tunnelStart() {
      return tunnelStart;
    },
    get installs() {
      return installs;
    },
    get tunnelReloads() {
      return tunnelReloads;
    },
    cancelNextInstall() {
      cancelInstall = true;
    },
    blockTunnel(blocker) {
      tunnelBlocker = blocker ? { ...blocker } : undefined;
    },
    tunnelOutput(lines) {
      appendLogs(tunnelRun, lines);
      pushTunnel({ kind: "output", lines: [...lines] });
    },
    crashTunnel(exit = {}) {
      if (exit.lines) appendLogs(tunnelRun, exit.lines);
      const how = exit.signal !== undefined ? { signal: exit.signal, ...(exit.exitCode !== undefined ? { exitCode: exit.exitCode } : {}) } : { exitCode: exit.exitCode ?? 1 };
      settleExit(tunnelRun, how, "exited");
      pushTunnel({ kind: "exit", expected: false, ...how, lines: tunnelRun.logs.slice(-daemonExitTailLines) });
      restoreIfOrphaned();
    },
  };
  return fake;
}

// ---------------------------------------------------------------------------
// 网络的替身（SDK 2.15）
// ---------------------------------------------------------------------------

/**
 * `fakeNet()` 交给 `reply` 的一次请求：已经过了宿主的那几道闸（白名单、HTTPS、方法、句柄）。
 * 宿主追加的 `X-Jarvis-Extension` 不在 `headers` 里——这里只有扩展自己写的。
 */
export interface FakeNetRequest {
  url: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  headers: Record<string, string>;
  body?: string;
  /** `bodyFile` 的句柄与它指的那一项（替身按在途调用颁的句柄查到的）：测试按名字、大小决定回什么。 */
  bodyFile?: { handle: string; file: FileActionFile };
  saveTo?: NetSaveTarget;
}

/** `reply` 的回答。 */
export interface FakeNetReply {
  /** 省略为 200。 */
  status?: number;
  headers?: Record<string, string>;
  /** 响应正文。存成产物时它的 UTF-8 字节数就是写下的字节数，除非另给 `byteCount`。 */
  text?: string;
  /** 存成产物时写下的字节数：演一份二进制响应（图片、压缩包）不必真造那么多字节。 */
  byteCount?: number;
}

/** 落进暂存目录的一份产物（`saveTo` + 2xx）。 */
export interface FakeNetSaved {
  /** 颁那个暂存目录的那一次服务调用。 */
  callId: number;
  directory: string;
  output: string;
  byteCount: number;
  /** 从哪个地址取回来的。 */
  url: string;
}

/** `fakeNet()` 收到的一次 `net.fetch`（含被拦的）：拦下的带 `error`，答了的带 `response`。 */
export interface FakeNetCall {
  params: NetFetchRequest;
  response?: NetResponse;
  error?: JarvisErrorShape;
}

/** 网络的替身。字段都可以在测试之间改，下一次调用读到的就是改过的。 */
export interface FakeNet {
  /** 放行的主机（manifest `network.hosts`）：完全相等、不分大小写，不认后缀。 */
  hosts: string[];
  /**
   * 过了闸的每一次请求都交给它回答。抛一个 `JarvisErrorShape` = 网络那一头失败（宿主的 `host.failure` 「请求失败」）。
   * 省略时一律以 `host.failure` 拒绝并写明「没有给 reply」——测试没想到的请求不该悄悄拿到一个 200。
   */
  reply: (request: FakeNetRequest) => FakeNetReply | Promise<FakeNetReply>;
  /** 交给 `createTestHost({ async })` 的桩：`net.fetch`。 */
  readonly stubs: Record<string, AsyncStub>;
  /** 每一次调用（含被拦的），按先后。 */
  readonly calls: FakeNetCall[];
  /** 「发出去了」的请求（过了闸、交给了 `reply`），按先后：断言上传了哪个文件、带了什么头就看它。 */
  readonly sent: FakeNetRequest[];
  /** 落进暂存目录的产物，按先后。 */
  readonly saved: FakeNetSaved[];
  /** 下一次过了闸的请求（只一次）以 `error` 拒绝：演「网络断了」「超时」。 */
  failNext(error: JarvisErrorShape): void;
}

/** `bodyFile` 与 `saveTo` 各自的上限：256 MiB（宿主 `ExtensionNetworkClient.fileByteLimit`）。 */
const netFileByteLimit = 256 << 20;
/** 文本响应的上限：5 MB（宿主 `ExtensionNetworkClient.responseByteLimit`）。 */
const netTextByteLimit = 5 << 20;
const netMethods: readonly FakeNetRequest["method"][] = ["GET", "POST", "PUT", "DELETE"];

/** UTF-8 字节数（替身跑在 node 里，但 SDK 的类型环境只有 ES2020：不借 `Buffer` / `TextEncoder`）。 */
function utf8ByteLength(text: string): number {
  let count = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    count += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return count;
}

/** `https://user@host:443/path` → `host`（小写）；不是 https 为 `undefined`。照 URL 的规矩取主机：`@` 之前是用户名，`:` 之后是端口。 */
function httpsHost(url: string): string | undefined {
  const match = /^https:\/\/([^/?#]*)/i.exec(url);
  if (!match) return undefined;
  const authority = match[1] ?? "";
  const host = authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d*$/, "");
  return host.toLowerCase();
}

/**
 * 装一个假网络。规则照宿主（`docs/06-capabilities.md`「`network.https`」、jarvis-mac `ExtensionNetworkClient` 与 H-1 / H-2）：
 *
 * - 闸（都在「发出去」之前，被拦的请求 `reply` 看不到）：不是 `https://` 或主机不在 `hosts` 里 → `permission.denied`；
 *   方法不是 GET / POST / PUT / DELETE、`body` 与 `bodyFile` 同时给 → `invalid.argument`；
 * - `bodyFile`：只认此刻在途的服务调用颁的文件句柄（`host.serviceHandles()`），否则 `capability.undeclared`；文件夹 → `invalid.argument`；
 *   `size` 超过 256 MiB → `host.failure`；
 * - `saveTo`：`directory` 只认在途的 `files.actions · run` 颁的暂存目录（`code.format` 的工作目录不行），否则 `capability.undeclared`；
 *   `output` 不是合法产物名（空、以 `.` 开头、带 `/` `:` 或控制字符、超过 255 个 UTF-8 字节）或这一次调用里已经存过同名（不分大小写，同 APFS 默认）→ `invalid.argument`；
 * - 回答：带了 `saveTo` 且是 2xx 时记进 `saved`、返回 `{ status, headers, text: "", saved: { output, byteCount } }`（超过 256 MiB → `host.failure`）；
 *   其余照旧返回文本（超过 5 MB → `host.failure`）。
 *
 * 它不演重定向、超时、每分钟 60 次的频率上限，也不真的读写任何文件。
 *
 * @param options.hosts 放行的主机（照 manifest 的 `network.hosts` 抄）。
 * @param options.reply 回答；省略时一律拒绝。
 * @returns 假网络：把 `stubs` 摊进 `createTestHost({ async })`。
 */
export function fakeNet(options: { hosts: string[]; reply?: FakeNet["reply"] }): FakeNet {
  const calls: FakeNetCall[] = [];
  const sent: FakeNetRequest[] = [];
  const saved: FakeNetSaved[] = [];
  let pendingFailure: JarvisErrorShape | undefined;

  const refuse = (code: JarvisErrorShape["code"], message: string): never => {
    throw { code, message } satisfies JarvisErrorShape;
  };

  const answer = async (params: NetFetchRequest, host: TestHost): Promise<NetResponse> => {
    const raw = (params ?? {}) as Partial<Record<keyof NetFetchRequest, unknown>>;
    if (typeof raw.url !== "string" || raw.url === "") return refuse("invalid.argument", "要一个地址");
    const url = raw.url;
    const hostname = httpsHost(url);
    if (hostname === undefined) return refuse("permission.denied", "只放行 HTTPS");
    if (hostname === "") return refuse("invalid.argument", "地址里没有主机名");
    if (!fake.hosts.some((allowed) => allowed.toLowerCase() === hostname)) {
      return refuse("permission.denied", `这个扩展没有声明要访问 ${hostname}`);
    }
    const method = (typeof raw.method === "string" ? raw.method.toUpperCase() : "GET") as FakeNetRequest["method"];
    if (!netMethods.includes(method)) return refuse("invalid.argument", `不支持的方法 ${String(raw.method)}`);
    const headers: Record<string, string> = {};
    if (raw.headers !== undefined) {
      if (typeof raw.headers !== "object" || raw.headers === null) return refuse("invalid.argument", "headers 要是一个对象");
      for (const [name, value] of Object.entries(raw.headers as Record<string, unknown>)) {
        if (typeof value !== "string") return refuse("invalid.argument", `请求头 ${name} 的值要是字符串`);
        headers[name] = value;
      }
    }
    if (raw.body !== undefined && raw.bodyFile !== undefined) return refuse("invalid.argument", "body 与 bodyFile 只能给一个");
    if (raw.body !== undefined && typeof raw.body !== "string") return refuse("invalid.argument", "body 要是字符串");

    const handles = host.serviceHandles();
    const request: FakeNetRequest = { url, method, headers };
    if (typeof raw.body === "string") request.body = raw.body;
    if (raw.bodyFile !== undefined) {
      const handle = typeof raw.bodyFile === "string" ? raw.bodyFile : "";
      const issued = handles.files.get(handle);
      if (!issued) return refuse("capability.undeclared", "要上传的文件只认 Jarvis 在这一次调用里给的句柄");
      if (issued.file.folder) return refuse("invalid.argument", "要上传的是一个文件夹");
      if ((issued.file.size ?? 0) > netFileByteLimit) return refuse("host.failure", "文件太大，传不上去");
      request.bodyFile = { handle, file: issued.file };
    }
    let saveCallId: number | undefined;
    if (raw.saveTo !== undefined) {
      const target = (typeof raw.saveTo === "object" && raw.saveTo !== null ? raw.saveTo : {}) as Partial<Record<keyof NetSaveTarget, unknown>>;
      const directory = typeof target.directory === "string" ? target.directory : "";
      const issued = handles.directories.get(directory);
      if (!issued || !issued.writable) return refuse("capability.undeclared", "响应只能存进 Jarvis 在这一次「文件」动作里给的暂存目录");
      const output = typeof target.output === "string" ? target.output : "";
      // 与宿主 `ExtensionFileActionsContract.isOutputName` 同一条：1–255 个 UTF-8 字节、不以点开头、不带 `/` `:` 与控制 / 格式字符。
      if (output === "" || output.startsWith(".") || /[/:\p{Cc}\p{Cf}]/u.test(output) || utf8ByteLength(output) > 255) {
        return refuse("invalid.argument", `产物名「${output}」要是一个不带路径、不以点开头的文件名`);
      }
      const taken = saved.some((entry) => entry.callId === issued.callId && entry.directory === directory && entry.output.toLowerCase() === output.toLowerCase());
      if (taken) return refuse("invalid.argument", `暂存目录里已经有「${output}」了`);
      request.saveTo = { directory, output };
      saveCallId = issued.callId;
    }

    sent.push(request);
    if (pendingFailure) {
      const failure = pendingFailure;
      pendingFailure = undefined;
      throw failure;
    }
    const reply = await fake.reply(request);
    const status = reply.status ?? 200;
    const responseHeaders = { ...(reply.headers ?? {}) };
    if (request.saveTo && saveCallId !== undefined && status >= 200 && status < 300) {
      const byteCount = reply.byteCount ?? utf8ByteLength(reply.text ?? "");
      if (byteCount > netFileByteLimit) return refuse("host.failure", "响应太大");
      saved.push({ callId: saveCallId, directory: request.saveTo.directory, output: request.saveTo.output, byteCount, url });
      return { status, headers: responseHeaders, text: "", saved: { output: request.saveTo.output, byteCount } };
    }
    const text = reply.text ?? "";
    if (utf8ByteLength(text) > netTextByteLimit) return refuse("host.failure", "响应太大");
    return { status, headers: responseHeaders, text };
  };

  const fake: FakeNet = {
    hosts: [...options.hosts],
    reply:
      options.reply ??
      ((request) => {
        throw { code: "host.failure", message: `fakeNet 没有给 reply：${request.method} ${request.url}` } satisfies JarvisErrorShape;
      }),
    stubs: {
      "net.fetch": async (params, host) => {
        const call: FakeNetCall = { params: params as NetFetchRequest };
        calls.push(call);
        try {
          const response = await answer(params as NetFetchRequest, host);
          call.response = response;
          return response;
        } catch (error) {
          if (isErrorShape(error)) call.error = error;
          throw error;
        }
      },
    },
    calls,
    sent,
    saved,
    failNext(error) {
      pendingFailure = error;
    },
  };
  return fake;
}

// ---------------------------------------------------------------------------
// 拦截代理的替身（SDK 2.19，jarvis-mac `specs/20261129-232136-proxy-mitm-rewrite-scripts` M-11）
// ---------------------------------------------------------------------------

/** `fakeIntercept()` 收到的一次调用（含被拒的）。 */
export interface FakeInterceptCall {
  method: "start" | "update" | "stop" | "status" | "trust" | "untrust";
  config?: InterceptConfig;
  error?: JarvisErrorShape;
}

/** 拦截代理的替身。字段都可以在测试之间改，下一次调用读到的就是改过的。 */
export interface FakeIntercept {
  /** 交给 `createTestHost({ async })` 的桩：`intercept.start` / `update` / `stop` / `status` / `trust` / `untrust` / `watch` / `unsubscribe`。 */
  readonly stubs: Record<string, AsyncStub>;
  /** 每一次调用，按先后。 */
  readonly calls: FakeInterceptCall[];
  /** 在不在跑。 */
  running: boolean;
  /** `start` 交回的端口。 */
  port: number;
  /** 本机 CA 的状态：`trust` 成功后变 `trusted`、`untrust` 后变 `untrusted`；`start` 时 `missing` 变 `untrusted`（宿主第一次用时生成）。 */
  caState: InterceptCAState;
  /** 最近一次被收下的配置；还没 `start` 过为 `undefined`。 */
  readonly config: InterceptConfig | undefined;
  /** 状态里回报的命中与拒绝证书的主机（测试直接改）。 */
  rules: InterceptRuleStats[];
  scripts: InterceptScriptStats[];
  rejectedHosts: string[];
  /** 下一次 `start` 以 `error` 拒绝（只一次）：演「端口 / 钥匙串失败」。 */
  failNextStart(error: JarvisErrorShape): void;
  /** 下一次 `trust` / `untrust` 用户在密码框里点了取消（只一次）：以 `cancelled` 拒绝。 */
  cancelNextTrust(): void;
  /** 此刻的状态（与 `intercept.status` 的返回相同）。 */
  status(): InterceptStatus;
  /** 往最近一次 `intercept.watch` 的订阅上推一批日志。没订过时抛错。 */
  emitLog(host: TestHost, event: InterceptLogEvent): void;
}

const interceptIDPattern = /^[A-Za-z0-9._:-]{1,64}$/;
const interceptHostPattern = /^-?[A-Za-z0-9*?._\-[\]:]+$/;
const interceptHeaderPattern = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/;
const requestOnlyActions = new Set(["rewriteURL", "redirect", "reject", "mock"]);

/** 照 schema 与宿主的上限（M-12）查一份配置；不合法抛 `invalid.argument`，`detail` 带 JSON Pointer。正则用 JS 的 `RegExp` 近似 ICU。 */
function checkInterceptConfig(raw: unknown): InterceptConfig {
  const fail = (pointer: string, message: string): never => {
    throw { code: "invalid.argument", message: "拦截配置不合法", detail: `${pointer}: ${message}` } satisfies JarvisErrorShape;
  };
  const compiles = (pointer: string, pattern: unknown): void => {
    if (typeof pattern !== "string" || pattern.length === 0 || pattern.length > 4096) fail(pointer, "正则要 1–4096 个字符");
    try {
      new RegExp(pattern as string);
    } catch (error) {
      fail(pointer, `正则编不出来：${error instanceof Error ? error.message : String(error)}`);
    }
  };
  if (typeof raw !== "object" || raw === null) return fail("", "要一个对象");
  const config = raw as Partial<InterceptConfig> & Record<string, unknown>;
  for (const key of Object.keys(config)) {
    if (!["upstream", "hosts", "verifyUpstream", "rules", "scripts"].includes(key)) fail(`/${key}`, "不认识的字段");
  }
  const upstream = config.upstream as { host?: unknown; port?: unknown } | undefined;
  if (!upstream || !["127.0.0.1", "::1", "localhost"].includes(String(upstream.host))) fail("/upstream/host", "上游只许本机回环");
  if (!Number.isInteger(upstream?.port) || (upstream?.port as number) < 1 || (upstream?.port as number) > 65535) fail("/upstream/port", "端口要 1–65535");
  if (!Array.isArray(config.hosts) || config.hosts.length > 2000) fail("/hosts", "名单至多 2000 项");
  config.hosts!.forEach((entry, index) => {
    if (typeof entry !== "string" || entry.length > 261 || !interceptHostPattern.test(entry)) fail(`/hosts/${index}`, "不是 Host List 的写法");
  });
  if (config.verifyUpstream !== undefined && typeof config.verifyUpstream !== "boolean") fail("/verifyUpstream", "要布尔值");
  if (!Array.isArray(config.scripts) || config.scripts.length > 32) fail("/scripts", "脚本至多 32 个");
  const scriptIDs = new Set<string>();
  config.scripts!.forEach((script, index) => {
    if (!interceptIDPattern.test(String(script?.id))) fail(`/scripts/${index}/id`, "id 不合法");
    if (scriptIDs.has(script.id)) fail(`/scripts/${index}/id`, "id 重复");
    scriptIDs.add(script.id);
    if (typeof script.name !== "string" || script.name.length === 0 || script.name.length > 128) fail(`/scripts/${index}/name`, "名字要 1–128 字");
    if (typeof script.source !== "string" || script.source.length === 0 || script.source.length > 524288) fail(`/scripts/${index}/source`, "源码要 1 B–512 KiB");
  });
  if (!Array.isArray(config.rules) || config.rules.length > 2000) fail("/rules", "规则至多 2000 条");
  const ruleIDs = new Set<string>();
  config.rules!.forEach((rule, index) => {
    const at = `/rules/${index}`;
    if (!interceptIDPattern.test(String(rule?.id))) fail(`${at}/id`, "id 不合法");
    if (ruleIDs.has(rule.id)) fail(`${at}/id`, "id 重复");
    ruleIDs.add(rule.id);
    if (rule.phase !== "request" && rule.phase !== "response") fail(`${at}/phase`, "阶段只有 request / response");
    compiles(`${at}/url`, rule.url);
    const action = rule.action as unknown as Record<string, unknown> | undefined;
    if (!action || typeof action.type !== "string") return fail(`${at}/action`, "要一个动作");
    if (rule.phase === "response" && requestOnlyActions.has(action.type)) fail(`${at}/action/type`, `${action.type} 只在请求阶段`);
    switch (action.type) {
      case "rewriteURL":
        if (typeof action.replacement !== "string") fail(`${at}/action/replacement`, "要替换串");
        break;
      case "redirect":
        if (![301, 302, 303, 307, 308].includes(action.status as number)) fail(`${at}/action/status`, "重定向只有 301 / 302 / 303 / 307 / 308");
        if (typeof action.replacement !== "string") fail(`${at}/action/replacement`, "要替换串");
        break;
      case "reject":
        if (!Number.isInteger(action.status) || (action.status as number) < 200 || (action.status as number) > 599) fail(`${at}/action/status`, "状态码 200–599");
        if (!["empty", "gif", "jsonObject", "jsonArray"].includes(action.body as string)) fail(`${at}/action/body`, "正文只有 empty / gif / jsonObject / jsonArray");
        break;
      case "header": {
        if (!interceptHeaderPattern.test(String(action.name))) fail(`${at}/action/name`, "头名不合法");
        if (/^(content-length|transfer-encoding)$/i.test(String(action.name))) fail(`${at}/action/name`, "不许动 Content-Length / Transfer-Encoding");
        const operation = action.operation;
        if (!["add", "delete", "replace", "replaceRegex"].includes(operation as string)) fail(`${at}/action/operation`, "操作只有 add / delete / replace / replaceRegex");
        if (operation !== "delete" && typeof action.value !== "string") fail(`${at}/action/value`, "要值");
        if (operation === "replaceRegex") compiles(`${at}/action/pattern`, action.pattern);
        break;
      }
      case "body": {
        const replacements = action.replacements as { pattern?: unknown; replacement?: unknown }[] | undefined;
        if (!Array.isArray(replacements) || replacements.length === 0 || replacements.length > 32) fail(`${at}/action/replacements`, "要 1–32 组");
        replacements!.forEach((pair, pairIndex) => {
          compiles(`${at}/action/replacements/${pairIndex}/pattern`, pair.pattern);
          if (typeof pair.replacement !== "string") fail(`${at}/action/replacements/${pairIndex}/replacement`, "要替换串");
        });
        break;
      }
      case "mock": {
        if (!Number.isInteger(action.status) || (action.status as number) < 200 || (action.status as number) > 999) fail(`${at}/action/status`, "状态码 200–999");
        const body = action.body as { encoding?: unknown; data?: unknown } | undefined;
        if (!body || !["text", "base64", "gif"].includes(body.encoding as string) || typeof body.data !== "string") fail(`${at}/action/body`, "正文要 {encoding, data}");
        break;
      }
      case "script":
        if (!scriptIDs.has(String(action.script))) fail(`${at}/action/script`, "引用了不在 scripts 里的脚本");
        if (action.timeout !== undefined && (typeof action.timeout !== "number" || action.timeout <= 0 || action.timeout > 60)) fail(`${at}/action/timeout`, "超时要 (0, 60] 秒");
        if (action.maxSize !== undefined && (!Number.isInteger(action.maxSize) || (action.maxSize as number) < -1 || (action.maxSize as number) > 10485760)) {
          fail(`${at}/action/maxSize`, "上限要 -1 或 0–10 MiB");
        }
        break;
      default:
        fail(`${at}/action/type`, "不认识的动作");
    }
  });
  return JSON.parse(JSON.stringify(config)) as InterceptConfig;
}

/**
 * 装一个假拦截代理。规则照宿主（M-11 / M-12）：
 *
 * - `start` 查配置（不合法 → `invalid.argument` + JSON Pointer），收下它、`running = true`、CA 从 `missing` 变 `untrusted`；已在跑等同 `update`；
 * - `update` 没在跑 → `host.failure`；`stop` 没在跑是空操作；
 * - `trust` / `untrust` 改 `caState`；`cancelNextTrust()` 之后的那一次以 `cancelled` 拒绝；
 * - `watch` 收下订阅（`emitLog` 往它上推），`unsubscribe` 是空操作。
 *
 * 它不演真的解密、改写与脚本——那是宿主的事；扩展的测试只该关心交了什么配置、怎么应对状态。
 *
 * @param options.caState 初始 CA 状态，省略为 `missing`。
 * @param options.port `start` 交回的端口，省略为 51234。
 * @returns 假拦截代理：把 `stubs` 摊进 `createTestHost({ async })`。
 */
export function fakeIntercept(options: { caState?: InterceptCAState; port?: number } = {}): FakeIntercept {
  const calls: FakeInterceptCall[] = [];
  let config: InterceptConfig | undefined;
  let pendingStartFailure: JarvisErrorShape | undefined;
  let pendingTrustCancel = false;

  const status = (): InterceptStatus => ({
    running: fake.running,
    ...(fake.running ? { port: fake.port } : {}),
    ca:
      fake.caState === "missing"
        ? { state: "missing" }
        : { state: fake.caState, commonName: "Jarvis Local CA (test)", sha256: "0".repeat(64), notAfter: 1950000000000 },
    counters: { connections: 0, decrypted: 0, plain: 0, passthrough: 0, exchanges: 0, rewritten: 0 },
    rules: fake.rules.map((entry) => ({ ...entry })),
    scripts: fake.scripts.map((entry) => ({ ...entry })),
    rejectedHosts: [...fake.rejectedHosts],
  });

  const guarded = (method: FakeInterceptCall["method"], body: (params: unknown) => InterceptStatus): AsyncStub => (params) => {
    const call: FakeInterceptCall = { method };
    calls.push(call);
    try {
      return body(params);
    } catch (error) {
      if (isErrorShape(error)) call.error = error;
      throw error;
    }
  };

  const apply = (params: unknown, call: FakeInterceptCall | undefined): void => {
    config = checkInterceptConfig(params);
    if (call) call.config = config;
  };

  const fake: FakeIntercept = {
    calls,
    running: false,
    port: options.port ?? 51234,
    caState: options.caState ?? "missing",
    get config() {
      return config;
    },
    rules: [],
    scripts: [],
    rejectedHosts: [],
    stubs: {
      "intercept.start": guarded("start", (params) => {
        if (pendingStartFailure) {
          const error = pendingStartFailure;
          pendingStartFailure = undefined;
          throw error;
        }
        apply(params, calls[calls.length - 1]);
        fake.running = true;
        if (fake.caState === "missing") fake.caState = "untrusted";
        return status();
      }),
      "intercept.update": guarded("update", (params) => {
        if (!fake.running) throw { code: "host.failure", message: "拦截器没在跑" } satisfies JarvisErrorShape;
        apply(params, calls[calls.length - 1]);
        return status();
      }),
      "intercept.stop": guarded("stop", () => {
        fake.running = false;
        return status();
      }),
      "intercept.status": guarded("status", () => status()),
      "intercept.trust": guarded("trust", () => {
        if (pendingTrustCancel) {
          pendingTrustCancel = false;
          throw { code: "cancelled", message: "你在密码框里取消了" } satisfies JarvisErrorShape;
        }
        fake.caState = "trusted";
        return status();
      }),
      "intercept.untrust": guarded("untrust", () => {
        if (pendingTrustCancel) {
          pendingTrustCancel = false;
          throw { code: "cancelled", message: "你在密码框里取消了" } satisfies JarvisErrorShape;
        }
        if (fake.caState === "trusted") fake.caState = "untrusted";
        return status();
      }),
      "intercept.watch": () => null,
      "intercept.unsubscribe": () => null,
    },
    failNextStart(error) {
      pendingStartFailure = error;
    },
    cancelNextTrust() {
      pendingTrustCancel = true;
    },
    status,
    emitLog(host, event) {
      const token = host.subscriptionToken("intercept", "watch");
      if (token === undefined) throw new Error("还没有 intercept.watch 的订阅。");
      host.emit(token, event);
    },
  };
  return fake;
}
