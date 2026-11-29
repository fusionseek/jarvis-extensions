/**
 * `@fusionseek/jarvis-extension-sdk` 的入口（SDK 2）。
 *
 * 一个扩展只做三件事：`defineExtension` 按域交出实现，用 `ui.*` 描述界面，用全局 `jarvis` 调宿主能力。
 * 其余（渲染、悬停光、授权、存储隔离、指令与快捷键注册、服务调度）全在宿主。
 *
 * 域与 `defineExtension` 的对应：
 *
 * | 域 | manifest | `defineExtension` |
 * |---|---|---|
 * | 工具箱 | `contributes.toolbox` | `toolbox`（面板里的页面）+ `popover`（原地结果弹窗，省略时画 `toolbox`） |
 * | 窗口 | `contributes.window` | `window`（工作区标签，省略时画 `toolbox`） |
 * | 指令 | `contributes.commands` | `commands` |
 * | 设置 | `contributes.settings` | —（宿主画控件，扩展读 `jarvis.preferences`） |
 * | 服务 | `contributes.services` | `services` |
 * | Git | `contributes.git` | —（宿主在 Git 里画入口；扩展经 `jarvis.git` 读写托管服务） |
 * | 菜单栏（SDK 2.9） | `contributes.menuBar` | `menuBar`（后台会话里的 `start` / `open` / `select`；模型经 `jarvis.menuBar.update` 推） |
 *
 * 能力按命名空间挂在 `jarvis` 上；Android 操作域（`jarvis.android`，SDK 2.4）不是域、不入驻任何东西，只是两项能力；
 * 本机应用（`jarvis.apps`，SDK 2.5）同样只是一项能力 `apps.read`；常驻进程（`jarvis.daemon`）与系统代理（`jarvis.systemProxy`，SDK 2.9）也是；
 * TUN 增强模式（`jarvis.tunnel`）、浏览器当前页（`jarvis.browser`）、挑文件（`jarvis.files.pick`，SDK 2.10）也是；拦截代理（`jarvis.intercept`，SDK 2.19）也是。
 *
 * 悬浮球不是可入驻的域：SDK 2.10 起扩展可以经 `jarvis.orb.update` 在收起态的球上画一层读数（manifest `contributes.orb`），但手势、动画与状态仍是固定的。
 */
import type { EnvironmentInfo, HostInfo, Jarvis, ProcessHandle, ProcessResult, ProcessRunOptions, Unsubscribe } from "./capabilities.js";
import { JarvisError } from "./capabilities.js";
import type { ActivationContext, CommandContext, HostEvent, InvokeResult, HostBridge, CommandSummary, MenuBarEvent, MenuBarExtrasPressResult, MenuBarMenuState, MenuBarModifier, NetworkStatus, ScreenInfo, ServiceCall, Surface } from "./bridge.js";
import { bridgeProtocolVersion, countNodes, serialize } from "./bridge.js";
import type { CancelSignal, CodeFormatEngine, CodeFormatRequest, CodeHighlightEngine, CodeHighlightRequest, FileActionsEngine, FileActionsRequest, FileDetailsEngine, FileDetailsRequest, ServiceContext, ServiceImplementation, JunkCleanEngine, LauncherAppsEngine, ProjectEngine, ProjectEngineRequest } from "./services.js";
import type { UINode } from "./ui.js";
import { maximumNodesPerRender, ui } from "./ui.js";
import { ocr } from "./ocr.js";

export * from "./manifest.js";
export * from "./ui.js";
export * from "./capabilities.js";
export * from "./services.js";
export * from "./ocr.js";
export * from "./layout.js";
export type {
  ActivationContext,
  BrowserActiveTab,
  BrowserActiveTabPage,
  BrowserActiveTabStatus,
  CommandContext,
  CommandSummary,
  CommandTrigger,
  DaemonEvent,
  DaemonReloadRequest,
  DaemonRequest,
  DaemonRequestMethod,
  DaemonResponse,
  DaemonStartRequest,
  DaemonState,
  DaemonStatus,
  FilesPickRequest,
  AppIcon,
  FilesPickResult,
  InterceptCAState,
  InterceptConfig,
  InterceptHeader,
  InterceptLogEntry,
  InterceptLogEvent,
  InterceptMockBody,
  InterceptPhase,
  InterceptRejectBody,
  InterceptRule,
  InterceptRuleAction,
  InterceptRuleID,
  InterceptRuleStats,
  InterceptScript,
  InterceptScriptStats,
  InterceptStatus,
  FrontmostApp,
  HostEvent,
  HUDOptions,
  InputSource,
  InputSourceSelection,
  InputSourcesEvent,
  LogStreamEvent,
  MenuBarActionItem,
  MenuBarChart,
  MenuBarChartSeries,
  MenuBarEvent,
  MenuBarExtra,
  MenuBarExtraCapture,
  MenuBarExtrasChange,
  MenuBarExtrasMoveResult,
  MenuBarExtrasPressResult,
  MenuBarHeader,
  MenuBarItem,
  MenuBarModel,
  MenuBarMenuState,
  MenuBarModifier,
  MenuBarMoveTarget,
  MenuBarPointerEvent,
  MenuBarSeparator,
  MenuBarSubmenu,
  NetFetchRequest,
  NetFetchResponse,
  NetworkStatus,
  ScreenInfo,
  ScreenRect,
  OrbMeterModel,
  SerializedNode,
  ServiceCall,
  Surface,
  SystemProxyBlocker,
  SystemProxyEnableRequest,
  SystemProxyStatus,
  TunnelBlocker,
  TunnelHelperState,
  TunnelRequest,
  TunnelStack,
  TunnelStartRequest,
  TunnelStatus,
} from "./bridge.js";
export { bridgeProtocolVersion } from "./bridge.js";

/** SDK 版本。主版本必须与宿主运行时一致。 */
export const sdkVersion = "2.19.0";

/** 一面的实现：工具箱页面、原地弹窗或窗口标签。 */
export interface PageDefinition {
  /** 这一面 activate 时调用一次。拿到已授予的能力、当前偏好与命令清单。 */
  activate?(context: ActivationContext): void | Promise<void>;
  /** 每次需要重画时调用。必须是同步的、只读自己的状态。 */
  render(): UINode;
  /** 这一面离开时调用。 */
  deactivate?(): void | Promise<void>;
}

/** 一条命令的处理函数。`/` 指令带来的参数在 `context.argument`。 */
export type CommandHandler = (context: CommandContext) => void | Promise<void>;

/**
 * 菜单栏回调拿到的东西（SDK 2.9）：与命令一样，此刻的授权与偏好随事件一起来，不必先 `await` 一次宿主。
 * 菜单栏的代码跑在后台会话，那里没有 `activate`，这是它唯一一处现成的授权与偏好。
 */
export interface MenuBarContext {
  /** 此刻已授予的能力。 */
  granted: string[];
  /** 此刻的偏好。进钥匙串的不在里面（`secret`，以及 `secret` 没关掉的 `urlList`），要用就 `jarvis.preferences.get(key)` 单独读。 */
  preferences: Record<string, unknown>;
}

/**
 * 菜单栏域（SDK 2.9，manifest `contributes.menuBar`）：宿主发来的三种事件。都跑在**后台会话**；回调里改了状态，
 * 自己调 `jarvis.menuBar.update(model)` 推新的模型——宿主不会替扩展重画菜单，它只缓存最后一份。
 */
export interface MenuBarDefinition {
  /**
   * 应用启动、扩展启用 / 更新、用户在设置里重新打开「在菜单栏显示」时各一次。推第一份模型、做「启动时恢复」这类事；
   * 还没推之前宿主画 manifest 的 `symbol` 与一行「正在加载」。
   */
  start?(context: MenuBarContext): void | Promise<void>;
  /** 用户点开菜单的那一刻。可以趁机刷新读数（例如节点延迟）；菜单开着时宿主照样就地更新条目。 */
  open?(context: MenuBarContext): void | Promise<void>;
  /** 用户点了一项。`itemId` 是扩展自己在模型里给的 id；宿主固定追加的「打开」「设置」两项不走这里。 */
  select(context: MenuBarContext, itemId: string): void | Promise<void>;
  /**
   * `primaryClick: "event"` 的那一枚被左键点了（SDK 2.11）。`statusItem` 是 manifest `contributes.menuBar.items[].id`；
   * `modifiers` 是按着的修饰键（⌥ 点之类）。右键与 ⌃ 点仍开菜单，不走这里。
   */
  press?(context: MenuBarContext, statusItem: string, modifiers: MenuBarModifier[]): void | Promise<void>;
}

/** 按域交出的实现。 */
export interface ExtensionDefinition {
  /** 工具箱域：面板里那一页。省略时 SDK 画一张列出全部命令的默认页。 */
  toolbox?: PageDefinition;
  /**
   * `presentation: "popover"` 的命令跑起来之后，宿主贴着选区弹出的那扇原地结果弹窗里画什么。
   * 省略时画 `toolbox`。弹窗 400 宽、按内容长高（最高 520），因此通常是页面的紧凑版。
   */
  popover?: PageDefinition;
  /** 窗口域：工作区标签里画什么。省略时画 `toolbox`；宽度不受 400 限制。 */
  window?: PageDefinition;
  /** 指令域：manifest `contributes.commands[]` 里每条命令的处理函数，按 id 对上。 */
  commands?: Record<string, CommandHandler>;
  /** 服务域：manifest `contributes.services[]` 里每个服务的实现，按服务 id 对上。 */
  services?: Record<string, ServiceImplementation>;
  /** 菜单栏域（SDK 2.9）：manifest `contributes.menuBar` 那枚图标的事件。 */
  menuBar?: MenuBarDefinition;
}

type Pending = { resolve: (value: unknown) => void; reject: (error: JarvisError) => void };

/** 一次服务调用的取消信号。 */
class Cancellation implements CancelSignal {
  private listeners: (() => void)[] = [];
  private fired = false;

  get cancelled(): boolean {
    return this.fired;
  }

  onCancel(listener: () => void): void {
    if (this.fired) {
      listener();
      return;
    }
    this.listeners.push(listener);
  }

  cancel(): void {
    if (this.fired) return;
    this.fired = true;
    const listeners = this.listeners;
    this.listeners = [];
    for (const listener of listeners) listener();
  }
}

/**
 * 运行时。**一个 JSContext 里只有一份**：`defineExtension` 第二次调用会抛错，因为宿主只认一个入口。
 *
 * 同一份 bundle 会被装进两种会话：前台（有界面）与后台（服务、静默命令）。运行时不需要知道自己在哪一种——
 * 后台会话里宿主永远不发 `activate`，`render` 也就永远不会被调。
 *
 * 宿主全局 `__jarvisHost` 是**延迟绑定**的：模块加载时不碰它，第一次真的要调宿主时才找。
 * 因此这个 bundle 可以在 node 里被 `import`（配合 `testing.ts` 的替身跑单测）。
 */
class Runtime {
  private definition: ExtensionDefinition | null = null;
  private nextRequestId = 1;
  private generation = 0;
  private pending = new Map<number, Pending>();
  private handlers = new Map<string, (payload: unknown) => void>();
  private subscriptions = new Map<string, (payload: unknown) => void>();
  /** `jarvis.permissions.onChange` 的监听者（SDK 2.13）：只在本地听宿主已有的 `permissionsChanged`，不上线缆。 */
  private permissionListeners = new Set<(granted: string[]) => void>();
  private serviceSignals = new Map<number, Cancellation>();
  private updateQueued = false;
  /** 此刻开着的那一面；`null` = 一面都没有，`render()` 不会被调。 */
  private activeSurface: Surface | null = null;
  private commandSummaries: CommandSummary[] = [];
  private hostRef: HostBridge | null = null;
  private registered = false;

  private host(): HostBridge {
    if (this.hostRef) return this.hostRef;
    const host = globalThis.__jarvisHost;
    if (!host) {
      throw new Error("找不到 __jarvisHost：这段代码只能在 Jarvis 的扩展运行时里执行（单测请先 createTestHost()）。");
    }
    this.hostRef = host;
    return host;
  }

  /** 把 `dispatch` 挂到全局。幂等。 */
  private ensureRegistered(): void {
    if (this.registered) return;
    globalThis.__jarvisRuntime = { dispatch: (json) => this.dispatch(json) };
    this.registered = true;
  }

  define(definition: ExtensionDefinition): void {
    if (this.definition) {
      throw new Error("defineExtension() 只能调用一次：宿主只认一个入口。");
    }
    this.definition = definition;
    this.ensureRegistered();
  }

  /** 让宿主再调一次 render。同一拍里的多次请求合并成一次提交；一面都没开着时是空操作。 */
  requestUpdate(): void {
    if (this.updateQueued || !this.activeSurface) return;
    this.updateQueued = true;
    Promise.resolve().then(() => {
      this.updateQueued = false;
      this.commit();
    });
  }

  invoke<T>(namespace: string, method: string, params: unknown): Promise<T> {
    this.ensureRegistered();
    const id = this.nextRequestId++;
    const request = { protocol: bridgeProtocolVersion, id, namespace, method, params };
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.host().invoke(JSON.stringify(request));
    });
  }

  invokeSync<T>(namespace: string, method: string, params: unknown): T {
    const request = { protocol: bridgeProtocolVersion, id: 0, namespace, method, params };
    const result = JSON.parse(this.host().invokeSync(JSON.stringify(request))) as InvokeResult;
    if (result.ok) return result.value as T;
    throw new JarvisError(result.error);
  }

  /** 新的订阅 token。 */
  token(namespace: string, method: string): string {
    return `${namespace}.${method}#${this.nextRequestId++}`;
  }

  /** 收这个 token 上的订阅事件。 */
  listen(token: string, listener: (payload: unknown) => void): void {
    this.subscriptions.set(token, listener);
  }

  /**
   * 听授权变化（SDK 2.13）。监听者抛错只记日志，不影响别的监听者与重画。
   * @param listener 授权变了就调，带此刻的授权。
   * @returns 退订。
   */
  onPermissions(listener: (granted: string[]) => void): Unsubscribe {
    this.permissionListeners.add(listener);
    return () => {
      this.permissionListeners.delete(listener);
    };
  }

  /** 不再收这个 token 上的事件。 */
  forget(token: string): void {
    this.subscriptions.delete(token);
  }

  /**
   * 订阅宿主事件。宿主拒绝订阅（没授权、没这个能力）时**不抛到扩展里**：一条被拒的订阅只是收不到事件，
   * 让它变成未处理的 rejection 会把整个上下文拖垮。拒绝记一条 warn 日志。
   *
   * `params`（SDK 2.9）是订阅的对象——`daemon.observe` 要说订的是哪一个常驻进程（`{ id }`）。它同时随订阅与退订上线缆，
   * 宿主据此找到那一个进程的订阅者表，不必反查 token 属于谁；不给时线缆上只有 `{ token }`，与 2.8 一字不差。
   */
  subscribe(namespace: string, method: string, listener: (payload: unknown) => void, params: Record<string, unknown> = {}): Unsubscribe {
    const token = this.token(namespace, method);
    this.listen(token, listener);
    this.invoke(namespace, method, { ...params, token }).catch((error: unknown) => {
      this.forget(token);
      this.log("warn", `订阅 ${namespace}.${method} 被宿主拒绝`, error instanceof Error ? error.message : String(error));
    });
    let active = true;
    return () => {
      // 退订只发一次：同一个 Unsubscribe 被调两次，第二次不该再让宿主去找一条已经没了的订阅。
      if (!active) return;
      active = false;
      this.forget(token);
      this.invoke(namespace, "unsubscribe", { ...params, token }).catch(() => undefined);
    };
  }

  log(level: string, message: string, data: unknown): void {
    this.host().log(level, message, data === undefined ? null : JSON.stringify(data));
  }

  /** 开着的那一面的定义：弹窗与窗口没给时退回工具箱页面。 */
  private surfaceDefinition(surface: Surface | null): PageDefinition | undefined {
    const definition = this.definition;
    if (surface === "popover" && definition?.popover) return definition.popover;
    if (surface === "window" && definition?.window) return definition.window;
    return definition?.toolbox;
  }

  /** 此刻那一面的树：自定义的那一面，或按命令清单画的默认页。 */
  private renderSurface(): UINode {
    const page = this.surfaceDefinition(this.activeSurface);
    if (page) return page.render();
    return ui.scroll({
      children: [
        ui.section({
          title: "命令 · COMMANDS",
          children: this.commandSummaries.length
            ? this.commandSummaries.map((command) =>
                ui.row({
                  key: command.id,
                  symbol: command.presentation === "silent" ? "bolt" : "rectangle.and.text.magnifyingglass",
                  title: command.title,
                  subtitle: command.hotkey
                    ? `快捷键 ${command.hotkey}`
                    : command.slash
                      ? `指令 ${command.slash}`
                      : (command.description ?? "在这里运行"),
                  onPress: () => void jarvis.commands.run(command.id),
                }),
              )
            : [ui.empty({ symbol: "bolt.slash", title: "这个扩展没有命令", hint: "它既没有页面也没有命令。" })],
        }),
      ],
    });
  }

  private commit(): void {
    const surface = this.activeSurface;
    if (!this.definition || !surface) return;
    // 上一棵树的句柄整批作废：宿主只会回传最新一棵树上的句柄。
    this.handlers.clear();
    const register = (fn: (payload: unknown) => void): string => {
      const handlerId = `h${this.handlers.size + 1}`;
      this.handlers.set(handlerId, fn);
      return handlerId;
    };
    const root = serialize(this.renderSurface(), register);
    const count = countNodes(root);
    if (count > maximumNodesPerRender) {
      throw new Error(`一次 render 提交了 ${count} 个节点，上限 ${maximumNodesPerRender}。`);
    }
    this.generation += 1;
    this.host().commit(JSON.stringify({ protocol: bridgeProtocolVersion, generation: this.generation, surface, root }));
  }

  /** 宿主调一次服务。结果与进度都经隐式调用交回去；这里不抛任何东西。 */
  private handleService(call: ServiceCall): void {
    const implementation = this.definition?.services?.[call.service];
    const respond = (result: InvokeResult) => {
      this.serviceSignals.delete(call.callId);
      this.invoke("service", "resolve", { callId: call.callId, result }).catch(() => undefined);
    };
    if (!implementation) {
      respond({ ok: false, error: { code: "capability.unknown", message: `defineExtension 里没有服务「${call.service}」的实现。` } });
      return;
    }
    const context: ServiceContext = { preferences: call.params.preferences, granted: call.params.granted };
    const signal = new Cancellation();
    this.serviceSignals.set(call.callId, signal);
    const work = (): Promise<unknown> => {
      switch (call.point) {
        case "junkClean.engine": {
          const engine = implementation as JunkCleanEngine;
          switch (call.method) {
            case "status":
              return Promise.resolve(engine.status(context));
            case "run":
              return engine.run(
                context,
                (progress) => {
                  if (signal.cancelled) return;
                  this.invoke("service", "progress", { callId: call.callId, progress }).catch(() => undefined);
                },
                signal,
              );
            case "action":
              return Promise.resolve(engine.action ? engine.action(call.params.actionId ?? "", context) : {});
          }
          break;
        }
        case "project.engine": {
          const engine = implementation as ProjectEngine;
          // 入参的形状由宿主按 bridge schema 保证；SDK 只转交，不替引擎判断哪几项该在。
          const request = (call.params.request ?? {}) as ProjectEngineRequest;
          switch (call.method) {
            case "describe":
              return Promise.resolve(engine.describe(context));
            case "listProjects":
              return engine.listProjects(request, context, signal);
            case "readSchema":
              return engine.readSchema(request as Parameters<ProjectEngine["readSchema"]>[0], context, signal);
            case "readItems":
              return engine.readItems(request as Parameters<ProjectEngine["readItems"]>[0], context, signal);
            case "applyEdit":
              return engine.applyEdit(request as Parameters<ProjectEngine["applyEdit"]>[0], context, signal);
            case "createField":
              if (!engine.createField) break;
              return engine.createField(request as Parameters<NonNullable<ProjectEngine["createField"]>>[0], context, signal);
            case "createOption":
              if (!engine.createOption) break;
              return engine.createOption(request as Parameters<NonNullable<ProjectEngine["createOption"]>>[0], context, signal);
            case "createIteration":
              if (!engine.createIteration) break;
              return engine.createIteration(request as Parameters<NonNullable<ProjectEngine["createIteration"]>>[0], context, signal);
            case "createItem":
              if (!engine.createItem) break;
              return engine.createItem(request as Parameters<NonNullable<ProjectEngine["createItem"]>>[0], context, signal);
            case "addItem":
              if (!engine.addItem) break;
              return engine.addItem(request as Parameters<NonNullable<ProjectEngine["addItem"]>>[0], context, signal);
            case "removeItem":
              if (!engine.removeItem) break;
              return engine.removeItem(request as Parameters<NonNullable<ProjectEngine["removeItem"]>>[0], context, signal);
            case "deleteIssue":
              if (!engine.deleteIssue) break;
              return engine.deleteIssue(request as Parameters<NonNullable<ProjectEngine["deleteIssue"]>>[0], context, signal);
          }
          break;
        }
        case "launcher.apps": {
          // 全局搜索的应用目录（SDK 2.5）：只有 catalog，不带入参。
          const engine = implementation as LauncherAppsEngine;
          if (call.method === "catalog") return Promise.resolve(engine.catalog(context));
          break;
        }
        case "code.format": {
          // Git 的代码格式化（SDK 2.7）：describe 不带入参，format 的入参在 params.request（形状由宿主按 bridge schema 保证）。
          const engine = implementation as CodeFormatEngine;
          if (call.method === "describe") return Promise.resolve(engine.describe(context));
          if (call.method === "format") return engine.format(call.params.request as CodeFormatRequest, context, signal);
          break;
        }
        case "code.highlight": {
          // Git 的代码高亮（SDK 2.8）：describe 不带入参，highlight 的入参在 params.request。
          const engine = implementation as CodeHighlightEngine;
          if (call.method === "describe") return Promise.resolve(engine.describe(context));
          if (call.method === "highlight") return Promise.resolve(engine.highlight(call.params.request as CodeHighlightRequest, context, signal));
          break;
        }
        case "files.actions": {
          // 文件管理器的文件动作（SDK 2.13）：describe 不带入参，run 的入参在 params.request，进度经 service.progress。
          const engine = implementation as FileActionsEngine;
          if (call.method === "describe") return Promise.resolve(engine.describe(context));
          if (call.method === "run") {
            return engine.run(
              call.params.request as FileActionsRequest,
              context,
              (progress) => {
                if (signal.cancelled) return;
                this.invoke("service", "progress", { callId: call.callId, progress }).catch(() => undefined);
              },
              signal,
            );
          }
          break;
        }
        case "files.details": {
          // 文件详情的属性扩展（SDK 2.13）：describe 不带入参，inspect 的入参在 params.request；
          // 用户换了选中时宿主发 serviceCancel，经同一个 signal 交给实现。
          const engine = implementation as FileDetailsEngine;
          if (call.method === "describe") return Promise.resolve(engine.describe(context));
          if (call.method === "inspect") return Promise.resolve(engine.inspect(call.params.request as FileDetailsRequest, context, signal));
          break;
        }
      }
      return Promise.reject(new JarvisError({ code: "capability.unknown", message: `不认识的服务方法 ${call.point}.${call.method}` }));
    };
    let pending: Promise<unknown>;
    try {
      pending = work();
    } catch (error) {
      pending = Promise.reject(error);
    }
    pending.then(
      (value) => respond({ ok: true, value: value ?? {} }),
      (error: unknown) => {
        const shape =
          error instanceof JarvisError
            ? { code: error.code, message: error.message, ...(error.detail !== undefined ? { detail: error.detail } : {}) }
            : { code: "host.failure" as const, message: error instanceof Error ? error.message : String(error) };
        this.log("error", `服务「${call.service}」的 ${call.method} 抛出了异常`, shape.message);
        respond({ ok: false, error: shape });
      },
    );
  }

  /**
   * 菜单栏事件落到 `defineExtension({ menuBar })` 的回调。与命令同一种收尾：回调抛错只记 error 日志——
   * 一次点选失败不该把后台会话拖垮，菜单还要接着用。
   */
  private handleMenuBar(event: MenuBarEvent): void {
    const handlers = this.definition?.menuBar;
    if (!handlers) {
      this.log("error", "manifest 入驻了菜单栏域，但 defineExtension 里没有 menuBar 的实现。", undefined);
      return;
    }
    const context: MenuBarContext = { granted: event.granted, preferences: event.preferences };
    let work: void | Promise<void>;
    try {
      switch (event.event) {
        case "start":
          work = handlers.start?.(context);
          break;
        case "open":
          work = handlers.open?.(context);
          break;
        case "select":
          work = handlers.select(context, event.itemId);
          break;
        case "press":
          work = handlers.press?.(context, event.statusItem, event.modifiers);
          break;
        default:
          // 未知的事件名（宿主比 SDK 新）照「未知 type 忽略」那条规矩处理。
          return;
      }
    } catch (error) {
      work = Promise.reject(error);
    }
    void Promise.resolve(work).then(
      () => this.requestUpdate(),
      (error: unknown) => this.log("error", `菜单栏的 ${event.event} 抛出了异常`, error instanceof Error ? error.message : String(error)),
    );
  }

  private dispatch(json: string): void {
    const event = JSON.parse(json) as HostEvent;
    const definition = this.definition;
    switch (event.type) {
      case "activate": {
        const surface = event.context.surface;
        this.activeSurface = surface;
        this.commandSummaries = event.context.commands ?? [];
        void Promise.resolve(this.surfaceDefinition(surface)?.activate?.(event.context)).then(() => this.commit());
        return;
      }
      case "deactivate": {
        const surface = this.activeSurface;
        this.activeSurface = null;
        this.handlers.clear();
        void this.surfaceDefinition(surface)?.deactivate?.();
        return;
      }
      case "settle": {
        const pending = this.pending.get(event.id);
        if (!pending) return;
        this.pending.delete(event.id);
        if (event.result.ok) pending.resolve(event.result.value);
        else pending.reject(new JarvisError(event.result.error));
        return;
      }
      case "ui": {
        const handler = this.handlers.get(event.handler);
        if (!handler) return;
        handler(event.payload);
        // 回调改了状态，默认认为界面要跟着变；没变时宿主 diff 出来是一棵一样的树，代价可忽略。
        this.requestUpdate();
        return;
      }
      case "command": {
        const handler = definition?.commands?.[event.context.id];
        if (!handler) {
          this.log("error", `manifest 声明了命令「${event.context.id}」，但 defineExtension 里没有它的处理函数。`, undefined);
          return;
        }
        void Promise.resolve(handler(event.context)).then(
          () => this.requestUpdate(),
          (error: unknown) => this.log("error", `命令「${event.context.id}」抛出了异常`, error instanceof Error ? error.message : String(error)),
        );
        return;
      }
      case "service": {
        this.handleService(event.call);
        return;
      }
      case "serviceCancel": {
        this.serviceSignals.get(event.callId)?.cancel();
        return;
      }
      case "subscription": {
        this.subscriptions.get(event.token)?.(event.payload);
        return;
      }
      case "menuBar": {
        this.handleMenuBar(event.menuBar);
        return;
      }
      case "preferencesChanged": {
        this.requestUpdate();
        return;
      }
      case "permissionsChanged": {
        for (const listener of [...this.permissionListeners]) {
          try {
            listener(event.granted);
          } catch (error) {
            this.log("error", "permissions.onChange 的回调抛错", error instanceof Error ? error.message : String(error));
          }
        }
        this.requestUpdate();
        return;
      }
    }
  }
}

const runtime = new Runtime();

/** 交出扩展定义。整个 bundle 只能调用一次。 */
export function defineExtension(definition: ExtensionDefinition): void {
  runtime.define(definition);
}

/**
 * 此刻的主网络接口（隐式、只读，jarvis-mac `specs/20261028-191224-git-push-error-proxy-dashboard-issue-links` P-3）：「Wi-Fi」「以太网」，或没有网络。
 * 不挂在 `jarvis` 上：那是一个对象，加一个成员会让每个扩展的产物都变一点；没用到它的扩展打包时这个函数被摇掉。
 * @returns 状态。
 */
export function networkStatus(): Promise<NetworkStatus> {
  return runtime.invoke<NetworkStatus>("network", "status", {});
}

function namespaced(namespace: string) {
  return <T>(method: string, params?: unknown) => runtime.invoke<T>(namespace, method, params ?? {});
}

function syncNamespaced(namespace: string) {
  return <T>(method: string, params?: unknown) => runtime.invokeSync<T>(namespace, method, params ?? {});
}

const call = {
  panel: namespaced("panel"),
  window: namespaced("window"),
  commands: namespaced("commands"),
  storage: namespaced("storage"),
  preferences: namespaced("preferences"),
  permissions: namespaced("permissions"),
  clipboard: namespaced("clipboard"),
  quickTransfer: namespaced("quickTransfer"),
  screenshot: namespaced("screenshot"),
  ocr: namespaced("ocr"),
  speech: namespaced("speech"),
  notifications: namespaced("notifications"),
  inbox: namespaced("inbox"),
  net: namespaced("net"),
  process: namespaced("process"),
  files: namespaced("files"),
  terminal: namespaced("terminal"),
  git: namespaced("git"),
  android: namespaced("android"),
  apps: namespaced("apps"),
  system: namespaced("system"),
  menuBar: namespaced("menuBar"),
  menuBarExtras: namespaced("menuBarExtras"),
  screens: namespaced("screens"),
  daemon: namespaced("daemon"),
  systemProxy: namespaced("systemProxy"),
  tunnel: namespaced("tunnel"),
  browser: namespaced("browser"),
  intercept: namespaced("intercept"),
  inputSources: namespaced("inputSources"),
  frontmostApp: namespaced("frontmostApp"),
  hud: namespaced("hud"),
  logStream: namespaced("logStream"),
};

const sync = {
  text: syncNamespaced("text"),
  host: syncNamespaced("host"),
};

/**
 * `process.run`：标准输出经订阅逐批推过来（`{ lines: string[] }`），进程结束时那次调用兑现。
 * 宿主保证**所有输出先于结果**到达——这条线上的事件按顺序进同一条队列。
 */
function runProcess(options: ProcessRunOptions): ProcessHandle {
  const token = runtime.token("process", "run");
  runtime.listen(token, (payload) => {
    const lines = (payload as { lines?: string[] }).lines ?? [];
    for (const line of lines) options.onLine?.(line);
  });
  // SDK 2.7 的三个选项只在给了的时候上线缆：没给就与 2.6 的请求一字不差。
  const params: Record<string, unknown> = { executable: options.executable, arguments: options.arguments, token };
  if (options.stdin !== undefined) params.stdin = options.stdin;
  if (options.directory !== undefined) params.directory = options.directory;
  if (options.output !== undefined) params.output = options.output;
  const result = runtime
    .invoke<ProcessResult>("process", "run", params)
    .finally(() => runtime.forget(token));
  let cancelled = false;
  return {
    result,
    cancel() {
      if (cancelled) return;
      cancelled = true;
      call.process("cancel", { token }).catch(() => undefined);
    },
  };
}

/** 扩展里那个全局对象的实现。类型见 `capabilities.ts`。`host` 与 `environment` 延迟到第一次读取才问宿主。 */
export const jarvis: Jarvis = {
  sdk: { version: sdkVersion },
  get host() {
    return sync.host<HostInfo>("info");
  },
  get environment() {
    return sync.host<EnvironmentInfo>("environment");
  },
  ui: {
    update: () => runtime.requestUpdate(),
    dismissPopover: () => runtime.invoke<void>("ui", "dismissPopover", {}),
  },
  panel: {
    hold(reason) {
      let released = false;
      const id = runtime.invoke<string>("panel", "hold", { reason });
      // 后台会话里 hold 会被拒（surface.unavailable）：那里没有面板可摁，拒了就当没摁。
      id.catch(() => undefined);
      return {
        release() {
          if (released) return;
          released = true;
          void id.then((handle) => call.panel("release", { handle })).catch(() => undefined);
        },
      };
    },
    collapse: () => call.panel("collapse"),
    present: () => call.panel("present"),
  },
  window: {
    open: () => call.window("open"),
  },
  commands: {
    // SDK 2.12：第二个参数可以是 `{ argument?, anchor? }`——弹窗挂在自己的一枚状态项下面。字符串照旧是参数。
    run: (id, argument) => {
      if (argument === undefined) return call.commands("run", { id });
      if (typeof argument === "string") return call.commands("run", { id, argument });
      return call.commands("run", {
        id,
        ...(argument.argument === undefined ? {} : { argument: argument.argument }),
        ...(argument.anchor === undefined ? {} : { anchor: { statusItem: argument.anchor.statusItem } }),
      });
    },
  },
  storage: {
    get: (key) => call.storage("get", { key }),
    set: (key, value) => call.storage("set", { key, value }),
    delete: (key) => call.storage("delete", { key }),
    keys: () => call.storage("keys"),
  },
  preferences: {
    get: (key) => call.preferences("get", { key }),
    all: () => call.preferences("all"),
    set: async (key, value) => {
      await call.preferences("set", { key, value });
    },
    onChange: (listener) => runtime.subscribe("preferences", "observe", listener as (payload: unknown) => void),
  },
  permissions: {
    granted: () => call.permissions("granted"),
    request: (ids) => call.permissions("request", { ids }),
    openSystemSettings: (kind) => call.permissions("openSystemSettings", { kind }),
    onChange: (listener) => runtime.onPermissions(listener as (granted: string[]) => void),
  },
  log: {
    debug: (message, data) => runtime.log("debug", message, data),
    info: (message, data) => runtime.log("info", message, data),
    warn: (message, data) => runtime.log("warn", message, data),
    error: (message, data) => runtime.log("error", message, data),
  },
  // 菜单栏域（SDK 2.9）：模型原样就是线缆上的 params，校验与上限在宿主。
  menuBar: {
    update: (model) => call.menuBar("update", model),
    // SDK 2.11：订阅自己的命名空间（`menuBarPointer.observe / unsubscribe`）——宿主按 types 只装要的那几种监听。
    observePointer: (types, listener) =>
      runtime.subscribe("menuBarPointer", "observe", listener as (payload: unknown) => void, { types: [...new Set(types)] }),
  },
  // SDK 2.11：菜单栏上的项、屏幕几何。
  menuBarExtras: {
    list: () => call.menuBarExtras("list"),
    observe: (listener) => runtime.subscribe("menuBarExtras", "observe", listener as (payload: unknown) => void),
    // SDK 2.12：截图、点开。
    capture: (ids) => call.menuBarExtras("capture", { ids: [...new Set(ids)] }),
    press: (id, options) => {
      const button = options?.button ?? "left";
      const onMenu = options?.onMenu;
      if (!onMenu) return call.menuBarExtras("press", { id, button });
      // 菜单开关推到这一次点开自己的 token 上；宿主在 closed / none 之后不再推，这边也就忘掉它，不需要退订。
      const token = runtime.token("menuBarExtras", "press");
      runtime.listen(token, (payload) => {
        const state = (payload as { state: MenuBarMenuState }).state;
        if (state !== "opened") runtime.forget(token);
        onMenu(state);
      });
      return call.menuBarExtras<MenuBarExtrasPressResult>("press", { id, button, token }).catch((error: unknown) => {
        runtime.forget(token);
        throw error;
      });
    },
    // SDK 2.16：挪到另一颗的左边 / 右边（jarvis-mac `specs/20261106-092550-menubar-arrange-from-toolbox` A-1）。
    move: (id, target) => {
      const params: Record<string, string> = { id };
      if (typeof target.before === "string") params.before = target.before;
      if (typeof target.after === "string") params.after = target.after;
      return call.menuBarExtras("move", params);
    },
  },
  screens: {
    list: () => call.screens("list"),
    observe: (listener) =>
      runtime.subscribe("screens", "observe", (payload) => (listener as (screens: ScreenInfo[]) => void)((payload as { screens: ScreenInfo[] }).screens)),
  },
  // SDK 2.13：输入源、前台应用、提示（jarvis-mac `specs/20261030-170731-input-source-switch-p1` N-1…N-3）。
  inputSources: {
    list: () => call.inputSources("list"),
    current: () => call.inputSources("current"),
    select: (id) => call.inputSources("select", { id }),
    observe: (listener) => runtime.subscribe("inputSources", "observe", listener as (payload: unknown) => void),
  },
  frontmostApp: {
    current: () => call.frontmostApp("current"),
    observe: (listener) => runtime.subscribe("frontmostApp", "observe", listener as (payload: unknown) => void),
  },
  hud: {
    show: async (options) => {
      await call.hud("show", {
        text: options.text,
        anchor: options.anchor,
        ...(options.symbol === undefined ? {} : { symbol: options.symbol }),
        ...(options.image === undefined ? {} : { image: options.image }),
        ...(options.monogram === undefined ? {} : { monogram: options.monogram }),
        ...(options.duration === undefined ? {} : { duration: options.duration }),
      });
    },
  },
  text: {
    base64: {
      encode: (text, options) => sync.text("base64.encode", { text, ...options }),
      decode: (text, options) => sync.text("base64.decode", { text, ...options }),
    },
    hash: {
      digest: (algorithm, text, options) => sync.text("hash.digest", { algorithm, text, ...options }),
    },
    language: {
      detect: (text, options) => sync.text("language.detect", { text, ...options }),
      displayName: (code) => sync.text("language.displayName", { code }),
    },
  },
  clipboard: {
    read: () => call.clipboard("read"),
    readImage: () => call.clipboard("readImage"),
    write: (text) => call.clipboard("write", { text }),
  },
  quickTransfer: {
    status: () => call.quickTransfer("status"),
    observe: (listener) => runtime.subscribe("quickTransfer", "observe", listener as (payload: unknown) => void),
    start: () => call.quickTransfer("start"),
    stop: () => call.quickTransfer("stop"),
    sendText: (text) => call.quickTransfer("sendText", { text }),
  },
  screenshot: {
    capture: (options) => call.screenshot("capture", options),
  },
  ocr: {
    recognize: (file, options) => call.ocr("recognize", { file, ...options }),
  },
  speech: {
    speak: (text, options) => call.speech("speak", { text, ...options }),
    stop: () => call.speech("stop"),
  },
  notifications: {
    post: (content) => call.notifications("post", content),
  },
  inbox: {
    post: (message) => call.inbox("post", message),
  },
  net: {
    fetch: (url, init) => call.net("fetch", { url, ...init }),
  },
  process: {
    locate: (executable) => call.process("locate", { executable }),
    run: runProcess,
  },
  files: {
    stat: (path) => call.files("stat", { path }),
    tail: (path, offset) => call.files("tail", { path, offset }),
    pick: (request) => call.files("pick", request ?? {}),
  },
  terminal: {
    run: (scriptId) => call.terminal("run", { id: scriptId }),
  },
  // 常驻进程（SDK 2.9）：入参原样上线缆，占位符展开、控制口校验都在宿主。
  daemon: {
    start: (request) => call.daemon("start", request),
    stop: (id) => call.daemon("stop", { id }),
    status: (id, executable) => call.daemon("status", executable === undefined ? { id } : { id, executable }),
    logs: (id) => call.daemon("logs", { id }),
    request: (request) => call.daemon("request", request),
    reload: (request) => call.daemon("reload", request),
    observe: (id, listener) => runtime.subscribe("daemon", "observe", listener as (payload: unknown) => void, { id }),
  },
  // 系统代理（SDK 2.9）：主机由宿主写死 127.0.0.1，扩展只给端口与例外。
  systemProxy: {
    status: () => call.systemProxy("status"),
    enable: (request) => call.systemProxy("enable", request),
    disable: () => call.systemProxy("disable"),
  },
  // TUN 增强模式（SDK 2.10）：入参原样上线缆；守卫、TUN 段、网络助手的安装都在宿主。
  tunnel: {
    status: (executable) => call.tunnel("status", executable === undefined ? {} : { executable }),
    start: (request) => call.tunnel("start", request),
    reload: (config) => call.tunnel("reload", { config }),
    stop: () => call.tunnel("stop"),
    logs: () => call.tunnel("logs"),
    request: (request) => call.tunnel("request", request),
    observe: (listener) => runtime.subscribe("tunnel", "observe", listener as (payload: unknown) => void),
  },
  // 悬浮球那一层（SDK 2.10）：模型原样就是 params——撤掉时线缆上是 null（不走 namespaced 那个 `?? {}`：{} 会被宿主当成一份坏模型）。
  orb: {
    update: (model) => runtime.invoke<void>("orb", "update", model),
  },
  browser: {
    activeTab: () => call.browser("activeTab"),
    // SDK 2.13（jarvis-mac `specs/20261030-234919-input-source-site-rules` S-1）：退订走 `browser.unsubscribe`。
    watchActiveTab: (listener) => runtime.subscribe("browser", "watchActiveTab", listener as (payload: unknown) => void),
  },
  // 拦截代理（SDK 2.19，jarvis-mac `specs/20261129-232136-proxy-mitm-rewrite-scripts` M-11）：退订走 `intercept.unsubscribe`。
  intercept: {
    start: (config) => call.intercept("start", config),
    update: (config) => call.intercept("update", config),
    stop: () => call.intercept("stop"),
    status: () => call.intercept("status"),
    trust: () => call.intercept("trust"),
    untrust: () => call.intercept("untrust"),
    watch: (listener) => runtime.subscribe("intercept", "watch", listener as (payload: unknown) => void),
  },
  git: {
    repositories: () => call.git("repositories"),
    hosting: {
      viewer: (options) => call.git("hosting.viewer", options ?? {}),
      query: (request) => call.git("hosting.query", request),
      mutate: (request) => call.git("hosting.mutate", request),
    },
  },
  // Android 操作域（SDK 2.4）：参数原样上线缆，校验（1…8 个包、设备是否 ready）在宿主那一侧。
  android: {
    devices: () => call.android("devices"),
    apps: (options) => call.android("apps", options),
    appDetails: (options) => call.android("appDetails", options),
    openTool: (options) => call.android("openTool", options),
    // SDK 2.17（jarvis-mac `specs/20261115-235803-logcat-extension-log-stream` L-1 / L-2）：行数边界、设备是否 ready 由宿主查。
    processes: (options) => call.android("processes", options),
    logcat: (options) => call.android("logcat", options),
  },
  // SDK 2.17（L-3）：句柄上的三个动作。订阅时带上是哪一条流（`{ stream, token }`），退订只带 `{ token }`——宿主按 token 找得到它。
  logStream: {
    clear: (stream) => call.logStream<void>("clear", { stream }),
    close: (stream) => call.logStream<void>("close", { stream }),
    observe: (stream, listener) => {
      const token = runtime.token("logStream", "observe");
      runtime.listen(token, listener as (payload: unknown) => void);
      runtime.invoke("logStream", "observe", { stream, token }).catch((error: unknown) => {
        runtime.forget(token);
        runtime.log("warn", "订阅 logStream.observe 被宿主拒绝", error instanceof Error ? error.message : String(error));
      });
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        runtime.forget(token);
        runtime.invoke("logStream", "unsubscribe", { token }).catch(() => undefined);
      };
    },
  },
  // 本机应用（SDK 2.5）：不收参数，扫哪几处由宿主定。
  apps: {
    list: () => call.apps("list"),
    // SDK 2.13：图标按需取，去重后上线缆（宿主拒绝重复）。
    icons: (bundleIds) => call.apps("icons", { bundleIds: [...new Set(bundleIds)] }),
  },
  system: {
    openURL: (url) => call.system("openURL", { url }),
    openExtensionSettings: () => call.system("openExtensionSettings"),
  },
};

/**
 * 等一会儿。
 *
 * **宿主的 JavaScript 环境里有 `setTimeout`，但没有 `setInterval`**：没有哪个扩展需要一个
 * 自己不会停的循环，而一个忘记 clear 的 interval 会在面板关掉之后继续醒着。
 *
 * 会话结束时宿主会把还没到点的定时器全部取消，因此这个 Promise 有可能**永远不 resolve**——
 * 那正是想要的：会话已经没了，接着往下跑的那段代码没有任何人在等它的结果。
 *
 * 上限由宿主定：单次 30s、同时挂起 64 个。超出时那一次调用被丢掉并记一条 warn。
 *
 * @param milliseconds 等多久。负数、NaN 与 Infinity 一律当 0（与浏览器一致，含义是"尽快"）。
 */
export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

export { ui, ocr };
