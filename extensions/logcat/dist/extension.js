// jarvis-extension bundle · logcat@1.1.0 · sdk 2.18.0 · 由 scripts/build-extension.mjs 生成，请勿手改
"use strict";
(() => {
  // sdk/src/capabilities.ts
  var JarvisError = class extends Error {
    constructor(shape) {
      super(shape.message);
      this.name = "JarvisError";
      this.code = shape.code;
      this.detail = shape.detail;
    }
  };

  // sdk/src/bridge.ts
  var bridgeProtocolVersion = 2;
  function eventName(propName) {
    return propName.length > 2 && propName.startsWith("on") ? propName[2].toLowerCase() + propName.slice(3) : propName;
  }
  function serialize(root, register) {
    const walk = (node) => {
      const props = {};
      const on = {};
      let children;
      for (const [name, value] of Object.entries(node)) {
        if (name === "kind" || name === "key") continue;
        if (name === "children" && Array.isArray(value)) {
          children = value.map(walk);
          continue;
        }
        if (typeof value === "function") {
          on[eventName(name)] = register(value);
          continue;
        }
        if (name === "actions" && Array.isArray(value)) {
          props[name] = value.map((action) => {
            const { onPress, ...rest } = action;
            return { ...rest, on: { press: register(onPress) } };
          });
          continue;
        }
        if (name === "action" && value && typeof value === "object" && "onPress" in value) {
          const { onPress, ...rest } = value;
          props[name] = { ...rest, on: { press: register(onPress) } };
          continue;
        }
        if ((name === "hoverCard" || name === "emptyState") && value && typeof value === "object") {
          props[name] = walk(value);
          continue;
        }
        props[name] = value;
      }
      const out = { kind: node.kind, props };
      if (node.key !== void 0) out.key = node.key;
      if (Object.keys(on).length > 0) out.on = on;
      if (children) out.children = children;
      return out;
    };
    return walk(root);
  }
  function countNodes(node) {
    let count = 1;
    for (const child of node.children ?? []) count += countNodes(child);
    for (const name of ["hoverCard", "emptyState"]) {
      const nested = node.props[name];
      if (nested && typeof nested === "object" && "kind" in nested) count += countNodes(nested);
    }
    return count;
  }

  // sdk/src/ui.ts
  var maximumNodesPerRender = 500;
  function make(kind) {
    return (props) => ({ kind, ...props });
  }
  var ui = {
    stack: make("stack"),
    scroll: make("scroll"),
    section: make("section"),
    hairline: () => ({ kind: "hairline" }),
    spacer: () => ({ kind: "spacer" }),
    text: make("text"),
    row: make("row"),
    readout: make("readout"),
    field: make("field"),
    editor: make("editor"),
    search: make("search"),
    segmented: make("segmented"),
    toggle: make("toggle"),
    chip: make("chip"),
    picker: make("picker"),
    button: make("button"),
    iconButton: make("iconButton"),
    copy: make("copy"),
    result: make("result"),
    progress: make("progress"),
    badge: make("badge"),
    note: make("note"),
    empty: make("empty"),
    list: make("list"),
    card: make("card"),
    symbol: make("symbol"),
    qrcode: make("qrcode"),
    swatch: make("swatch"),
    dropzone: make("dropzone"),
    keycap: make("keycap"),
    image: make("image"),
    chart: make("chart")
  };

  // sdk/src/layout.ts
  var layout = {
    /** 侧栏导航（只许做根）。 */
    sidebar: (props) => ({ kind: "sidebar", ...props }),
    /** 自适应网格。 */
    grid: (props) => ({ kind: "grid", ...props }),
    /** 表格。 */
    table: (props) => ({ kind: "table", ...props }),
    /** 堆叠柱。 */
    bars: (props) => ({ kind: "bars", ...props }),
    /** 宿主画的偏好控件。 */
    preference: (props) => ({ kind: "preference", ...props }),
    /** 窗口一页的页头（jarvis-mac `specs/20261029-082059-proxy-window-desktop-layout` D-2，宿主 ≥ 3.3.1）。 */
    header: (props) => ({ kind: "header", ...props }),
    /** 分道拖排（SDK 2.16，jarvis-mac `specs/20261106-092550-menubar-arrange-from-toolbox` A-2，宿主 ≥ 3.3.7）。 */
    lanes: (props) => ({ kind: "lanes", ...props }),
    /** 画一条宿主的日志流（SDK 2.17，jarvis-mac `specs/20261115-235803-logcat-extension-log-stream` L-4，宿主 ≥ 3.3.7）。 */
    logView: (props) => ({ kind: "logView", ...props }),
    /** 一枚筛选 chip（SDK 2.18，jarvis-mac `specs/20261116-175127-logcat-filter-chips` F-2，宿主 ≥ 3.3.8）。 */
    filter: (props) => ({ kind: "filter", ...props }),
    /** 「添加筛选」（SDK 2.18，F-3，宿主 ≥ 3.3.8）。 */
    filterAdd: (props) => ({ kind: "filterAdd", ...props })
  };

  // sdk/src/index.ts
  var sdkVersion = "2.18.0";
  var Cancellation = class {
    constructor() {
      this.listeners = [];
      this.fired = false;
    }
    get cancelled() {
      return this.fired;
    }
    onCancel(listener) {
      if (this.fired) {
        listener();
        return;
      }
      this.listeners.push(listener);
    }
    cancel() {
      if (this.fired) return;
      this.fired = true;
      const listeners = this.listeners;
      this.listeners = [];
      for (const listener of listeners) listener();
    }
  };
  var Runtime = class {
    constructor() {
      this.definition = null;
      this.nextRequestId = 1;
      this.generation = 0;
      this.pending = /* @__PURE__ */ new Map();
      this.handlers = /* @__PURE__ */ new Map();
      this.subscriptions = /* @__PURE__ */ new Map();
      /** `jarvis.permissions.onChange` 的监听者（SDK 2.13）：只在本地听宿主已有的 `permissionsChanged`，不上线缆。 */
      this.permissionListeners = /* @__PURE__ */ new Set();
      this.serviceSignals = /* @__PURE__ */ new Map();
      this.updateQueued = false;
      /** 此刻开着的那一面；`null` = 一面都没有，`render()` 不会被调。 */
      this.activeSurface = null;
      this.commandSummaries = [];
      this.hostRef = null;
      this.registered = false;
    }
    host() {
      if (this.hostRef) return this.hostRef;
      const host = globalThis.__jarvisHost;
      if (!host) {
        throw new Error("\u627E\u4E0D\u5230 __jarvisHost\uFF1A\u8FD9\u6BB5\u4EE3\u7801\u53EA\u80FD\u5728 Jarvis \u7684\u6269\u5C55\u8FD0\u884C\u65F6\u91CC\u6267\u884C\uFF08\u5355\u6D4B\u8BF7\u5148 createTestHost()\uFF09\u3002");
      }
      this.hostRef = host;
      return host;
    }
    /** 把 `dispatch` 挂到全局。幂等。 */
    ensureRegistered() {
      if (this.registered) return;
      globalThis.__jarvisRuntime = { dispatch: (json) => this.dispatch(json) };
      this.registered = true;
    }
    define(definition) {
      if (this.definition) {
        throw new Error("defineExtension() \u53EA\u80FD\u8C03\u7528\u4E00\u6B21\uFF1A\u5BBF\u4E3B\u53EA\u8BA4\u4E00\u4E2A\u5165\u53E3\u3002");
      }
      this.definition = definition;
      this.ensureRegistered();
    }
    /** 让宿主再调一次 render。同一拍里的多次请求合并成一次提交；一面都没开着时是空操作。 */
    requestUpdate() {
      if (this.updateQueued || !this.activeSurface) return;
      this.updateQueued = true;
      Promise.resolve().then(() => {
        this.updateQueued = false;
        this.commit();
      });
    }
    invoke(namespace, method, params) {
      this.ensureRegistered();
      const id = this.nextRequestId++;
      const request = { protocol: bridgeProtocolVersion, id, namespace, method, params };
      return new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.host().invoke(JSON.stringify(request));
      });
    }
    invokeSync(namespace, method, params) {
      const request = { protocol: bridgeProtocolVersion, id: 0, namespace, method, params };
      const result = JSON.parse(this.host().invokeSync(JSON.stringify(request)));
      if (result.ok) return result.value;
      throw new JarvisError(result.error);
    }
    /** 新的订阅 token。 */
    token(namespace, method) {
      return `${namespace}.${method}#${this.nextRequestId++}`;
    }
    /** 收这个 token 上的订阅事件。 */
    listen(token, listener) {
      this.subscriptions.set(token, listener);
    }
    /**
     * 听授权变化（SDK 2.13）。监听者抛错只记日志，不影响别的监听者与重画。
     * @param listener 授权变了就调，带此刻的授权。
     * @returns 退订。
     */
    onPermissions(listener) {
      this.permissionListeners.add(listener);
      return () => {
        this.permissionListeners.delete(listener);
      };
    }
    /** 不再收这个 token 上的事件。 */
    forget(token) {
      this.subscriptions.delete(token);
    }
    /**
     * 订阅宿主事件。宿主拒绝订阅（没授权、没这个能力）时**不抛到扩展里**：一条被拒的订阅只是收不到事件，
     * 让它变成未处理的 rejection 会把整个上下文拖垮。拒绝记一条 warn 日志。
     *
     * `params`（SDK 2.9）是订阅的对象——`daemon.observe` 要说订的是哪一个常驻进程（`{ id }`）。它同时随订阅与退订上线缆，
     * 宿主据此找到那一个进程的订阅者表，不必反查 token 属于谁；不给时线缆上只有 `{ token }`，与 2.8 一字不差。
     */
    subscribe(namespace, method, listener, params = {}) {
      const token = this.token(namespace, method);
      this.listen(token, listener);
      this.invoke(namespace, method, { ...params, token }).catch((error) => {
        this.forget(token);
        this.log("warn", `\u8BA2\u9605 ${namespace}.${method} \u88AB\u5BBF\u4E3B\u62D2\u7EDD`, error instanceof Error ? error.message : String(error));
      });
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        this.forget(token);
        this.invoke(namespace, "unsubscribe", { ...params, token }).catch(() => void 0);
      };
    }
    log(level, message, data) {
      this.host().log(level, message, data === void 0 ? null : JSON.stringify(data));
    }
    /** 开着的那一面的定义：弹窗与窗口没给时退回工具箱页面。 */
    surfaceDefinition(surface) {
      const definition = this.definition;
      if (surface === "popover" && definition?.popover) return definition.popover;
      if (surface === "window" && definition?.window) return definition.window;
      return definition?.toolbox;
    }
    /** 此刻那一面的树：自定义的那一面，或按命令清单画的默认页。 */
    renderSurface() {
      const page2 = this.surfaceDefinition(this.activeSurface);
      if (page2) return page2.render();
      return ui.scroll({
        children: [
          ui.section({
            title: "\u547D\u4EE4 \xB7 COMMANDS",
            children: this.commandSummaries.length ? this.commandSummaries.map(
              (command) => ui.row({
                key: command.id,
                symbol: command.presentation === "silent" ? "bolt" : "rectangle.and.text.magnifyingglass",
                title: command.title,
                subtitle: command.hotkey ? `\u5FEB\u6377\u952E ${command.hotkey}` : command.slash ? `\u6307\u4EE4 ${command.slash}` : command.description ?? "\u5728\u8FD9\u91CC\u8FD0\u884C",
                onPress: () => void jarvis.commands.run(command.id)
              })
            ) : [ui.empty({ symbol: "bolt.slash", title: "\u8FD9\u4E2A\u6269\u5C55\u6CA1\u6709\u547D\u4EE4", hint: "\u5B83\u65E2\u6CA1\u6709\u9875\u9762\u4E5F\u6CA1\u6709\u547D\u4EE4\u3002" })]
          })
        ]
      });
    }
    commit() {
      const surface = this.activeSurface;
      if (!this.definition || !surface) return;
      this.handlers.clear();
      const register = (fn) => {
        const handlerId = `h${this.handlers.size + 1}`;
        this.handlers.set(handlerId, fn);
        return handlerId;
      };
      const root = serialize(this.renderSurface(), register);
      const count = countNodes(root);
      if (count > maximumNodesPerRender) {
        throw new Error(`\u4E00\u6B21 render \u63D0\u4EA4\u4E86 ${count} \u4E2A\u8282\u70B9\uFF0C\u4E0A\u9650 ${maximumNodesPerRender}\u3002`);
      }
      this.generation += 1;
      this.host().commit(JSON.stringify({ protocol: bridgeProtocolVersion, generation: this.generation, surface, root }));
    }
    /** 宿主调一次服务。结果与进度都经隐式调用交回去；这里不抛任何东西。 */
    handleService(call2) {
      const implementation = this.definition?.services?.[call2.service];
      const respond = (result) => {
        this.serviceSignals.delete(call2.callId);
        this.invoke("service", "resolve", { callId: call2.callId, result }).catch(() => void 0);
      };
      if (!implementation) {
        respond({ ok: false, error: { code: "capability.unknown", message: `defineExtension \u91CC\u6CA1\u6709\u670D\u52A1\u300C${call2.service}\u300D\u7684\u5B9E\u73B0\u3002` } });
        return;
      }
      const context = { preferences: call2.params.preferences, granted: call2.params.granted };
      const signal = new Cancellation();
      this.serviceSignals.set(call2.callId, signal);
      const work = () => {
        switch (call2.point) {
          case "junkClean.engine": {
            const engine = implementation;
            switch (call2.method) {
              case "status":
                return Promise.resolve(engine.status(context));
              case "run":
                return engine.run(
                  context,
                  (progress) => {
                    if (signal.cancelled) return;
                    this.invoke("service", "progress", { callId: call2.callId, progress }).catch(() => void 0);
                  },
                  signal
                );
              case "action":
                return Promise.resolve(engine.action ? engine.action(call2.params.actionId ?? "", context) : {});
            }
            break;
          }
          case "project.engine": {
            const engine = implementation;
            const request = call2.params.request ?? {};
            switch (call2.method) {
              case "describe":
                return Promise.resolve(engine.describe(context));
              case "listProjects":
                return engine.listProjects(request, context, signal);
              case "readSchema":
                return engine.readSchema(request, context, signal);
              case "readItems":
                return engine.readItems(request, context, signal);
              case "applyEdit":
                return engine.applyEdit(request, context, signal);
              case "createField":
                if (!engine.createField) break;
                return engine.createField(request, context, signal);
              case "createOption":
                if (!engine.createOption) break;
                return engine.createOption(request, context, signal);
              case "createIteration":
                if (!engine.createIteration) break;
                return engine.createIteration(request, context, signal);
              case "createItem":
                if (!engine.createItem) break;
                return engine.createItem(request, context, signal);
              case "addItem":
                if (!engine.addItem) break;
                return engine.addItem(request, context, signal);
              case "removeItem":
                if (!engine.removeItem) break;
                return engine.removeItem(request, context, signal);
              case "deleteIssue":
                if (!engine.deleteIssue) break;
                return engine.deleteIssue(request, context, signal);
            }
            break;
          }
          case "launcher.apps": {
            const engine = implementation;
            if (call2.method === "catalog") return Promise.resolve(engine.catalog(context));
            break;
          }
          case "code.format": {
            const engine = implementation;
            if (call2.method === "describe") return Promise.resolve(engine.describe(context));
            if (call2.method === "format") return engine.format(call2.params.request, context, signal);
            break;
          }
          case "code.highlight": {
            const engine = implementation;
            if (call2.method === "describe") return Promise.resolve(engine.describe(context));
            if (call2.method === "highlight") return Promise.resolve(engine.highlight(call2.params.request, context, signal));
            break;
          }
          case "files.actions": {
            const engine = implementation;
            if (call2.method === "describe") return Promise.resolve(engine.describe(context));
            if (call2.method === "run") {
              return engine.run(
                call2.params.request,
                context,
                (progress) => {
                  if (signal.cancelled) return;
                  this.invoke("service", "progress", { callId: call2.callId, progress }).catch(() => void 0);
                },
                signal
              );
            }
            break;
          }
          case "files.details": {
            const engine = implementation;
            if (call2.method === "describe") return Promise.resolve(engine.describe(context));
            if (call2.method === "inspect") return Promise.resolve(engine.inspect(call2.params.request, context, signal));
            break;
          }
        }
        return Promise.reject(new JarvisError({ code: "capability.unknown", message: `\u4E0D\u8BA4\u8BC6\u7684\u670D\u52A1\u65B9\u6CD5 ${call2.point}.${call2.method}` }));
      };
      let pending;
      try {
        pending = work();
      } catch (error) {
        pending = Promise.reject(error);
      }
      pending.then(
        (value) => respond({ ok: true, value: value ?? {} }),
        (error) => {
          const shape = error instanceof JarvisError ? { code: error.code, message: error.message, ...error.detail !== void 0 ? { detail: error.detail } : {} } : { code: "host.failure", message: error instanceof Error ? error.message : String(error) };
          this.log("error", `\u670D\u52A1\u300C${call2.service}\u300D\u7684 ${call2.method} \u629B\u51FA\u4E86\u5F02\u5E38`, shape.message);
          respond({ ok: false, error: shape });
        }
      );
    }
    /**
     * 菜单栏事件落到 `defineExtension({ menuBar })` 的回调。与命令同一种收尾：回调抛错只记 error 日志——
     * 一次点选失败不该把后台会话拖垮，菜单还要接着用。
     */
    handleMenuBar(event) {
      const handlers = this.definition?.menuBar;
      if (!handlers) {
        this.log("error", "manifest \u5165\u9A7B\u4E86\u83DC\u5355\u680F\u57DF\uFF0C\u4F46 defineExtension \u91CC\u6CA1\u6709 menuBar \u7684\u5B9E\u73B0\u3002", void 0);
        return;
      }
      const context = { granted: event.granted, preferences: event.preferences };
      let work;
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
            return;
        }
      } catch (error) {
        work = Promise.reject(error);
      }
      void Promise.resolve(work).then(
        () => this.requestUpdate(),
        (error) => this.log("error", `\u83DC\u5355\u680F\u7684 ${event.event} \u629B\u51FA\u4E86\u5F02\u5E38`, error instanceof Error ? error.message : String(error))
      );
    }
    dispatch(json) {
      const event = JSON.parse(json);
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
          this.requestUpdate();
          return;
        }
        case "command": {
          const handler = definition?.commands?.[event.context.id];
          if (!handler) {
            this.log("error", `manifest \u58F0\u660E\u4E86\u547D\u4EE4\u300C${event.context.id}\u300D\uFF0C\u4F46 defineExtension \u91CC\u6CA1\u6709\u5B83\u7684\u5904\u7406\u51FD\u6570\u3002`, void 0);
            return;
          }
          void Promise.resolve(handler(event.context)).then(
            () => this.requestUpdate(),
            (error) => this.log("error", `\u547D\u4EE4\u300C${event.context.id}\u300D\u629B\u51FA\u4E86\u5F02\u5E38`, error instanceof Error ? error.message : String(error))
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
              this.log("error", "permissions.onChange \u7684\u56DE\u8C03\u629B\u9519", error instanceof Error ? error.message : String(error));
            }
          }
          this.requestUpdate();
          return;
        }
      }
    }
  };
  var runtime = new Runtime();
  function defineExtension(definition) {
    runtime.define(definition);
  }
  function namespaced(namespace) {
    return (method, params) => runtime.invoke(namespace, method, params ?? {});
  }
  function syncNamespaced(namespace) {
    return (method, params) => runtime.invokeSync(namespace, method, params ?? {});
  }
  var call = {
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
    inputSources: namespaced("inputSources"),
    frontmostApp: namespaced("frontmostApp"),
    hud: namespaced("hud"),
    logStream: namespaced("logStream")
  };
  var sync = {
    text: syncNamespaced("text"),
    host: syncNamespaced("host")
  };
  function runProcess(options) {
    const token = runtime.token("process", "run");
    runtime.listen(token, (payload) => {
      const lines = payload.lines ?? [];
      for (const line of lines) options.onLine?.(line);
    });
    const params = { executable: options.executable, arguments: options.arguments, token };
    if (options.stdin !== void 0) params.stdin = options.stdin;
    if (options.directory !== void 0) params.directory = options.directory;
    if (options.output !== void 0) params.output = options.output;
    const result = runtime.invoke("process", "run", params).finally(() => runtime.forget(token));
    let cancelled = false;
    return {
      result,
      cancel() {
        if (cancelled) return;
        cancelled = true;
        call.process("cancel", { token }).catch(() => void 0);
      }
    };
  }
  var jarvis = {
    sdk: { version: sdkVersion },
    get host() {
      return sync.host("info");
    },
    get environment() {
      return sync.host("environment");
    },
    ui: {
      update: () => runtime.requestUpdate(),
      dismissPopover: () => runtime.invoke("ui", "dismissPopover", {})
    },
    panel: {
      hold(reason) {
        let released = false;
        const id = runtime.invoke("panel", "hold", { reason });
        id.catch(() => void 0);
        return {
          release() {
            if (released) return;
            released = true;
            void id.then((handle) => call.panel("release", { handle })).catch(() => void 0);
          }
        };
      },
      collapse: () => call.panel("collapse"),
      present: () => call.panel("present")
    },
    window: {
      open: () => call.window("open")
    },
    commands: {
      // SDK 2.12：第二个参数可以是 `{ argument?, anchor? }`——弹窗挂在自己的一枚状态项下面。字符串照旧是参数。
      run: (id, argument) => {
        if (argument === void 0) return call.commands("run", { id });
        if (typeof argument === "string") return call.commands("run", { id, argument });
        return call.commands("run", {
          id,
          ...argument.argument === void 0 ? {} : { argument: argument.argument },
          ...argument.anchor === void 0 ? {} : { anchor: { statusItem: argument.anchor.statusItem } }
        });
      }
    },
    storage: {
      get: (key) => call.storage("get", { key }),
      set: (key, value) => call.storage("set", { key, value }),
      delete: (key) => call.storage("delete", { key }),
      keys: () => call.storage("keys")
    },
    preferences: {
      get: (key) => call.preferences("get", { key }),
      all: () => call.preferences("all"),
      set: async (key, value) => {
        await call.preferences("set", { key, value });
      },
      onChange: (listener) => runtime.subscribe("preferences", "observe", listener)
    },
    permissions: {
      granted: () => call.permissions("granted"),
      request: (ids) => call.permissions("request", { ids }),
      openSystemSettings: (kind) => call.permissions("openSystemSettings", { kind }),
      onChange: (listener) => runtime.onPermissions(listener)
    },
    log: {
      debug: (message, data) => runtime.log("debug", message, data),
      info: (message, data) => runtime.log("info", message, data),
      warn: (message, data) => runtime.log("warn", message, data),
      error: (message, data) => runtime.log("error", message, data)
    },
    // 菜单栏域（SDK 2.9）：模型原样就是线缆上的 params，校验与上限在宿主。
    menuBar: {
      update: (model) => call.menuBar("update", model),
      // SDK 2.11：订阅自己的命名空间（`menuBarPointer.observe / unsubscribe`）——宿主按 types 只装要的那几种监听。
      observePointer: (types, listener) => runtime.subscribe("menuBarPointer", "observe", listener, { types: [...new Set(types)] })
    },
    // SDK 2.11：菜单栏上的项、屏幕几何。
    menuBarExtras: {
      list: () => call.menuBarExtras("list"),
      observe: (listener) => runtime.subscribe("menuBarExtras", "observe", listener),
      // SDK 2.12：截图、点开。
      capture: (ids) => call.menuBarExtras("capture", { ids: [...new Set(ids)] }),
      press: (id, options) => {
        const button = options?.button ?? "left";
        const onMenu = options?.onMenu;
        if (!onMenu) return call.menuBarExtras("press", { id, button });
        const token = runtime.token("menuBarExtras", "press");
        runtime.listen(token, (payload) => {
          const state = payload.state;
          if (state !== "opened") runtime.forget(token);
          onMenu(state);
        });
        return call.menuBarExtras("press", { id, button, token }).catch((error) => {
          runtime.forget(token);
          throw error;
        });
      },
      // SDK 2.16：挪到另一颗的左边 / 右边（jarvis-mac `specs/20261106-092550-menubar-arrange-from-toolbox` A-1）。
      move: (id, target) => {
        const params = { id };
        if (typeof target.before === "string") params.before = target.before;
        if (typeof target.after === "string") params.after = target.after;
        return call.menuBarExtras("move", params);
      }
    },
    screens: {
      list: () => call.screens("list"),
      observe: (listener) => runtime.subscribe("screens", "observe", (payload) => listener(payload.screens))
    },
    // SDK 2.13：输入源、前台应用、提示（jarvis-mac `specs/20261030-170731-input-source-switch-p1` N-1…N-3）。
    inputSources: {
      list: () => call.inputSources("list"),
      current: () => call.inputSources("current"),
      select: (id) => call.inputSources("select", { id }),
      observe: (listener) => runtime.subscribe("inputSources", "observe", listener)
    },
    frontmostApp: {
      current: () => call.frontmostApp("current"),
      observe: (listener) => runtime.subscribe("frontmostApp", "observe", listener)
    },
    hud: {
      show: async (options) => {
        await call.hud("show", {
          text: options.text,
          anchor: options.anchor,
          ...options.symbol === void 0 ? {} : { symbol: options.symbol },
          ...options.image === void 0 ? {} : { image: options.image },
          ...options.monogram === void 0 ? {} : { monogram: options.monogram },
          ...options.duration === void 0 ? {} : { duration: options.duration }
        });
      }
    },
    text: {
      base64: {
        encode: (text, options) => sync.text("base64.encode", { text, ...options }),
        decode: (text, options) => sync.text("base64.decode", { text, ...options })
      },
      hash: {
        digest: (algorithm, text, options) => sync.text("hash.digest", { algorithm, text, ...options })
      },
      language: {
        detect: (text, options) => sync.text("language.detect", { text, ...options }),
        displayName: (code) => sync.text("language.displayName", { code })
      }
    },
    clipboard: {
      read: () => call.clipboard("read"),
      readImage: () => call.clipboard("readImage"),
      write: (text) => call.clipboard("write", { text })
    },
    quickTransfer: {
      status: () => call.quickTransfer("status"),
      observe: (listener) => runtime.subscribe("quickTransfer", "observe", listener),
      start: () => call.quickTransfer("start"),
      stop: () => call.quickTransfer("stop"),
      sendText: (text) => call.quickTransfer("sendText", { text })
    },
    screenshot: {
      capture: (options) => call.screenshot("capture", options)
    },
    ocr: {
      recognize: (file, options) => call.ocr("recognize", { file, ...options })
    },
    speech: {
      speak: (text, options) => call.speech("speak", { text, ...options }),
      stop: () => call.speech("stop")
    },
    notifications: {
      post: (content) => call.notifications("post", content)
    },
    inbox: {
      post: (message) => call.inbox("post", message)
    },
    net: {
      fetch: (url, init) => call.net("fetch", { url, ...init })
    },
    process: {
      locate: (executable) => call.process("locate", { executable }),
      run: runProcess
    },
    files: {
      stat: (path) => call.files("stat", { path }),
      tail: (path, offset) => call.files("tail", { path, offset }),
      pick: (request) => call.files("pick", request ?? {})
    },
    terminal: {
      run: (scriptId) => call.terminal("run", { id: scriptId })
    },
    // 常驻进程（SDK 2.9）：入参原样上线缆，占位符展开、控制口校验都在宿主。
    daemon: {
      start: (request) => call.daemon("start", request),
      stop: (id) => call.daemon("stop", { id }),
      status: (id, executable) => call.daemon("status", executable === void 0 ? { id } : { id, executable }),
      logs: (id) => call.daemon("logs", { id }),
      request: (request) => call.daemon("request", request),
      reload: (request) => call.daemon("reload", request),
      observe: (id, listener) => runtime.subscribe("daemon", "observe", listener, { id })
    },
    // 系统代理（SDK 2.9）：主机由宿主写死 127.0.0.1，扩展只给端口与例外。
    systemProxy: {
      status: () => call.systemProxy("status"),
      enable: (request) => call.systemProxy("enable", request),
      disable: () => call.systemProxy("disable")
    },
    // TUN 增强模式（SDK 2.10）：入参原样上线缆；守卫、TUN 段、网络助手的安装都在宿主。
    tunnel: {
      status: (executable) => call.tunnel("status", executable === void 0 ? {} : { executable }),
      start: (request) => call.tunnel("start", request),
      reload: (config) => call.tunnel("reload", { config }),
      stop: () => call.tunnel("stop"),
      logs: () => call.tunnel("logs"),
      request: (request) => call.tunnel("request", request),
      observe: (listener) => runtime.subscribe("tunnel", "observe", listener)
    },
    // 悬浮球那一层（SDK 2.10）：模型原样就是 params——撤掉时线缆上是 null（不走 namespaced 那个 `?? {}`：{} 会被宿主当成一份坏模型）。
    orb: {
      update: (model) => runtime.invoke("orb", "update", model)
    },
    browser: {
      activeTab: () => call.browser("activeTab"),
      // SDK 2.13（jarvis-mac `specs/20261030-234919-input-source-site-rules` S-1）：退订走 `browser.unsubscribe`。
      watchActiveTab: (listener) => runtime.subscribe("browser", "watchActiveTab", listener)
    },
    git: {
      repositories: () => call.git("repositories"),
      hosting: {
        viewer: (options) => call.git("hosting.viewer", options ?? {}),
        query: (request) => call.git("hosting.query", request),
        mutate: (request) => call.git("hosting.mutate", request)
      }
    },
    // Android 操作域（SDK 2.4）：参数原样上线缆，校验（1…8 个包、设备是否 ready）在宿主那一侧。
    android: {
      devices: () => call.android("devices"),
      apps: (options) => call.android("apps", options),
      appDetails: (options) => call.android("appDetails", options),
      openTool: (options) => call.android("openTool", options),
      // SDK 2.17（jarvis-mac `specs/20261115-235803-logcat-extension-log-stream` L-1 / L-2）：行数边界、设备是否 ready 由宿主查。
      processes: (options) => call.android("processes", options),
      logcat: (options) => call.android("logcat", options)
    },
    // SDK 2.17（L-3）：句柄上的三个动作。订阅时带上是哪一条流（`{ stream, token }`），退订只带 `{ token }`——宿主按 token 找得到它。
    logStream: {
      clear: (stream) => call.logStream("clear", { stream }),
      close: (stream) => call.logStream("close", { stream }),
      observe: (stream, listener) => {
        const token = runtime.token("logStream", "observe");
        runtime.listen(token, listener);
        runtime.invoke("logStream", "observe", { stream, token }).catch((error) => {
          runtime.forget(token);
          runtime.log("warn", "\u8BA2\u9605 logStream.observe \u88AB\u5BBF\u4E3B\u62D2\u7EDD", error instanceof Error ? error.message : String(error));
        });
        let active = true;
        return () => {
          if (!active) return;
          active = false;
          runtime.forget(token);
          runtime.invoke("logStream", "unsubscribe", { token }).catch(() => void 0);
        };
      }
    },
    // 本机应用（SDK 2.5）：不收参数，扫哪几处由宿主定。
    apps: {
      list: () => call.apps("list"),
      // SDK 2.13：图标按需取，去重后上线缆（宿主拒绝重复）。
      icons: (bundleIds) => call.apps("icons", { bundleIds: [...new Set(bundleIds)] })
    },
    system: {
      openURL: (url) => call.system("openURL", { url }),
      openExtensionSettings: () => call.system("openExtensionSettings")
    }
  };
  function sleep(milliseconds) {
    return new Promise((resolve) => {
      setTimeout(resolve, milliseconds);
    });
  }

  // extensions/logcat/src/model.ts
  var levelOrder = ["V", "D", "I", "W", "E", "F"];
  var limits = { tags: 16, text: 200 };
  var devicePollMs = 3e3;
  var processPollMs = 5e3;
  var maximumTrackedPids = 64;
  var maximumProcessOptions = 200;
  var bufferLineChoices = [
    { value: "1000", title: "1,000 \u884C" },
    { value: "5000", title: "5,000 \u884C" },
    { value: "10000", title: "1 \u4E07\u884C" },
    { value: "20000", title: "2 \u4E07\u884C" },
    { value: "50000", title: "5 \u4E07\u884C" },
    { value: "100000", title: "10 \u4E07\u884C" }
  ];
  var defaultBufferLines = 1e4;
  function bufferLinesFrom(raw) {
    const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
    return bufferLineChoices.some((choice) => Number(choice.value) === value) ? value : defaultBufferLines;
  }
  function chooseSerial(devices, current, sticky = false) {
    const present = current === null ? void 0 : devices.find((device) => device.serial === current);
    if (present?.ready) return current;
    if (current !== null && sticky) return current;
    const ready = devices.find((device) => device.ready);
    if (ready) return ready.serial;
    return present ? current : devices[0]?.serial ?? null;
  }
  function deviceIssue(device) {
    switch (device.state) {
      case "unauthorized":
        return { title: `${device.name} \u8FD8\u6CA1\u5141\u8BB8\u8FD9\u53F0\u7535\u8111\u8C03\u8BD5`, hint: "\u5728\u624B\u673A\u4E0A\u5141\u8BB8 USB \u8C03\u8BD5\uFF1B\u5141\u8BB8\u4E4B\u540E\u8FD9\u91CC\u81EA\u5DF1\u63A5\u4E0A" };
      case "offline":
        return { title: `${device.name} \u79BB\u7EBF`, hint: "\u91CD\u65B0\u63D2\u4E00\u6B21 USB \u7EBF\uFF0C\u6216\u5728\u624B\u673A\u4E0A\u5173\u6389\u518D\u6253\u5F00 USB \u8C03\u8BD5" };
      default:
        return { title: `${device.name} \u6B64\u523B\u8BFB\u4E0D\u4E86\u65E5\u5FD7`, hint: "\u5B83\u4E0D\u5728\u6B63\u5E38\u5F00\u673A\u7684\u7CFB\u7EDF\u91CC\uFF08recovery\u3001sideload \u4E4B\u7C7B\uFF09\uFF1B\u5F00\u673A\u8FDB\u7CFB\u7EDF\u540E\u8FD9\u91CC\u81EA\u5DF1\u63A5\u4E0A" };
    }
  }
  function belongsTo(candidate, selected) {
    return candidate === selected || candidate.startsWith(`${selected}:`);
  }
  function trackPids(tracked, processes, selected) {
    const next = [...tracked];
    for (const process of processes) {
      if (belongsTo(process.name, selected) && !next.includes(process.pid)) next.push(process.pid);
    }
    return next.length > maximumTrackedPids ? next.slice(next.length - maximumTrackedPids) : next;
  }
  var allProcesses = "";
  function processOptions(processes, selected) {
    const options = [{ value: allProcesses, title: "\u5168\u90E8\u8FDB\u7A0B" }];
    const byName = (lhs, rhs) => lhs.name.localeCompare(rhs.name) || lhs.pid - rhs.pid;
    const list = [...processes ?? []];
    const seen = /* @__PURE__ */ new Set();
    const ordered = [...list.filter((process) => process.app).sort(byName), ...list.filter((process) => !process.app).sort(byName)];
    for (const process of ordered) {
      if (options.length >= maximumProcessOptions) break;
      if (seen.has(process.name)) continue;
      seen.add(process.name);
      options.push({ value: process.name, title: `${process.name} (${process.pid})`, detail: process.user });
    }
    if (selected !== null && selected !== allProcesses && !seen.has(selected)) {
      options.splice(1, 0, { value: selected, title: `${selected}\uFF08\u672A\u8FD0\u884C\uFF09` });
    }
    return options;
  }
  function isTagFilter(filter) {
    return "values" in filter;
  }
  var filterCatalog = [
    { kind: "tags", title: "\u6807\u7B7E", help: "\u6807\u7B7E\u5305\u542B\u5176\u4E2D\u4EFB\u610F\u4E00\u4E2A\u7684\u884C\uFF08\u4E0D\u5206\u5927\u5C0F\u5199\uFF09\uFF1B\u5019\u9009\u6765\u81EA\u7559\u7740\u7684\u8FD9\u4E9B\u884C\uFF0C\u4E5F\u53EF\u4EE5\u76F4\u63A5\u6572" },
    { kind: "excludeTags", title: "\u6392\u9664\u6807\u7B7E", help: "\u6807\u7B7E\u5305\u542B\u5176\u4E2D\u4EFB\u610F\u4E00\u4E2A\u7684\u884C\u4E0D\u663E\u793A\uFF08\u4E0D\u5206\u5927\u5C0F\u5199\uFF09" },
    { kind: "text", title: "\u6B63\u6587\u5305\u542B", help: "\u53EA\u770B\u6B63\u6587\u91CC\u5305\u542B\u8FD9\u4E32\u5B57\u7684\u884C\uFF08\u4E0D\u5206\u5927\u5C0F\u5199\uFF09" },
    { kind: "lineRegex", title: "\u6B63\u5219", help: "\u6574\u884C\u5339\u914D\uFF1A\u65F6\u95F4\u3001\u8FDB\u7A0B\u53F7\u3001\u7EA7\u522B\u3001\u6807\u7B7E\u3001\u6B63\u6587\u4E00\u8D77\uFF1B\u4E0D\u5206\u5927\u5C0F\u5199" }
  ];
  function addableFilters(active) {
    return filterCatalog.filter((entry) => !active.some((filter) => filter.kind === entry.kind)).map((entry) => ({ value: entry.kind, title: entry.title }));
  }
  function addFilter(active, kind) {
    if (active.some((filter) => filter.kind === kind)) return [...active];
    const added = kind === "tags" || kind === "excludeTags" ? { kind, values: [] } : { kind, text: "" };
    return [...active, added];
  }
  function updateFilter(active, kind, value) {
    return active.map((filter) => {
      if (filter.kind !== kind) return filter;
      if (isTagFilter(filter)) {
        return Array.isArray(value) ? { kind: filter.kind, values: value.filter((item) => typeof item === "string" && item !== "") } : filter;
      }
      return typeof value === "string" ? { kind: filter.kind, text: value } : filter;
    });
  }
  function buildFilter(levels, filters, process) {
    const problems = [];
    const filter = {};
    const allowed = levelOrder.filter((level) => levels.includes(level));
    if (allowed.length > 0 && allowed.length < levelOrder.length) filter.levels = allowed;
    if (process !== null) filter.pids = [...process];
    for (const active of filters) {
      if (isTagFilter(active)) {
        const tags = dedupe(active.values.map((value) => value.trim()).filter((value) => value !== ""));
        if (tags.length === 0) continue;
        if (tags.length > limits.tags) problems.push(`${active.kind === "tags" ? "\u6807\u7B7E" : "\u6392\u9664\u6807\u7B7E"}\u53EA\u53D6\u524D ${limits.tags} \u4E2A`);
        filter[active.kind] = tags.slice(0, limits.tags);
      } else if (active.text !== "") {
        if (active.text.length > limits.text) problems.push(`${active.kind === "text" ? "\u6B63\u6587\u6761\u4EF6" : "\u6B63\u5219"}\u53EA\u53D6\u524D ${limits.text} \u4E2A\u5B57`);
        filter[active.kind] = active.text.slice(0, limits.text);
      }
    }
    return { filter: Object.keys(filter).length > 0 ? filter : void 0, problems };
  }
  function dedupe(values) {
    const seen = /* @__PURE__ */ new Set();
    return values.filter((value) => {
      const key = value.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  function formatRate(rate) {
    return Math.max(0, Math.round(rate)).toLocaleString("en-US");
  }
  function statusLine(input) {
    if (input.deviceName === null) return { text: null, tint: "neutral" };
    const parts = [input.deviceName];
    if (input.process !== null) parts.push(input.processRunning ? input.process : `${input.process}\uFF08\u672A\u8FD0\u884C\uFF09`);
    if (!input.connected) {
      parts.push("\u5DF2\u65AD\u5F00");
      return { text: parts.join(" \xB7 "), tint: "alert" };
    }
    if (input.ended) {
      parts.push("\u65E5\u5FD7\u6D41\u65AD\u4E86");
      return { text: parts.join(" \xB7 "), tint: "alert" };
    }
    if (!input.streaming) {
      parts.push("\u6B63\u5728\u63A5\u4E0A");
      return { text: parts.join(" \xB7 "), tint: "neutral" };
    }
    parts.push(`\u6BCF\u79D2 ${formatRate(input.rate ?? 0)} \u884C`);
    return { text: parts.join(" \xB7 "), tint: "live" };
  }
  function describeError(error, fallback) {
    const shape = error ?? {};
    const code = typeof shape.code === "string" ? shape.code : void 0;
    const detail = typeof shape.detail === "string" && shape.detail.trim() !== "" ? shape.detail : void 0;
    const message = typeof shape.message === "string" && shape.message.trim() !== "" ? shape.message : void 0;
    return { code, message: detail ?? message ?? fallback };
  }
  function isADBMissing(message) {
    return message.includes("\u672A\u627E\u5230 adb");
  }

  // extensions/logcat/src/page.ts
  var levelTint = { V: "neutral", D: "blue", I: "live", W: "amber", E: "danger", F: "violet" };
  var levelHelp = {
    V: "Verbose\uFF1A\u6700\u5570\u55E6\u7684\u4E00\u6863",
    D: "Debug\uFF1A\u8C03\u8BD5\u4FE1\u606F",
    I: "Info\uFF1A\u4E00\u822C\u4FE1\u606F",
    W: "Warn\uFF1A\u8B66\u544A",
    E: "Error\uFF1A\u9519\u8BEF",
    F: "Fatal / Assert\uFF1A\u5D29\u6E83\u4E0E\u65AD\u8A00"
  };
  function renderPage(session2) {
    return session2.surface === "window" ? renderWindow(session2) : renderToolbox(session2);
  }
  function renderWindow(session2) {
    const status = statusLine({
      deviceName: session2.deviceName,
      connected: session2.connected,
      streaming: session2.stream !== null,
      ended: session2.ended !== null,
      process: session2.process,
      processRunning: session2.processRunning,
      rate: session2.stats?.rate ?? null
    });
    const gate = gateScreen(session2);
    const header = layout.header({
      key: "header",
      title: "Logcat",
      ...status.text !== null ? { subtitle: status.text, tint: status.tint } : {},
      children: gate ? [] : [searchField(session2), refreshButton(session2), clearButton(session2)]
    });
    if (gate) return ui.stack({ spacing: "loose", children: [header, gate] });
    const built = buildFilter(session2.levels, session2.filters, session2.process === null ? null : session2.trackedPids);
    return ui.stack({
      spacing: "regular",
      children: [
        header,
        ui.stack({
          key: "controls",
          axis: "horizontal",
          spacing: "tight",
          alignment: "center",
          children: [devicePicker(session2), ...levelChips(session2), ui.spacer(), linesPicker(session2)]
        }),
        filterRow(session2),
        ...problemLine(built.problems),
        ...endedNote(session2),
        logView(session2, built.filter)
      ]
    });
  }
  function renderToolbox(session2) {
    const gate = gateScreen(session2);
    if (gate) return ui.stack({ spacing: "loose", children: [gate] });
    const built = buildFilter(session2.levels, session2.filters, session2.process === null ? null : session2.trackedPids);
    const status = statusLine({
      deviceName: session2.deviceName,
      connected: session2.connected,
      streaming: session2.stream !== null,
      ended: session2.ended !== null,
      process: session2.process,
      processRunning: session2.processRunning,
      rate: session2.stats?.rate ?? null
    });
    return ui.stack({
      spacing: "tight",
      children: [
        ui.stack({
          key: "row-target",
          axis: "horizontal",
          spacing: "tight",
          alignment: "center",
          children: [
            devicePicker(session2),
            ui.spacer(),
            refreshButton(session2),
            clearButton(session2),
            ui.iconButton({ key: "window", symbol: "macwindow", label: "\u5728\u7A97\u53E3\u4E2D\u6253\u5F00\uFF1A\u65E5\u5FD7\u8981\u5BBD\uFF0C\u7A97\u53E3\u91CC\u4E00\u884C\u653E\u5F97\u4E0B\u5168\u90E8\u516D\u5217", onPress: () => void session2.openWindow() })
          ]
        }),
        filterRow(session2),
        ui.stack({
          key: "row-levels",
          axis: "horizontal",
          spacing: "tight",
          alignment: "center",
          children: [...levelChips(session2), ui.spacer(), linesPicker(session2)]
        }),
        ui.stack({ key: "row-text", axis: "horizontal", spacing: "tight", alignment: "center", children: [searchField(session2)] }),
        // 面板没有页头：只有要用户留意的状态（断开、流断了）才单列一行。
        ...status.tint === "alert" && status.text !== null ? [ui.text({ key: "status", text: status.text, style: "footnote", tint: "alert", lines: 1 })] : [],
        ...problemLine(built.problems),
        ...endedNote(session2),
        logView(session2, built.filter)
      ]
    });
  }
  function gateScreen(session2) {
    if (!session2.hasAccess()) {
      return ui.empty({
        key: "gate",
        symbol: "lock",
        title: "\u9700\u8981\u4E24\u9879\u6388\u6743",
        hint: "\u5217\u51FA\u8BBE\u5907\u4E0E\u8FDB\u7A0B\u3001\u63A5\u6536\u624B\u673A\u65E5\u5FD7\u3002\u65E5\u5FD7\u53EA\u753B\u5728 Jarvis \u91CC\uFF0C\u6269\u5C55\u8BFB\u4E0D\u5230\u6B63\u6587",
        action: { id: "grant", title: "\u5141\u8BB8", onPress: () => void session2.requestAccess() }
      });
    }
    if (session2.stream !== null) return null;
    if (session2.devicesError !== null) {
      return isADBMissing(session2.devicesError) ? ui.empty({ key: "gate", symbol: "wrench.and.screwdriver", title: "\u672A\u627E\u5230 adb", hint: "\u5728 \u8BBE\u7F6E \xB7 APK \u5DE5\u5177 \u91CC\u914D\u597D platform-tools\uFF1B\u914D\u597D\u4E4B\u540E\u8FD9\u91CC\u81EA\u5DF1\u63A5\u4E0A" }) : ui.empty({ key: "gate", symbol: "exclamationmark.triangle", title: "\u8BFB\u4E0D\u5230 adb \u7684\u8BBE\u5907\u5217\u8868", hint: session2.devicesError });
    }
    if (session2.devices === null) {
      return ui.empty({ key: "gate", symbol: "iphone.gen3", title: "\u6B63\u5728\u627E\u8BBE\u5907", hint: "\u7ECF adb \u5217\u51FA\u8FDE\u7740\u7684\u624B\u673A\u4E0E\u6A21\u62DF\u5668" });
    }
    const device = session2.selectedDevice;
    if (session2.devices.length === 0 || device === void 0) {
      return ui.empty({ key: "gate", symbol: "cable.connector", title: "\u6CA1\u6709\u8FDE\u7740\u7684\u8BBE\u5907", hint: "\u7528 USB \u8FDE\u4E0A\u624B\u673A\u5E76\u6253\u5F00 USB \u8C03\u8BD5\uFF0C\u6216\u542F\u52A8\u4E00\u53F0\u6A21\u62DF\u5668\uFF1B\u8FDE\u4E0A\u4E4B\u540E\u8FD9\u91CC\u81EA\u5DF1\u63A5\u4E0A" });
    }
    if (!device.ready) {
      const issue = deviceIssue(device);
      return ui.stack({
        key: "gate",
        spacing: "regular",
        children: [...session2.devices.length > 1 ? [devicePicker(session2)] : [], ui.empty({ symbol: "iphone.slash", title: issue.title, hint: issue.hint })]
      });
    }
    if (session2.openError !== null) {
      return ui.empty({
        key: "gate",
        symbol: "exclamationmark.triangle",
        title: "\u63A5\u4E0D\u4E0A\u65E5\u5FD7",
        hint: session2.openError,
        action: { id: "retry", title: "\u91CD\u8BD5", onPress: () => void session2.refresh() }
      });
    }
    return ui.empty({ key: "gate", symbol: "iphone.gen3", title: `\u6B63\u5728\u63A5\u4E0A ${device.name}`, hint: `\u5148\u8865\u4E0A\u624B\u673A\u91CC\u6700\u8FD1\u7684 ${session2.bufferLines.toLocaleString("en-US")} \u884C\uFF0C\u518D\u63A5\u7740\u6536` });
  }
  function devicePicker(session2) {
    const options = (session2.devices ?? []).map((device) => ({
      value: device.serial,
      title: device.name,
      ...device.ready ? {} : { detail: deviceIssue(device).title }
    }));
    const serial = session2.serial ?? "";
    if (serial !== "" && !options.some((option) => option.value === serial)) {
      options.unshift({ value: serial, title: `${session2.deviceName ?? serial}\uFF08\u5DF2\u65AD\u5F00\uFF09` });
    }
    return ui.picker({
      key: "device",
      layout: "compact",
      label: "\u8BBE\u5907",
      options: options.length > 0 ? options : [{ value: "", title: "\u6CA1\u6709\u8BBE\u5907" }],
      value: serial,
      disabled: options.length <= 1,
      onChange: (value) => void session2.selectDevice(value)
    });
  }
  function filterRow(session2) {
    return ui.stack({
      key: "row-filters",
      axis: "horizontal",
      spacing: "tight",
      alignment: "center",
      wrap: true,
      children: [
        processChip(session2),
        layout.filterAdd({
          key: "add-filter",
          label: "\u6DFB\u52A0\u7B5B\u9009",
          options: addableFilters(session2.filters),
          onAdd: (value) => session2.addFilter(value)
        }),
        ...session2.filters.map((filter) => filterChip(session2, filter))
      ]
    });
  }
  function processChip(session2) {
    return layout.filter({
      key: "process",
      title: "\u8FDB\u7A0B",
      mode: "single",
      symbol: "cpu",
      help: "\u53EA\u770B\u8FD9\u4E2A\u8FDB\u7A0B\uFF08\u542B\u5B83\u7684\u5B50\u8FDB\u7A0B\uFF09\u7684\u65E5\u5FD7\uFF1B\u5B83\u91CD\u542F\u6362\u4E86 pid \u4E5F\u7EE7\u7EED\u8DDF\u7740",
      options: processOptions(session2.processes, session2.process),
      value: session2.process ?? allProcesses,
      onChange: (value) => session2.selectProcess(value)
    });
  }
  function filterChip(session2, filter) {
    const entry = filterCatalog.find((candidate) => candidate.kind === filter.kind);
    const common = {
      key: `filter-${filter.kind}`,
      title: entry.title,
      help: entry.help,
      onRemove: () => session2.removeFilter(filter.kind)
    };
    if (isTagFilter(filter)) {
      const stream = session2.stream;
      return layout.filter({
        ...common,
        mode: "multiple",
        value: filter.values,
        ...stream !== null ? { optionsFrom: { stream, field: "tag" } } : { options: [] },
        allowsCustom: true,
        onChange: (values) => session2.updateFilter(filter.kind, values)
      });
    }
    return layout.filter({
      ...common,
      mode: "text",
      value: filter.text,
      ...filter.kind === "lineRegex" ? { syntax: "regex", placeholder: "time.*out" } : { placeholder: "\u8981\u5305\u542B\u7684\u5B57" },
      onChange: (text) => session2.updateFilter(filter.kind, text)
    });
  }
  function levelChips(session2) {
    return levelOrder.map(
      (level) => ui.chip({
        key: `level-${level}`,
        title: level,
        selected: session2.levels.includes(level),
        tint: levelTint[level],
        help: levelHelp[level],
        onPress: () => session2.toggleLevel(level)
      })
    );
  }
  function searchField(session2) {
    return ui.search({ key: "search", value: session2.search, placeholder: "\u67E5\u627E", label: "\u5728\u663E\u793A\u51FA\u6765\u7684\u65E5\u5FD7\u91CC\u67E5\u627E", onChange: (text) => session2.setSearch(text) });
  }
  function linesPicker(session2) {
    return ui.picker({
      key: "lines",
      layout: "compact",
      label: "\u663E\u793A\u884C\u6570",
      options: bufferLineChoices.map((choice) => ({ ...choice })),
      value: String(session2.bufferLines),
      onChange: (value) => void session2.changeBufferLines(Number(value), true)
    });
  }
  function refreshButton(session2) {
    return ui.iconButton({
      key: "refresh",
      symbol: "arrow.clockwise",
      label: "\u5237\u65B0\uFF1A\u91CD\u65B0\u63A5\u4E00\u6B21\uFF0C\u5148\u8865\u4E0A\u624B\u673A\u91CC\u6700\u8FD1\u7684\u90A3\u4E9B\u884C",
      disabled: session2.opening,
      onPress: () => void session2.refresh()
    });
  }
  function clearButton(session2) {
    return ui.iconButton({
      key: "clear",
      symbol: "trash",
      label: "\u6E05\u7A7A Jarvis \u91CC\u8FD9\u4E00\u4EFD\uFF08\u624B\u673A\u91CC\u7684\u65E5\u5FD7\u4E0D\u52A8\uFF09",
      disabled: session2.stream === null,
      onPress: () => void session2.clear()
    });
  }
  function problemLine(problems) {
    return problems.length === 0 ? [] : [ui.text({ key: "problems", text: problems.join("\uFF1B"), style: "footnote", tint: "alert", lines: 2 })];
  }
  function endedNote(session2) {
    if (session2.ended === null) return [];
    if (!session2.connected) {
      return [
        ui.note({
          key: "ended",
          tint: "alert",
          symbol: "bolt.slash",
          title: "\u8BBE\u5907\u65AD\u5F00\u4E86",
          body: "\u65E5\u5FD7\u7559\u5728\u8FD9\u91CC\uFF1B\u8BBE\u5907\u56DE\u6765\u65F6\u81EA\u5DF1\u91CD\u65B0\u63A5\u4E0A"
        })
      ];
    }
    return [
      ui.note({
        key: "ended",
        tint: "alert",
        symbol: "exclamationmark.triangle",
        title: "\u65E5\u5FD7\u6D41\u65AD\u4E86",
        body: session2.ended,
        actions: [{ id: "reconnect", title: "\u91CD\u65B0\u8FDE\u63A5", onPress: () => void session2.refresh() }]
      })
    ];
  }
  function logView(session2, filter) {
    const query = session2.search.trim();
    const waitingForProcess = session2.process !== null && !session2.processRunning && session2.trackedPids.length === 0;
    return layout.logView({
      key: "log",
      stream: session2.stream ?? "",
      label: "\u624B\u673A\u65E5\u5FD7",
      emptyText: waitingForProcess ? `\u300C${shorten(session2.process ?? "", 48)}\u300D\u8FD8\u6CA1\u5728\u8DD1\uFF1A\u542F\u52A8\u5B83\uFF0C\u65E5\u5FD7\u4F1A\u63A5\u7740\u51FA\u73B0` : "\u8FD9\u4E9B\u6761\u4EF6\u4E0B\u8FD8\u6CA1\u6709\u65E5\u5FD7",
      ...filter ? { filter } : {},
      ...query !== "" ? { search: { query: session2.search } } : {},
      follow: true
    });
  }
  function shorten(text, limit) {
    return text.length <= limit ? text : `${text.slice(0, limit - 1)}\u2026`;
  }

  // extensions/logcat/src/session.ts
  var requiredCapabilities = ["android.apps.read", "android.logcat.read"];
  var Session = class {
    constructor() {
      /** 此刻拿到的能力。 */
      this.granted = [];
      /** 画在哪一面；工具箱面板与窗口各一种排法。 */
      this.surface = null;
      /** adb 看得见的设备；`null` = 还没问到（或列设备失败）。 */
      this.devices = null;
      /** 列设备失败的那句话（「未找到 adb：在 设置 · APK 工具 里配好 platform-tools」）。 */
      this.devicesError = null;
      /** 选着的设备。 */
      this.serial = null;
      /** 宿主交回的句柄；`null` = 没有流（还没接上、刚关掉）。 */
      this.stream = null;
      /** 正在开一条流。 */
      this.opening = false;
      /** 开流失败的那句话。 */
      this.openError = null;
      /** 流断了（adb 退出）的那句话；没断为 `null`。 */
      this.ended = null;
      this.stats = null;
      /** 此刻在跑的进程；`null` = 还没读到。 */
      this.processes = null;
      /** 选中的进程名；`null` = 全部进程。 */
      this.process = null;
      /** 选中的进程此刻与曾经出现过的 pid（`trackPids`）。 */
      this.trackedPids = [];
      /** 级别 chip 选着的那几档。 */
      this.levels = [...levelOrder];
      /** 已加的筛选 chip（「添加筛选」加进来的，先后 = 加进来的先后）。只在内存里：离开页面再回来还在，重启后回到没有筛选。 */
      this.filters = [];
      /** 查找框里的字。 */
      this.search = "";
      /** 留几行（偏好 `bufferLines`）。 */
      this.bufferLines = defaultBufferLines;
      this.active = false;
      this.generation = 0;
      this.streamGeneration = 0;
      /** 接上之后见过它掉线：回来时要重接。 */
      this.sawDisconnect = false;
      /** 设备的名字按序列号记住：拔掉之后下拉里还写得出「Pixel 8（已断开）」。 */
      this.names = /* @__PURE__ */ new Map();
      this.stopObserving = null;
      this.stopPreferences = null;
      this.stopPermissions = null;
    }
    // ── 生命周期 ──────────────────────────────────────────────────────────
    /**
     * 页面 activate：记下授权与行数，**不等**任何调用就返回——第一棵树要立刻画出来（「正在找设备」）。
     * @param context 宿主给的上下文。
     */
    activate(context) {
      this.granted = [...context.granted];
      this.surface = context.surface;
      this.bufferLines = bufferLinesFrom(context.preferences.bufferLines);
      this.active = true;
      this.stopPreferences ?? (this.stopPreferences = jarvis.preferences.onChange((changes) => {
        if ("bufferLines" in changes) void this.changeBufferLines(bufferLinesFrom(changes.bufferLines), false);
      }));
      this.stopPermissions ?? (this.stopPermissions = jarvis.permissions.onChange((granted) => {
        const before = this.hasAccess();
        this.granted = [...granted];
        if (!before && this.hasAccess() && this.active) this.start();
        jarvis.ui.update();
      }));
      if (this.hasAccess()) this.start();
    }
    /** 页面离开：停轮询、关流（宿主收摊时也会关，这里先关：不占着那 4 条的名额）。 */
    deactivate() {
      this.active = false;
      this.generation += 1;
      this.stopPreferences?.();
      this.stopPreferences = null;
      this.stopPermissions?.();
      this.stopPermissions = null;
      void this.closeStream();
    }
    hasAccess() {
      return requiredCapabilities.every((capability) => this.granted.includes(capability));
    }
    /** 「允许」那一颗：再问一次两项授权，点了头就接着找设备。 */
    async requestAccess() {
      try {
        const result = await jarvis.permissions.request(requiredCapabilities);
        this.granted = [.../* @__PURE__ */ new Set([...this.granted, ...result.granted])];
      } catch (error) {
        jarvis.log.warn("\u8BF7\u6C42\u6388\u6743\u5931\u8D25", describeError(error, "\u8BF7\u6C42\u6388\u6743\u5931\u8D25").message);
      }
      if (this.hasAccess() && this.active) this.start();
      jarvis.ui.update();
    }
    start() {
      const generation = ++this.generation;
      void this.deviceLoop(generation);
      void this.processLoop(generation);
    }
    // ── 设备 ──────────────────────────────────────────────────────────────
    async deviceLoop(generation) {
      while (this.active && generation === this.generation) {
        await this.pollDevices(generation);
        if (!this.active || generation !== this.generation) return;
        await sleep(devicePollMs);
      }
    }
    /**
     * 问一次设备：挑一台、该开流就开、掉线了记下来、回来了重接。
     * @param generation 这一轮的代号。
     */
    async pollDevices(generation = this.generation) {
      let devices;
      try {
        devices = await jarvis.android.devices();
      } catch (error) {
        if (generation !== this.generation) return;
        this.devicesError = describeError(error, "\u8BFB\u4E0D\u5230 adb \u7684\u8BBE\u5907\u5217\u8868").message;
        this.devices = null;
        jarvis.ui.update();
        return;
      }
      if (generation !== this.generation) return;
      this.devicesError = null;
      this.devices = devices;
      for (const device2 of devices) this.names.set(device2.serial, device2.name);
      const serial = chooseSerial(devices, this.serial, this.stream !== null || this.opening);
      if (serial !== this.serial) this.switchDevice(serial);
      const device = this.selectedDevice;
      if (device?.ready) {
        if (this.stream === null && !this.opening && this.openError === null) {
          await this.openStream();
        } else if (this.sawDisconnect && !this.opening) {
          await this.openStream();
        }
      } else if (this.stream !== null) {
        this.sawDisconnect = true;
      }
      jarvis.ui.update();
    }
    /** 此刻选着的那台（在不在列表里都可能：拔掉的为 `undefined`）。 */
    get selectedDevice() {
      return this.devices?.find((device) => device.serial === this.serial);
    }
    /** 选着的那台连着且能读。 */
    get connected() {
      return this.selectedDevice?.ready === true;
    }
    /** 选着的那台给人看的名字（拔掉了用记住的那个）。 */
    get deviceName() {
      if (this.serial === null) return null;
      return this.selectedDevice?.name ?? this.names.get(this.serial) ?? this.serial;
    }
    /**
     * 下拉里换一台设备：旧的那条流关掉，进程的选择清掉（换了手机，那个进程多半不在了）。
     * @param serial 选中的序列号。
     */
    async selectDevice(serial) {
      if (serial === this.serial) return;
      this.switchDevice(serial);
      if (this.connected) await this.openStream();
      jarvis.ui.update();
    }
    switchDevice(serial) {
      this.serial = serial;
      this.sawDisconnect = false;
      this.openError = null;
      this.process = null;
      this.trackedPids = [];
      this.processes = null;
      void this.closeStream();
    }
    // ── 日志流 ────────────────────────────────────────────────────────────
    /**
     * 开一条流（先关旧的）：刷新、重新连接、换设备、改行数都走这里。
     * @returns 开完（或失败）时兑现；从不抛。
     */
    async openStream() {
      const serial = this.serial;
      if (serial === null || !this.active) return;
      const token = ++this.streamGeneration;
      const lines = this.bufferLines;
      this.opening = true;
      this.openError = null;
      await this.releaseStream();
      jarvis.ui.update();
      let opened;
      try {
        opened = await jarvis.android.logcat({ serial, lines });
      } catch (error) {
        if (token !== this.streamGeneration) return;
        this.opening = false;
        this.openError = describeError(error, "\u63A5\u4E0D\u4E0A\u8FD9\u53F0\u8BBE\u5907\u7684\u65E5\u5FD7").message;
        jarvis.ui.update();
        return;
      }
      if (token !== this.streamGeneration || !this.active || serial !== this.serial) {
        void jarvis.logStream.close(opened.stream).catch(() => void 0);
        if (token === this.streamGeneration) this.opening = false;
        return;
      }
      this.opening = false;
      this.stream = opened.stream;
      this.sawDisconnect = false;
      this.ended = null;
      this.stats = null;
      const stream = opened.stream;
      this.stopObserving = jarvis.logStream.observe(stream, (event) => this.onStreamEvent(stream, event));
      jarvis.ui.update();
      void this.pollProcesses(this.generation);
    }
    /** 关掉此刻的流（页面离开、换设备）。 */
    async closeStream() {
      this.streamGeneration += 1;
      this.opening = false;
      await this.releaseStream();
    }
    async releaseStream() {
      const stream = this.stream;
      this.stopObserving?.();
      this.stopObserving = null;
      this.stream = null;
      this.stats = null;
      this.ended = null;
      if (stream !== null) await jarvis.logStream.close(stream).catch(() => void 0);
    }
    onStreamEvent(stream, event) {
      if (stream !== this.stream) return;
      if (event.kind === "stats") {
        this.stats = { received: event.received, retained: event.retained, rate: event.rate };
      } else {
        this.ended = event.message;
        if (this.stats) this.stats = { ...this.stats, rate: 0 };
      }
      jarvis.ui.update();
    }
    /** 「刷新」与「重新连接」：重新接一次，先补上手机里最近的那些行。 */
    async refresh() {
      this.openError = null;
      if (!this.connected) {
        await this.pollDevices();
        return;
      }
      await this.openStream();
    }
    /** 「清空」：只清 Jarvis 里这一份，手机里的不动；接着收。 */
    async clear() {
      const stream = this.stream;
      if (stream === null) return;
      try {
        await jarvis.logStream.clear(stream);
        if (this.stats) this.stats = { ...this.stats, retained: 0 };
      } catch (error) {
        jarvis.log.warn("\u6E05\u7A7A\u5931\u8D25", describeError(error, "\u6E05\u7A7A\u5931\u8D25").message);
      }
      jarvis.ui.update();
    }
    /**
     * 改行数（页面上的下拉写偏好，设置页改了经 `preferences.onChange` 进来）：按新行数重接。
     * @param lines 新行数。
     * @param write 要不要写回偏好（页面上改的要；设置页改的不要——那是回声）。
     */
    async changeBufferLines(lines, write) {
      if (lines === this.bufferLines) return;
      this.bufferLines = lines;
      if (write) {
        await jarvis.preferences.set("bufferLines", String(lines)).catch((error) => {
          jarvis.log.warn("\u884C\u6570\u6CA1\u5199\u8FDB\u504F\u597D", describeError(error, "\u5199\u504F\u597D\u5931\u8D25").message);
        });
      }
      if (this.connected && this.active) await this.openStream();
      jarvis.ui.update();
    }
    // ── 进程 ──────────────────────────────────────────────────────────────
    async processLoop(generation) {
      while (this.active && generation === this.generation) {
        await sleep(processPollMs);
        if (!this.active || generation !== this.generation) return;
        if (this.connected) await this.pollProcesses(generation);
      }
    }
    /**
     * 问一次进程：刷新下拉，选着进程时把它新出现的 pid 记进去（崩溃重启换了 pid 也跟着）。
     * @param generation 这一轮的代号。
     */
    async pollProcesses(generation = this.generation) {
      const serial = this.serial;
      if (serial === null) return;
      let processes;
      try {
        processes = await jarvis.android.processes({ serial });
      } catch {
        return;
      }
      if (generation !== this.generation || serial !== this.serial) return;
      this.processes = processes;
      if (this.process !== null) this.trackedPids = trackPids(this.trackedPids, processes, this.process);
      jarvis.ui.update();
    }
    /** 选中的进程此刻在跑。 */
    get processRunning() {
      const selected = this.process;
      return selected !== null && (this.processes ?? []).some((process) => belongsTo(process.name, selected));
    }
    /**
     * 进程 chip 换了一项：「全部进程」清掉；选一个就从此刻的进程表里记下它的 pid，之后每 5 s 跟一次。
     * @param name 进程名；空串 = 全部进程。
     */
    selectProcess(name) {
      if (name === allProcesses) {
        this.process = null;
        this.trackedPids = [];
      } else if (name !== this.process) {
        this.process = name;
        this.trackedPids = trackPids([], this.processes ?? [], name);
      }
      jarvis.ui.update();
    }
    // ── 条件 ──────────────────────────────────────────────────────────────
    /**
     * 点一颗级别 chip：开 / 关这一档。至少留一档——全关了就是一块永远空着的日志区。
     * @param level 那一档。
     */
    toggleLevel(level) {
      if (this.levels.includes(level)) {
        if (this.levels.length > 1) this.levels = this.levels.filter((candidate) => candidate !== level);
      } else {
        this.levels = levelOrder.filter((candidate) => candidate === level || this.levels.includes(candidate));
      }
      jarvis.ui.update();
    }
    /**
     * 「添加筛选」加一枚（空着，不限任何东西；每种至多一枚）。
     * @param kind 那一种。
     */
    addFilter(kind) {
      this.filters = addFilter(this.filters, kind);
      jarvis.ui.update();
    }
    /**
     * 一枚筛选的弹层点了「确定」：标签类交回数组、文字类交回字符串。
     * @param kind 那一种。
     * @param value 新的取值。
     */
    updateFilter(kind, value) {
      this.filters = updateFilter(this.filters, kind, value);
      jarvis.ui.update();
    }
    /**
     * 点了一枚筛选的 ×：它的条件一起去掉。
     * @param kind 那一种。
     */
    removeFilter(kind) {
      this.filters = this.filters.filter((filter) => filter.kind !== kind);
      jarvis.ui.update();
    }
    setSearch(text) {
      this.search = text;
      jarvis.ui.update();
    }
    /** 工具箱面板里那颗「在窗口中打开」。宿主拒绝时只记日志：面板照常能用。 */
    async openWindow() {
      try {
        await jarvis.window.open();
      } catch (error) {
        jarvis.log.warn("\u5728\u7A97\u53E3\u4E2D\u6253\u5F00\u5931\u8D25", describeError(error, "\u5728\u7A97\u53E3\u4E2D\u6253\u5F00\u5931\u8D25").message);
      }
    }
  };

  // extensions/logcat/src/index.ts
  var session = new Session();
  var page = {
    activate: (context) => session.activate(context),
    deactivate: () => session.deactivate(),
    render: () => renderPage(session)
  };
  defineExtension({ toolbox: page, window: page });
})();
