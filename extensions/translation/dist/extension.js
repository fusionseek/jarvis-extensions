// jarvis-extension bundle · translation@1.0.15 · sdk 2.19.0 · 由 scripts/build-extension.mjs 生成，请勿手改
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

  // sdk/src/ocr.ts
  var cjkRanges = [
    [12288, 12351],
    // CJK 标点
    [12352, 12543],
    // 平假名、片假名
    [13312, 19903],
    [19968, 40959],
    [44032, 55215],
    // 谚文
    [63744, 64255],
    [65280, 65519],
    // 全角
    [131072, 196607]
  ];
  function isCJK(codePoint) {
    return cjkRanges.some(([lo, hi]) => codePoint >= lo && codePoint <= hi);
  }
  function lastCodePoint(text) {
    return text.codePointAt(Math.max(0, text.length - (text.length > 1 && isLowSurrogate(text.charCodeAt(text.length - 1)) ? 2 : 1)));
  }
  function isLowSurrogate(unit) {
    return unit >= 56320 && unit <= 57343;
  }
  function languageIsCJK(language) {
    if (!language) return void 0;
    const base = language.toLowerCase().split(/[-_]/)[0];
    return base === "zh" || base === "ja" || base === "ko";
  }
  function joiner(left, right, language) {
    const trimmedLeft = left.replace(/\s+$/, "");
    const trimmedRight = right.replace(/^\s+/, "");
    if (trimmedLeft === "" || trimmedRight === "") return "";
    const leftEnd = lastCodePoint(trimmedLeft);
    const rightStart = trimmedRight.codePointAt(0);
    if (trimmedLeft.endsWith("-") && rightStart !== void 0 && /\p{Ll}/u.test(String.fromCodePoint(rightStart))) {
      const beforeHyphen = trimmedLeft.codePointAt(trimmedLeft.length - 2);
      if (beforeHyphen !== void 0 && /\p{Ll}/u.test(String.fromCodePoint(beforeHyphen))) return "\0";
    }
    const forced = languageIsCJK(language);
    if (forced === true) return "";
    if (forced === false) return " ";
    const leftCJK = leftEnd !== void 0 && isCJK(leftEnd);
    const rightCJK = rightStart !== void 0 && isCJK(rightStart);
    return leftCJK && rightCJK ? "" : " ";
  }
  function median(values) {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  function paragraphs(lines, options = {}) {
    const gapRatio = options.paragraphGapRatio ?? 0.8;
    const indentRatio = options.indentRatio ?? 1.2;
    const ordered = [...lines].filter((line) => line.text.trim() !== "").sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
    if (ordered.length === 0) return [];
    const lineHeight = median(ordered.map((line) => line.box.height)) || 0.02;
    const leftEdge = median(ordered.map((line) => line.box.x));
    const groups = [];
    let current = [];
    let previous;
    for (const line of ordered) {
      if (previous) {
        const gap = line.box.y - (previous.box.y + previous.box.height);
        const indent = line.box.x - leftEdge;
        if (gap > lineHeight * gapRatio || indent > lineHeight * indentRatio) {
          groups.push(current);
          current = [];
        }
      }
      current.push(line);
      previous = line;
    }
    if (current.length) groups.push(current);
    return groups;
  }
  function joinParagraph(lines, language) {
    let text = "";
    for (const line of lines) {
      const piece = line.text.trim();
      if (piece === "") continue;
      if (text === "") {
        text = piece;
        continue;
      }
      const glue = joiner(text, piece, language);
      text = glue === "\0" ? text.replace(/-\s*$/, "") + piece : text + glue + piece;
    }
    return text;
  }
  function mergeLines(lines, options = {}) {
    return paragraphs(lines, options).map((group) => joinParagraph(group, options.language)).filter((paragraph) => paragraph !== "").join("\n\n");
  }
  function chunk(text, maxLength) {
    if (maxLength <= 0) throw new RangeError("maxLength \u5FC5\u987B\u5927\u4E8E 0");
    const out = [];
    let current = "";
    const push = (piece) => {
      if (piece === "") return;
      if (current === "") {
        current = piece;
      } else if (current.length + 1 + piece.length <= maxLength) {
        current += "\n" + piece;
      } else {
        out.push(current);
        current = piece;
      }
    };
    for (const paragraph of text.split(/\n{2,}/)) {
      const trimmed = paragraph.trim();
      if (trimmed === "") continue;
      if (trimmed.length <= maxLength) {
        push(trimmed);
        continue;
      }
      for (const sentence of trimmed.match(/[^。！？.!?]+[。！？.!?]*\s*/gu) ?? [trimmed]) {
        const s = sentence.trim();
        if (s.length <= maxLength) {
          push(s);
          continue;
        }
        for (let i = 0; i < s.length; i += maxLength) push(s.slice(i, i + maxLength));
      }
    }
    if (current !== "") out.push(current);
    return out;
  }
  var ocr = { isCJK, joiner, paragraphs, joinParagraph, mergeLines, chunk };

  // sdk/src/index.ts
  var sdkVersion = "2.19.0";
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
      const page = this.surfaceDefinition(this.activeSurface);
      if (page) return page.render();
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
    intercept: namespaced("intercept"),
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
      get: (key2) => call.storage("get", { key: key2 }),
      set: (key2, value) => call.storage("set", { key: key2, value }),
      delete: (key2) => call.storage("delete", { key: key2 }),
      keys: () => call.storage("keys")
    },
    preferences: {
      get: (key2) => call.preferences("get", { key: key2 }),
      all: () => call.preferences("all"),
      set: async (key2, value) => {
        await call.preferences("set", { key: key2, value });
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
    // 拦截代理（SDK 2.19，jarvis-mac `specs/20261129-232136-proxy-mitm-rewrite-scripts` M-11）：退订走 `intercept.unsubscribe`。
    intercept: {
      start: (config) => call.intercept("start", config),
      update: (config) => call.intercept("update", config),
      stop: () => call.intercept("stop"),
      status: () => call.intercept("status"),
      trust: () => call.intercept("trust"),
      untrust: () => call.intercept("untrust"),
      watch: (listener) => runtime.subscribe("intercept", "watch", listener)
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

  // extensions/translation/src/google.ts
  var posAbbreviations = {
    noun: "n.",
    verb: "v.",
    "auxiliary verb": "aux.",
    adjective: "adj.",
    adverb: "adv.",
    pronoun: "pron.",
    preposition: "prep.",
    conjunction: "conj.",
    interjection: "int.",
    exclamation: "int.",
    determiner: "det.",
    article: "art.",
    numeral: "num.",
    particle: "part.",
    abbreviation: "abbr.",
    prefix: "pref.",
    suffix: "suf."
  };
  function phoneticLabel(source) {
    const lower = (source ?? "").toLowerCase();
    if (lower === "en" || lower.startsWith("en-")) return "\u7F8E";
    if (lower.startsWith("zh")) return "\u62FC\u97F3";
    if (lower.startsWith("ja") || lower.startsWith("ko")) return "\u7F57\u9A6C\u97F3";
    return "\u8BFB\u97F3";
  }
  var candidates = [
    { host: "translate.google.com", client: "gtx" },
    { host: "translate.googleapis.com", client: "gtx" },
    { host: "translate.googleapis.com", client: "at" },
    { host: "translate.googleapis.com", client: "dict-chrome-ex" }
  ];
  var cooldownMs = 5 * 60 * 1e3;
  var coolingUntil = /* @__PURE__ */ new Map();
  var preferred = 0;
  var chunkLimits = { cjk: 1800, latin: 5e3 };
  var cacheLimit = 64;
  var cache = /* @__PURE__ */ new Map();
  var userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/77.0.3865.120 Safari/537.36";
  function chunkLength(text) {
    return /[\u3400-\u9fff\uf900-\ufaff]/.test(text) ? chunkLimits.cjk : chunkLimits.latin;
  }
  function describe(error) {
    if (error instanceof JarvisError) return error.detail ?? error.message;
    return error instanceof Error ? error.message : String(error);
  }
  function form(params) {
    return params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  }
  function header(headers, name) {
    const wanted = name.toLowerCase();
    for (const [key2, value] of Object.entries(headers)) {
      if (key2.toLowerCase() === wanted) return value;
    }
    return null;
  }
  function throttled(status, body) {
    if (status === 429 || status === 503) return true;
    const head = body.slice(0, 400).trimStart().toLowerCase();
    return head.startsWith("<!doctype") || head.startsWith("<html");
  }
  function retryAfterMs(headers) {
    const raw = header(headers, "Retry-After");
    if (raw === null) return null;
    const seconds = Number.parseInt(raw.trim(), 10);
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    return Math.min(seconds, 30) * 1e3;
  }
  async function gtxOnce(candidate, text, target, source) {
    const query = form([
      ["client", candidate.client],
      ["dj", "1"],
      ["dt", "t"],
      ["dt", "bd"],
      ["dt", "rm"],
      ["hl", "en"],
      ["ie", "UTF-8"],
      ["q", text],
      ["sl", source ?? "auto"],
      ["tl", target]
    ]);
    let response;
    try {
      response = await jarvis.net.fetch(`https://${candidate.host}/translate_a/single?${query}`, {
        method: "GET",
        headers: { "User-Agent": userAgent }
      });
    } catch (error) {
      return { kind: "failed", reason: describe(error) };
    }
    if (throttled(response.status, response.text)) {
      return { kind: "throttled", waitMs: retryAfterMs(response.headers) };
    }
    if (response.status !== 200) {
      return { kind: "failed", reason: `Google \u8FD4\u56DE ${response.status}` };
    }
    let parsed;
    try {
      parsed = JSON.parse(response.text);
    } catch {
      return { kind: "failed", reason: "Google \u8FD4\u56DE\u7684\u4E0D\u662F JSON\uFF0C\u514D\u8D39\u7AEF\u70B9\u7684\u683C\u5F0F\u53EF\u80FD\u53D8\u4E86" };
    }
    const body = parsed;
    const translated = (body.sentences ?? []).map((s) => s.trans ?? "").join("");
    if (translated.trim() === "") return { kind: "failed", reason: "Google \u6CA1\u6709\u8FD4\u56DE\u8BD1\u6587" };
    const detectedSource = body.src ?? null;
    return {
      kind: "ok",
      value: {
        text: translated,
        detectedSource,
        backend: "gtx",
        dictionary: readDictionary(body, detectedSource)
      }
    };
  }
  function readDictionary(body, detectedSource) {
    const senses = [];
    for (const entry of body.dict ?? []) {
      const pos = typeof entry.pos === "string" ? entry.pos.trim() : "";
      const terms = (entry.terms ?? []).filter((t) => typeof t === "string" && t.trim() !== "");
      if (terms.length === 0) continue;
      senses.push({ pos, short: posAbbreviations[pos.toLowerCase()] ?? pos, terms });
    }
    if (senses.length === 0) return null;
    const translit = (body.sentences ?? []).map((s) => s.src_translit).find((t) => typeof t === "string" && t.trim() !== "");
    const baseForm = (body.dict ?? []).map((e) => e.base_form).find((f) => typeof f === "string" && f.trim() !== "");
    return {
      baseForm: baseForm ?? null,
      phonetic: translit ? { text: translit.trim(), label: phoneticLabel(detectedSource) } : null,
      senses
    };
  }
  function key(candidate) {
    return `${candidate.host}|${candidate.client}`;
  }
  function cooling(candidate, now) {
    const until = coolingUntil.get(key(candidate));
    if (until === void 0) return false;
    if (until <= now) {
      coolingUntil.delete(key(candidate));
      return false;
    }
    return true;
  }
  async function gtx(text, target, source) {
    const now = Date.now();
    let reason;
    let tried = 0;
    for (let step = 0; step < candidates.length; step++) {
      const index = (preferred + step) % candidates.length;
      const candidate = candidates[index];
      if (cooling(candidate, now)) continue;
      tried += 1;
      const outcome = await gtxOnce(candidate, text, target, source);
      if (outcome.kind === "ok") {
        preferred = index;
        return outcome.value;
      }
      if (outcome.kind === "throttled") {
        coolingUntil.set(key(candidate), now + Math.max(cooldownMs, outcome.waitMs ?? 0));
        continue;
      }
      reason = outcome.reason;
    }
    if (reason !== void 0) throw new Error(reason);
    throw new Error(
      tried === 0 ? "Google \u7684\u514D\u8D39\u7AEF\u70B9\u8FD8\u5728\u9650\u6D41\u51B7\u5374\u91CC\u3002\u8FC7\u51E0\u5206\u949F\u518D\u8BD5\uFF0C\u6216\u8005\u5728\u8BBE\u7F6E\u91CC\u586B\u4E00\u4E2A API key" : "Google \u7684\u514D\u8D39\u7AEF\u70B9\u628A\u8FD9\u53F0\u673A\u5668\u9650\u6D41\u4E86\u3002\u8FC7\u51E0\u5206\u949F\u518D\u8BD5\uFF0C\u6216\u8005\u5728\u8BBE\u7F6E\u91CC\u586B\u4E00\u4E2A API key"
    );
  }
  async function v2(text, target, source, apiKey) {
    const response = await jarvis.net.fetch(
      `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ q: [text], target, format: "text", ...source ? { source } : {} })
      }
    );
    if (response.status === 403 || response.status === 400) {
      throw new Error("Google \u62D2\u7EDD\u4E86\u8FD9\u4E2A API key\uFF08\u68C0\u67E5\u5B83\u662F\u5426\u542F\u7528\u4E86 Cloud Translation API\uFF09");
    }
    if (response.status === 429) {
      throw new Error("\u8FD9\u4E2A API key \u7684\u914D\u989D\u7528\u5B8C\u4E86");
    }
    if (response.status !== 200) throw new Error(`Google Translation API \u8FD4\u56DE ${response.status}`);
    const body = JSON.parse(response.text);
    const first = body.data?.translations?.[0];
    if (!first?.translatedText) throw new Error("Google Translation API \u6CA1\u6709\u8FD4\u56DE\u8BD1\u6587");
    return {
      text: first.translatedText,
      detectedSource: first.detectedSourceLanguage ?? null,
      backend: "v2",
      // 官方 v2 **没有**词典这一段：它只翻译。填了 API key 的用户因此看不到词典卡，
      // 这写在扩展设置的说明里，不在这里悄悄退回免费端点补一次——那等于背着用户多发一个请求。
      dictionary: null
    };
  }
  function remember(key2, value) {
    if (cache.size >= cacheLimit) {
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
    cache.set(key2, value);
  }
  async function translate(text, target, apiKey, source = null) {
    const key2 = `${source ?? "auto"}\0${target}\0${apiKey ? "v2" : "gtx"}\0${text}`;
    const hit = cache.get(key2);
    if (hit) return hit;
    const pieces = ocr.chunk(text, chunkLength(text));
    if (pieces.length === 0) throw new Error("\u6CA1\u6709\u53EF\u7FFB\u8BD1\u7684\u6587\u5B57");
    const results = [];
    for (const piece of pieces) {
      try {
        results.push(apiKey ? await v2(piece, target, source, apiKey) : await gtx(piece, target, source));
      } catch (error) {
        throw new Error(describe(error));
      }
    }
    const first = results[0];
    const merged = {
      text: results.map((r) => r.text).join("\n\n"),
      detectedSource: first.detectedSource,
      backend: first.backend,
      // **分了块就没有词典。** 那时第一块的词条只描述前 1800 字里的一个词，
      // 把它挂在整段译文上等于指着一段话说"这是它的词性"。分块只发生在长文本上，
      // 而长文本 Google 本来也不给词条——这一行拦的是"万一它给了"。
      dictionary: pieces.length === 1 ? first.dictionary : null
    };
    remember(key2, merged);
    return merged;
  }
  function forgetTranslations() {
    cache.clear();
    coolingUntil.clear();
    preferred = 0;
  }

  // extensions/translation/src/session.ts
  var defaultPrefs = { targetLanguage: "zh-CN", alternateLanguage: "en", ocrLanguages: ["zh-Hans", "en-US"], autoCopy: false };
  var languageOptions = [
    { value: "zh-CN", title: "\u7B80\u4F53\u4E2D\u6587" },
    { value: "zh-TW", title: "\u7E41\u9AD4\u4E2D\u6587" },
    { value: "en", title: "English" },
    { value: "ja", title: "\u65E5\u672C\u8A9E" },
    { value: "ko", title: "\uD55C\uAD6D\uC5B4" },
    { value: "fr", title: "Fran\xE7ais" },
    { value: "de", title: "Deutsch" },
    { value: "es", title: "Espa\xF1ol" }
  ];
  var ocrLanguageOptions = [
    { value: "zh-Hans", title: "\u7B80\u4F53\u4E2D\u6587" },
    { value: "zh-Hant", title: "\u7E41\u9AD4\u4E2D\u6587" },
    { value: "en-US", title: "English" },
    { value: "ja-JP", title: "\u65E5\u672C\u8A9E" },
    { value: "ko-KR", title: "\uD55C\uAD6D\uC5B4" },
    { value: "fr-FR", title: "Fran\xE7ais" },
    { value: "de-DE", title: "Deutsch" },
    { value: "es-ES", title: "Espa\xF1ol" }
  ];
  function hasTranslatableText(text) {
    return /[\p{L}\p{N}]/u.test(text);
  }
  function toGoogle(code) {
    const lower = code.toLowerCase().replace("_", "-");
    if (lower.startsWith("zh")) return lower.includes("hant") || lower.includes("tw") || lower.includes("hk") ? "zh-TW" : "zh-CN";
    return lower.split("-")[0] ?? lower;
  }
  function sameLanguage(a, b) {
    return a !== null && toGoogle(a) === toGoogle(b);
  }
  function resolveTarget(detected, prefs) {
    return sameLanguage(detected, prefs.targetLanguage) ? prefs.alternateLanguage : prefs.targetLanguage;
  }
  function languageTitle(code) {
    let localized = null;
    try {
      localized = jarvis.text.language.displayName(code);
    } catch {
      localized = null;
    }
    if (localized && localized !== code) return localized;
    return languageOptions.find((o) => o.value === toGoogle(code))?.title ?? code;
  }
  function readPrefs(raw, previous) {
    return {
      targetLanguage: typeof raw["targetLanguage"] === "string" ? raw["targetLanguage"] : previous.targetLanguage,
      alternateLanguage: typeof raw["alternateLanguage"] === "string" ? raw["alternateLanguage"] : previous.alternateLanguage,
      ocrLanguages: Array.isArray(raw["ocrLanguages"]) ? raw["ocrLanguages"] : previous.ocrLanguages,
      autoCopy: typeof raw["autoCopy"] === "boolean" ? raw["autoCopy"] : previous.autoCopy
    };
  }
  function describe2(error) {
    if (error instanceof JarvisError) return error.detail ?? error.message;
    return error instanceof Error ? error.message : String(error);
  }
  function failureFor(error, headless = false) {
    if (error instanceof JarvisError && error.code === "permission.denied") {
      return {
        kind: "denied",
        title: "\u6CA1\u6709\u8FD9\u9879\u6388\u6743",
        body: headless ? `${describe2(error)}\u3002\u5728 \u8BBE\u7F6E \u203A \u6269\u5C55 \u203A \u622A\u5C4F\u7FFB\u8BD1 \u91CC\u6253\u5F00\u5B83\u3002` : `${describe2(error)}\u3002\u70B9\u300C\u6388\u6743\u300D\u518D\u95EE\u4E00\u6B21\uFF0C\u6216\u5728 \u8BBE\u7F6E \u203A \u6269\u5C55 \u91CC\u6253\u5F00\u3002`
      };
    }
    if (error instanceof JarvisError && error.code === "rate.limited") {
      return { kind: "network", title: "\u8BF7\u6C42\u592A\u9891\u7E41", body: "\u5BBF\u4E3B\u9650\u4E86\u8FD9\u4E2A\u6269\u5C55\u7684\u8C03\u7528\u9891\u7387\uFF0C\u7F13\u4E00\u7F13\u518D\u8BD5\u3002" };
    }
    return {
      kind: "network",
      title: "\u7FFB\u8BD1\u5931\u8D25",
      body: headless ? `${describe2(error)}\u3002\u518D\u622A\u4E00\u6B21\u8BD5\u8BD5\uFF1B\u7528\u300C\u622A\u5C4F\u7FFB\u8BD1\u300D\u80FD\u5728\u5F39\u7A97\u91CC\u770B\u5230\u539F\u6587\u5E76\u91CD\u8BD5\u3002` : `${describe2(error)}\u3002\u539F\u6587\u8FD8\u7559\u5728\u4E0A\u9762\uFF0C\u91CD\u8BD5\u4E0D\u7528\u518D\u622A\u4E00\u6B21\u3002`
    };
  }
  var Session = class {
    /**
     * - Parameter options: 构造选项；省略 = 前台会话（页面与弹窗）。
     */
    constructor(options = {}) {
      this.phase = "idle";
      this.source = "";
      this.origin = "typed";
      /** OCR 认出的行数；打字进来的原文按换行数。 */
      this.lines = 0;
      /**
       * 这一轮被忽略了（框到的那块里没有文字）。
       *
       * 它只活在一次 `capture()` 里，作用是**拦住那次提交**——宿主要等第一次提交才开弹窗，
       * 提交了就等于给一次误拖弹一个空框。
       */
      this.ignoredRound = false;
      this.image = null;
      this.imageSize = null;
      this.detected = { code: null, name: "" };
      /** 用户在语言行里手动指定的原文语言（Google 代码）；`null` = 自动检测。 */
      this.sourceOverride = null;
      this.target = defaultPrefs.targetLanguage;
      this.alternate = defaultPrefs.alternateLanguage;
      this.ocrLanguages = defaultPrefs.ocrLanguages;
      this.translation = null;
      this.elapsedMs = 0;
      this.autoCopied = false;
      /** 原文或语言改过、译文还是旧的。 */
      this.dirty = false;
      this.failure = null;
      /** `screenshot.capture` 抛过 `permission.unavailable`：Jarvis 自己还没有屏幕录制权限。 */
      this.systemPermissionMissing = false;
      /** 最近一次 `capture()` 的结局；还没框过为 `null`。 */
      this.captureOutcome = null;
      this.granted = /* @__PURE__ */ new Set();
      this.prefs = defaultPrefs;
      this.commands = [];
      this.targetTouched = false;
      this.alternateTouched = false;
      this.ocrTouched = false;
      this.prefsSubscribed = false;
      this.headless = options.headless ?? false;
    }
    has(id) {
      return this.granted.has(id);
    }
    /** 用户此刻配置的快捷键显示串；没配为 `undefined`。 */
    hotkey(commandID) {
      return this.commands.find((c) => c.id === commandID)?.hotkey ?? void 0;
    }
    get busy() {
      return this.phase === "capturing" || this.phase === "recognizing" || this.phase === "translating";
    }
    get targetTitle() {
      return languageTitle(this.target);
    }
    /**
     * 每次进入页面 / 弹窗 / 命令都会拿到最新的授权与偏好；命令上下文没有命令清单，留着上一次的。
     *
     * 后台会话不订阅偏好：静默命令每一次的上下文都带着此刻的偏好，订阅只会在一个
     * 空闲 60 秒就被收走的会话里多挂一条没人读的线。
     */
    adopt(context) {
      this.granted = new Set(context.granted);
      this.applyPrefs(context.preferences);
      if ("commands" in context) this.commands = context.commands;
      if (!this.prefsSubscribed && !this.headless) {
        this.prefsSubscribed = true;
        jarvis.preferences.onChange((changes) => this.applyPrefs({ ...changes }));
      }
    }
    applyPrefs(raw) {
      this.prefs = readPrefs(raw, this.prefs);
      if (!this.targetTouched) this.target = this.prefs.targetLanguage;
      if (!this.alternateTouched) this.alternate = this.prefs.alternateLanguage;
      if (!this.ocrTouched) this.ocrLanguages = this.prefs.ocrLanguages;
    }
    // ---------------------------------------------------------------------------
    // 编排
    // ---------------------------------------------------------------------------
    /** 框选一块并识字。返回 true = 认出了文字，可以接着翻；为什么没成看 `captureOutcome`。 */
    async capture() {
      const previous = this.translation ? "done" : "idle";
      this.phase = "capturing";
      this.failure = null;
      this.ignoredRound = false;
      this.captureOutcome = null;
      jarvis.ui.update();
      try {
        const shot = await jarvis.screenshot.capture({
          selectionOnly: true,
          recognizeText: true,
          ocr: { languages: this.ocrLanguages, level: "accurate" },
          hint: "\u677E\u624B\u5373\u7FFB\u8BD1",
          // 不压暗、不画参照线：用户此刻在**读屏幕上那段字**，把它压暗再盖上网格
          // 等于让他先把工具的装饰读掉一遍。光标尾巴上挂一枚 translate，
          // 好让他一眼看出这一下按的是翻译不是截图。
          appearance: { dim: false, guides: false, cursorSymbol: "translate" }
        });
        this.systemPermissionMissing = false;
        this.image = shot.file;
        this.imageSize = { width: shot.width, height: shot.height };
        const recognized = this.adoptOCR(shot.ocr, "screenshot", previous);
        this.captureOutcome = recognized ? "captured" : "empty";
        return recognized;
      } catch (error) {
        if (error instanceof JarvisError && error.code === "cancelled") {
          this.captureOutcome = "cancelled";
          this.phase = previous;
          return false;
        }
        if (error instanceof JarvisError && error.code === "permission.unavailable") {
          this.captureOutcome = "systemPermission";
          this.systemPermissionMissing = true;
          this.phase = previous;
          return false;
        }
        if (error instanceof JarvisError && error.code === "permission.denied") {
          this.captureOutcome = "denied";
          this.granted.delete("screenshot.capture");
          this.phase = previous;
          return false;
        }
        this.captureOutcome = "failed";
        this.fail(failureFor(error, this.headless));
        return false;
      } finally {
        if (this.ignoredRound && !this.headless) {
          await jarvis.ui.dismissPopover().catch(() => void 0);
        } else {
          jarvis.ui.update();
        }
      }
    }
    /**
     * 把 OCR 的行合成段落、检测语言，作为新的原文。
     *
     * `previous` 是这次动作开始前的阶段：框到的那块里没有文字时要回到它，当这一次没发生过。
     */
    adoptOCR(result, origin, previous = "idle") {
      const lines = result?.lines ?? [];
      this.origin = origin;
      this.lines = lines.length;
      this.translation = null;
      this.dirty = false;
      this.autoCopied = false;
      this.sourceOverride = null;
      const draft = lines.length === 0 ? "" : ocr.mergeLines(lines);
      if (!hasTranslatableText(draft)) {
        this.source = "";
        this.detected = { code: null, name: "" };
        if (origin === "screenshot") {
          this.phase = previous;
          this.ignoredRound = true;
          return false;
        }
        this.fail({
          kind: "empty",
          title: "\u6CA1\u8BA4\u51FA\u6587\u5B57",
          body: "\u8FD9\u5F20\u56FE\u91CC\u6CA1\u6709\u53EF\u8BC6\u522B\u7684\u6587\u5B57\u3002"
        });
        return false;
      }
      this.detect(draft);
      this.source = ocr.mergeLines(lines, this.detected.code ? { language: this.detected.code } : {});
      this.phase = "recognizing";
      return hasTranslatableText(this.source);
    }
    detect(text) {
      try {
        const result = jarvis.text.language.detect(text, { hints: this.ocrLanguages });
        this.detected = { code: result.code, name: result.code ? languageTitle(result.code) : "" };
      } catch {
        this.detected = { code: null, name: "" };
      }
    }
    /** 把当前原文翻成目标语言。返回 true = 有译文了。 */
    async translate() {
      const text = this.source.trim();
      if (text === "") return false;
      this.phase = "translating";
      this.failure = null;
      jarvis.ui.update();
      const hold = jarvis.panel.hold("\u6B63\u5728\u7FFB\u8BD1");
      const started = Date.now();
      try {
        if (!this.detected.code && !this.sourceOverride) this.detect(text);
        const from = this.sourceOverride ?? this.detected.code;
        if (!this.targetTouched) this.target = resolveTarget(from, { ...this.prefs, alternateLanguage: this.alternate });
        const apiKey = await this.readAPIKey();
        this.translation = await translate(text, this.target, apiKey, this.sourceOverride);
        if (!this.detected.code && this.translation.detectedSource) {
          this.detected = { code: this.translation.detectedSource, name: languageTitle(this.translation.detectedSource) };
        }
        this.elapsedMs = Date.now() - started;
        this.dirty = false;
        this.phase = "done";
        this.autoCopied = false;
        if (this.prefs.autoCopy && this.has("clipboard.write")) {
          try {
            await jarvis.clipboard.write(this.translation.text);
            this.autoCopied = true;
          } catch {
          }
        }
        return true;
      } catch (error) {
        this.fail(failureFor(error, this.headless));
        return false;
      } finally {
        hold.release();
        jarvis.ui.update();
      }
    }
    async readAPIKey() {
      try {
        const key2 = await jarvis.preferences.get("apiKey");
        return typeof key2 === "string" && key2.trim() !== "" ? key2.trim() : null;
      } catch {
        return null;
      }
    }
    /** 剪贴板里是图就先识字，是文字就直接当原文。返回 true = 有原文了。 */
    async readClipboard() {
      this.failure = null;
      try {
        const picture = await jarvis.clipboard.readImage();
        if (picture) {
          this.image = picture;
          this.imageSize = null;
          this.source = "";
          this.phase = "recognizing";
          jarvis.ui.update();
          const result = await jarvis.ocr.recognize(picture, { languages: this.ocrLanguages, level: "accurate" });
          return this.adoptOCR(result, "clipboard");
        }
        const text = await jarvis.clipboard.read();
        if (text === null || text.trim() === "") {
          this.fail({ kind: "clipboard", title: "\u526A\u8D34\u677F\u662F\u7A7A\u7684", body: "\u526A\u8D34\u677F\u91CC\u6CA1\u6709\u6587\u5B57\uFF0C\u4E5F\u6CA1\u6709\u56FE\u7247\u3002\u5148\u590D\u5236\u4E00\u6BB5\u6587\u5B57\u6216\u4E00\u5F20\u56FE\u3002" });
          return false;
        }
        this.adoptText(text, "clipboard");
        return true;
      } catch (error) {
        this.fail(failureFor(error, this.headless));
        return false;
      } finally {
        jarvis.ui.update();
      }
    }
    /**
     * 拿一段现成的文字当新的原文：剪贴板里的字，或 `/translate` 后面跟的那一段。
     *
     * 与 `setSource`（用户在编辑框里打字）不同，这是**新的一次**：上一张截图、上一份译文、
     * 手动指定的原文语言全部作废，否则页面上会出现"新原文配旧缩略图"的一屏。
     * - Parameter text: 原文，原样保留（首尾空白由翻译时的 `trim()` 处理）。
     * - Parameter origin: 从哪来的；只影响页面上那句「N 行」读数画不画。
     * - Returns: 无。
     */
    adoptText(text, origin) {
      this.source = text;
      this.origin = origin;
      this.lines = text.split(/\r?\n/).length;
      this.image = null;
      this.imageSize = null;
      this.translation = null;
      this.sourceOverride = null;
      this.dirty = false;
      this.failure = null;
      this.detect(text);
      this.phase = "recognizing";
    }
    fail(failure) {
      this.failure = failure;
      this.phase = "failed";
    }
    /**
     * 静默命令没成时也得让用户知道：横幅把原因说完整。
     *
     * 横幅是**唯一**的回音：静默命令跑在后台会话里，失败的那一屏状态只活在后台会话的内存里，
     * 点横幅展开的页面是前台会话，画不出它——所以正文要自己说得通（`failureFor(…, headless)`），
     * 不指向任何一颗按钮。没有横幅授权时只能记一条日志。
     * - Returns: 无；横幅发不出去时也不抛（失败的回音再失败，没有第三条路）。
     */
    async reportFailureSilently() {
      const notice = this.failure ?? this.captureNotice();
      if (!notice) return;
      if (!this.has("notifications.post")) {
        jarvis.log.warn("\u9759\u9ED8\u547D\u4EE4\u5931\u8D25\uFF0C\u4F46\u6CA1\u6709\u6A2A\u5E45\u6388\u6743", notice);
        return;
      }
      try {
        await jarvis.notifications.post({ title: notice.title, body: notice.body });
      } catch (error) {
        jarvis.log.warn("\u9759\u9ED8\u547D\u4EE4\u5931\u8D25\u7684\u6A2A\u5E45\u6CA1\u53D1\u51FA\u53BB", describe2(error));
      }
    }
    /**
     * 框选那一步没成、但又不是"翻译失败"时，静默命令要说的那一句。
     *
     * Esc（`cancelled`）与框空了（`empty`）**不说**：前者是用户自己按的，后者几乎总是误拖——
     * 与原地弹窗"当这一次没发生过"同一条规矩。缺权限要说：页面上那两张授权说明在后台会话里画不出来，
     * 不说的话用户只会觉得快捷键坏了。
     * - Returns: 横幅的标题与正文；不需要说时为 `null`。
     */
    captureNotice() {
      switch (this.captureOutcome) {
        case "systemPermission":
          return { title: "Jarvis \u8FD8\u6CA1\u6709\u5C4F\u5E55\u5F55\u5236\u6743\u9650", body: "\u6253\u5F00 \u7CFB\u7EDF\u8BBE\u7F6E \u203A \u9690\u79C1\u4E0E\u5B89\u5168\u6027 \u203A \u5C4F\u5E55\u5F55\u5236\uFF0C\u628A Jarvis \u62D6\u8FDB\u5217\u8868\uFF0C\u518D\u6309\u4E00\u6B21\u5FEB\u6377\u952E\u3002" };
        case "denied":
          return { title: "\u6CA1\u6709\u622A\u56FE\u7684\u6388\u6743", body: "\u8FD9\u6761\u547D\u4EE4\u8981\u5148\u6846\u9009\u5C4F\u5E55\u3002\u5728 \u8BBE\u7F6E \u203A \u6269\u5C55 \u203A \u622A\u5C4F\u7FFB\u8BD1 \u91CC\u6253\u5F00\u300C\u622A\u53D6\u5C4F\u5E55\u300D\u3002" };
        default:
          return null;
      }
    }
    async requestCapabilities(ids) {
      const result = await jarvis.permissions.request(ids);
      this.granted = /* @__PURE__ */ new Set([...this.granted, ...result.granted]);
      jarvis.ui.update();
    }
    async openScreenRecordingSettings() {
      await jarvis.permissions.openSystemSettings("screenRecording");
    }
    speak(text, language) {
      if (!this.has("speech.speak") || text.trim() === "") return;
      void jarvis.speech.speak(text, language ? { language } : {});
    }
    // ---------------------------------------------------------------------------
    // 用户在页面 / 弹窗里改东西
    // ---------------------------------------------------------------------------
    setSource(value) {
      this.source = value;
      this.origin = "typed";
      this.lines = value === "" ? 0 : value.split(/\r?\n/).length;
      this.sourceOverride = null;
      this.dirty = this.translation !== null;
      if (value.trim() !== "") this.detect(value);
      else this.detected = { code: null, name: "" };
      if (this.phase === "failed" && this.failure?.kind === "empty") {
        this.failure = null;
        this.phase = "recognizing";
      }
    }
    setTarget(code) {
      this.target = code;
      this.targetTouched = true;
      this.dirty = this.translation !== null;
    }
    setAlternate(code) {
      this.alternate = code;
      this.alternateTouched = true;
    }
    /** `"auto"` = 让 Google 自己判。 */
    setSourceOverride(code) {
      this.sourceOverride = code === "auto" ? null : code;
      this.dirty = this.translation !== null;
    }
    toggleOCRLanguage(code) {
      this.ocrTouched = true;
      this.ocrLanguages = this.ocrLanguages.includes(code) ? this.ocrLanguages.filter((c) => c !== code) : [...this.ocrLanguages, code];
      if (this.ocrLanguages.length === 0) this.ocrLanguages = [code];
    }
    /** 语言改了就立刻重翻——弹窗里没有「翻译」按钮的位置，也不该有。 */
    retranslate() {
      if (this.source.trim() === "" || this.busy) return;
      void this.translate();
    }
    /**
     * 「清空」：回到空屏。语言行里手动改过的也一并回到偏好——这是用户唯一的"重来"。
     *
     * 译文缓存也一起丢掉。缓存平时是好事（重复翻译同一段不再打 Google，那是唯一能真正减少
     * IP 暴露的手段），但「清空」这个动作的含义就是"把刚才那次忘掉"——留着缓存的话，
     * 用户重新截同一块屏会拿到一份他以为已经丢掉的旧译文。
     */
    clear() {
      forgetTranslations();
      this.targetTouched = false;
      this.alternateTouched = false;
      this.ocrTouched = false;
      this.applyPrefs({});
      this.systemPermissionMissing = false;
      this.phase = "idle";
      this.source = "";
      this.origin = "typed";
      this.lines = 0;
      this.image = null;
      this.imageSize = null;
      this.detected = { code: null, name: "" };
      this.sourceOverride = null;
      this.translation = null;
      this.elapsedMs = 0;
      this.autoCopied = false;
      this.dirty = false;
      this.failure = null;
    }
  };

  // extensions/translation/src/dictionary.ts
  function dictionaryRows(s) {
    const dictionary = s.translation?.dictionary;
    if (!dictionary) return [];
    const rows = [];
    const phonetic = phoneticRow(s, dictionary);
    if (phonetic) rows.push(phonetic);
    dictionary.senses.forEach((sense, index) => rows.push(senseRow(sense, index)));
    const base = baseFormNote(s, dictionary);
    if (base) rows.push(base);
    return rows;
  }
  function headword(s, dictionary) {
    return dictionary.baseForm ?? s.source.trim();
  }
  function phoneticRow(s, dictionary) {
    if (!dictionary.phonetic) return null;
    const word = headword(s, dictionary);
    return ui.stack({
      key: "phonetic",
      axis: "horizontal",
      spacing: "tight",
      alignment: "center",
      children: [
        ui.badge({ key: "phonetic-label", title: dictionary.phonetic.label, tint: "neutral" }),
        ui.text({ key: "phonetic-text", text: `/ ${dictionary.phonetic.text} /`, style: "mono", selectable: true }),
        ui.button({
          key: "speak-word",
          title: "\u6717\u8BFB",
          symbol: "speaker.wave.2",
          variant: "secondary",
          size: "inline",
          // 读的是**词条**不是整段原文：截到 `founded` 时词条是 `found`，
          // 而这一枚按钮就贴在 `found` 的音标旁边，读出另一个词会读成一句自相矛盾的话。
          disabled: !s.has("speech.speak") || word === "",
          help: `\u6717\u8BFB ${word}`,
          onPress: () => s.speak(word, s.detected.code)
        })
      ]
    });
  }
  function senseRow(sense, index) {
    const children = [];
    if (sense.short !== "") {
      children.push(ui.badge({ key: `pos-${index}`, title: sense.short, tint: "accent" }));
    }
    children.push(
      ui.text({ key: `terms-${index}`, text: sense.terms.join("; "), style: "body", selectable: true })
    );
    return ui.stack({ key: `sense-${index}`, axis: "horizontal", spacing: "tight", children });
  }
  function baseFormNote(s, dictionary) {
    const base = dictionary.baseForm;
    if (!base) return null;
    const source = s.source.trim();
    const normalise = (text) => text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (normalise(base) === normalise(source)) return null;
    return ui.text({ key: "dict-base", text: `\u8BCD\u6761\u6309 ${base} \u67E5`, style: "footnote" });
  }

  // extensions/translation/src/page.ts
  var FOOTNOTE = "Vision \u8BC6\u522B\u6587\u5B57\u3001\u5408\u5E76\u6BB5\u843D\u3001\u68C0\u6D4B\u8BED\u8A00\uFF0C\u518D\u7ECF Google \u7FFB\u8BD1\uFF1B\u514D\u8D39\u7AEF\u70B9\u65E0\u9700 key\uFF0C\u586B\u4E86 API key \u8D70\u5B98\u65B9\u63A5\u53E3\u3002\u5168\u5C40\u641C\u7D22\u91CC /translate \u540E\u9762\u8DDF\u4E00\u6BB5\u5B57\u4E5F\u80FD\u76F4\u63A5\u7FFB\u3002";
  function renderPage(s) {
    const children = [];
    const fresh = s.phase === "idle" && s.source === "" && s.translation === null;
    if (!s.has("screenshot.capture")) children.push(deniedCaptureSection(s));
    else if (fresh) children.push(captureSection(s));
    if (fresh) {
      if (!s.has("screenshot.capture")) children.push(fallbackSection(s));
      else children.push(languageSection(s));
      children.push(ui.text({ text: FOOTNOTE, style: "footnote" }));
    } else {
      children.push(sourceSection(s), translationSection(s), actionsRow(s));
      const note = footnote(s);
      if (note) children.push(ui.text({ key: "footnote", text: note, style: "footnote" }));
    }
    return ui.scroll({ children });
  }
  function captureSection(s) {
    const hotkeyT = s.hotkey("capture-translate");
    const hotkeyO = s.hotkey("capture-copy");
    const children = [];
    if (s.systemPermissionMissing) children.push(systemPermissionNote(s));
    children.push(
      ui.empty({ symbol: "viewfinder", title: "\u6846\u9009\u5C4F\u5E55\u4E0A\u4EFB\u610F\u4E00\u5757", hint: "\u677E\u624B\u5C31\u7FFB\u8BD1\uFF0C\u8BD1\u6587\u8D34\u7740\u9009\u533A\u5F39\u51FA\u6765" }),
      ui.stack({
        axis: "horizontal",
        spacing: "tight",
        alignment: "center",
        children: [
          ui.button({
            key: "capture-button",
            title: "\u622A\u5C4F\u7FFB\u8BD1",
            symbol: "viewfinder",
            variant: "primary",
            size: "bar",
            disabled: s.busy,
            help: "\u6846\u9009\u5C4F\u5E55\u4E0A\u7684\u4E00\u5757\uFF0C\u8BC6\u5B57\u5E76\u7FFB\u8BD1",
            onPress: () => void jarvis.commands.run("capture-translate")
          }),
          ...hotkeyT ? [ui.keycap({ text: hotkeyT })] : []
        ]
      }),
      ui.stack({
        axis: "horizontal",
        spacing: "tight",
        alignment: "center",
        children: [
          clipboardButton(s),
          ui.button({
            key: "capture-copy",
            title: "\u622A\u5C4F\u8BD1\u6587\u5165\u526A\u8D34\u677F",
            variant: "secondary",
            size: "inline",
            disabled: s.busy || !s.has("clipboard.write"),
            help: "\u6846\u9009\u4E00\u5757\uFF0C\u7FFB\u8BD1\u540E\u76F4\u63A5\u590D\u5236\uFF0C\u4E0D\u5F00\u9762\u677F",
            onPress: () => void jarvis.commands.run("capture-copy")
          }),
          ...hotkeyO ? [ui.keycap({ text: hotkeyO })] : []
        ]
      })
    );
    return ui.section({ key: "capture", title: "\u622A\u5C4F \xB7 CAPTURE", trailing: hotkeyT ?? "", children });
  }
  function deniedCaptureSection(s) {
    const children = [deniedCaptureNote(s)];
    if (s.systemPermissionMissing) children.push(systemPermissionNote(s));
    return ui.section({ key: "capture", title: "\u622A\u5C4F \xB7 CAPTURE", trailing: "\u672A\u6388\u6743", tint: "alert", children });
  }
  function fallbackSection(s) {
    return ui.section({
      key: "fallback",
      title: "\u8FD8\u80FD\u505A\u7684 \xB7 FALLBACK",
      children: [
        ui.stack({
          axis: "horizontal",
          spacing: "regular",
          alignment: "center",
          children: [clipboardButton(s), ui.text({ text: "\u526A\u8D34\u677F\u91CC\u662F\u56FE\u5C31\u5148\u8BC6\u5B57\uFF0C\u662F\u6587\u5B57\u5C31\u76F4\u63A5\u7FFB", style: "subtle" })]
        })
      ]
    });
  }
  function languageSection(s) {
    const shown = ocrLanguageOptions.filter((o, i) => i < 4 || s.ocrLanguages.includes(o.value)).slice(0, 5);
    const row = (label, control) => ui.stack({ axis: "horizontal", spacing: "regular", alignment: "center", children: [ui.text({ text: label, style: "body" }), ui.spacer(), control] });
    return ui.section({
      key: "language",
      title: "\u8BED\u8A00 \xB7 LANGUAGE",
      trailing: "AUTO-DETECT",
      children: [
        row("\u7FFB\u8BD1\u6210", ui.picker({ key: "target", layout: "compact", label: "\u7FFB\u8BD1\u6210", options: languageOptions, value: s.target, onChange: (v) => s.setTarget(v) })),
        row(
          "\u539F\u6587\u5DF2\u662F\u76EE\u6807\u8BED\u8A00\u65F6",
          ui.picker({
            key: "alternate",
            layout: "compact",
            label: "\u539F\u6587\u5DF2\u662F\u76EE\u6807\u8BED\u8A00\u65F6\u7FFB\u6210",
            options: languageOptions.filter((o) => o.value !== s.target),
            value: s.alternate,
            onChange: (v) => s.setAlternate(v)
          })
        ),
        row(
          "\u8BC6\u522B\u8BED\u8A00",
          ui.stack({
            axis: "horizontal",
            spacing: "tight",
            children: shown.map(
              (o) => ui.chip({
                key: `ocr-${o.value}`,
                title: o.title,
                selected: s.ocrLanguages.includes(o.value),
                help: `\u8BC6\u522B${o.title}`,
                onPress: () => s.toggleOCRLanguage(o.value)
              })
            )
          })
        )
      ]
    });
  }
  function sourceSection(s) {
    const parts = [];
    if (s.detected.name) parts.push(s.detected.name);
    if (s.lines > 0 && s.origin !== "typed") parts.push(`${s.lines} \u884C`);
    const children = [];
    if (!s.has("screenshot.capture")) children.push(deniedCaptureNote(s));
    if (s.image) {
      const size = s.imageSize ? ` \xB7 ${s.imageSize.width}\xD7${s.imageSize.height}` : "";
      children.push(ui.image({ key: "shot", file: s.image, label: s.origin === "screenshot" ? `\u521A\u622A\u5230\u7684\u90A3\u4E00\u5757${size}` : "\u526A\u8D34\u677F\u91CC\u7684\u56FE\u7247", size: "small" }));
    }
    if (s.phase === "recognizing" && s.source === "") {
      children.push(ui.progress({ tint: "accent", label: "\u8BC6\u522B\u4E2D \xB7 Vision" }));
    } else {
      children.push(
        ui.editor({
          key: "source",
          value: s.source,
          rows: 4,
          maxRows: 10,
          label: "\u539F\u6587",
          placeholder: "\u628A\u8981\u7FFB\u8BD1\u7684\u6587\u5B57\u653E\u5230\u8FD9\u91CC\u2026",
          onChange: (v) => s.setSource(v)
        })
      );
    }
    const actions = [
      { id: "speak-source", title: "\u6717\u8BFB\u539F\u6587", symbol: "speaker.wave.2", help: "\u6717\u8BFB\u539F\u6587", disabled: !s.has("speech.speak") || s.source.trim() === "", onPress: () => s.speak(s.source, s.detected.code) },
      { id: "clear", title: "\u6E05\u7A7A", symbol: "xmark.circle", help: "\u6E05\u7A7A\u539F\u6587\u4E0E\u8BD1\u6587", disabled: s.busy, onPress: () => s.clear() }
    ];
    return ui.section({ key: "source-section", title: "\u539F\u6587 \xB7 SOURCE", trailing: parts.join(" \xB7 ") || `${Array.from(s.source).length} \u5B57\u7B26`, actions, children });
  }
  function translationSection(s) {
    const failed = s.phase === "failed" && s.failure !== null;
    const children = [];
    if (!s.has("network.https")) {
      children.push(
        ui.note({
          key: "network-denied",
          tint: "alert",
          symbol: "lock",
          title: "\u6CA1\u6709\u8BBF\u95EE Google \u7FFB\u8BD1\u7684\u6388\u6743",
          body: "\u8BD1\u6587\u8981\u7ECF translate.googleapis.com \u53D6\u56DE\uFF1B\u4E0D\u6388\u6743\u5C31\u53EA\u80FD\u8BC6\u5B57\uFF0C\u4E0D\u80FD\u7FFB\u8BD1\u3002",
          actions: [{ id: "grant-network", title: "\u6388\u6743", onPress: () => void s.requestCapabilities(["network.https"]) }]
        })
      );
    }
    if (s.phase === "translating") {
      children.push(
        ui.progress({ tint: "accent", label: "\u7FFB\u8BD1\u4E2D \xB7 Google" }),
        ui.note({ key: "hold", tint: "accent", symbol: "hourglass", body: "\u7FFB\u8BD1\u671F\u95F4\u9762\u677F hold \u4F4F\uFF0C\u4E0D\u4F1A\u81EA\u5DF1\u6536\u56DE\uFF1B30 \u79D2\u6CA1\u56DE\u6765\u7B97\u5931\u8D25\u3002" })
      );
    }
    if (failed && s.failure) {
      children.push(ui.note({ key: "failure", tint: "danger", symbol: "exclamationmark.triangle", title: s.failure.title, body: s.failure.body, actions: failureActions(s) }));
    }
    if (s.phase !== "translating" && !failed) {
      children.push(
        ui.result({
          key: "translation",
          text: s.translation?.text ?? "",
          copy: true,
          tint: s.translation ? "accent" : "neutral",
          empty: s.source.trim() === "" ? "\u8BD1\u6587\u4F1A\u51FA\u73B0\u5728\u8FD9\u91CC" : "\u6309\u300C\u7FFB\u8BD1\u300D\u628A\u4E0A\u9762\u7684\u539F\u6587\u7FFB\u51FA\u6765"
        }),
        ...dictionaryRows(s)
      );
    }
    const trailing = failed ? "\u5931\u8D25" : s.phase === "translating" ? "\u7FFB\u8BD1\u4E2D" : s.translation ? `GOOGLE \xB7 ${s.targetTitle}` : "";
    const actions = [
      { id: "speak-translation", title: "\u6717\u8BFB\u8BD1\u6587", symbol: "speaker.wave.2", help: "\u6717\u8BFB\u8BD1\u6587", disabled: !s.has("speech.speak") || !s.translation, onPress: () => s.speak(s.translation?.text ?? "", s.target) }
    ];
    return ui.section({ key: "translation-section", title: "\u8BD1\u6587 \xB7 TRANSLATION", trailing, tint: failed ? "danger" : "neutral", actions, children });
  }
  function actionsRow(s) {
    const hotkeyT = s.hotkey("capture-translate");
    const children = [
      ui.button({
        key: "capture-button",
        title: s.translation || s.phase === "failed" ? "\u518D\u622A\u4E00\u5757" : "\u622A\u5C4F\u7FFB\u8BD1",
        symbol: "viewfinder",
        variant: "primary",
        size: "bar",
        disabled: s.busy || !s.has("screenshot.capture"),
        help: "\u6846\u9009\u5C4F\u5E55\u4E0A\u7684\u4E00\u5757\uFF0C\u8BC6\u5B57\u5E76\u7FFB\u8BD1",
        onPress: () => void jarvis.commands.run("capture-translate")
      })
    ];
    if (hotkeyT) children.push(ui.keycap({ text: hotkeyT }));
    if (s.translation && !s.dirty) {
      children.push(ui.copy({ key: "copy-translation", text: s.translation.text, label: "\u590D\u5236\u8BD1\u6587", variant: "chip", disabled: s.busy }));
    } else if (s.phase === "failed" && s.source.trim() !== "") {
      children.push(ui.copy({ key: "copy-source", text: s.source, label: "\u590D\u5236\u539F\u6587", variant: "chip" }));
    } else {
      children.push(
        ui.button({
          key: "translate",
          title: "\u7FFB\u8BD1",
          symbol: "arrow.right",
          variant: "secondary",
          size: "bar",
          disabled: s.busy || s.source.trim() === "" || !s.has("network.https"),
          help: "\u628A\u4E0A\u9762\u7684\u539F\u6587\u7FFB\u8BD1\u6210\u76EE\u6807\u8BED\u8A00",
          onPress: () => void s.translate()
        })
      );
    }
    return ui.stack({ key: "actions", axis: "horizontal", spacing: "regular", alignment: "center", children });
  }
  function footnote(s) {
    if (s.phase === "done" && s.translation) {
      const host = s.translation.backend === "v2" ? "translation.googleapis.com" : "translate.googleapis.com";
      return `${s.autoCopied ? "\u5DF2\u81EA\u52A8\u590D\u5236\u8BD1\u6587 \xB7 " : ""}${(s.elapsedMs / 1e3).toFixed(1)} s \xB7 ${host}`;
    }
    if (s.phase === "translating") return "\u9762\u677F\u5728\u8BD1\u6587\u56DE\u6765\u524D\u4E0D\u4F1A\u81EA\u52A8\u6536\u56DE";
    if (s.dirty) return "\u539F\u6587\u6216\u8BED\u8A00\u6539\u8FC7\u4E86\uFF0C\u6309\u300C\u7FFB\u8BD1\u300D\u91CD\u7FFB";
    return null;
  }
  function clipboardButton(s) {
    return ui.button({
      key: "translate-clipboard",
      title: "\u7FFB\u8BD1\u526A\u8D34\u677F",
      variant: "secondary",
      size: "inline",
      disabled: s.busy || !s.has("clipboard.read"),
      help: "\u628A\u526A\u8D34\u677F\u91CC\u7684\u6587\u5B57\u6216\u56FE\u7247\u62FF\u6765\u7FFB\u8BD1",
      onPress: () => void jarvis.commands.run("translate-clipboard")
    });
  }
  function deniedCaptureNote(s) {
    return ui.note({
      key: "capture-denied",
      tint: "alert",
      symbol: "lock",
      title: "\u6CA1\u6709\u622A\u56FE\u7684\u6388\u6743",
      body: "\u7B2C\u4E00\u6B21\u8FDB\u5165\u65F6\u4F60\u5173\u6389\u4E86\u300C\u622A\u53D6\u5C4F\u5E55\u300D\u3002\u6CA1\u6709\u5B83\uFF0C\u8FD9\u4E2A\u6269\u5C55\u53EA\u80FD\u7FFB\u8BD1\u526A\u8D34\u677F\u91CC\u7684\u6587\u5B57\u6216\u56FE\u7247\u3002",
      actions: [{ id: "grant-capture", title: "\u6388\u6743", onPress: () => void s.requestCapabilities(["screenshot.capture"]) }]
    });
  }
  function systemPermissionNote(s) {
    return ui.note({
      key: "system-permission",
      tint: "neutral",
      symbol: "rectangle.dashed.badge.record",
      title: "Jarvis \u8FD8\u6CA1\u6709\u5C4F\u5E55\u5F55\u5236\u6743\u9650",
      body: "\u7CFB\u7EDF\u90A3\u4E00\u5C42\u4E5F\u8981\u70B9\u5934\uFF1A\u6253\u5F00\u7CFB\u7EDF\u8BBE\u7F6E \u203A \u9690\u79C1\u4E0E\u5B89\u5168\u6027 \u203A \u5C4F\u5E55\u5F55\u5236\uFF0C\u628A Jarvis \u62D6\u8FDB\u5217\u8868\u3002",
      actions: [{ id: "system-settings", title: "\u6253\u5F00\u7CFB\u7EDF\u8BBE\u7F6E", onPress: () => void s.openScreenRecordingSettings() }]
    });
  }
  function failureActions(s) {
    const actions = [];
    const kind = s.failure?.kind;
    if (kind === "denied") {
      actions.push({ id: "grant-network", title: "\u6388\u6743", onPress: () => void s.requestCapabilities(["network.https"]) });
    } else if (kind === "empty" || kind === "clipboard") {
      actions.push({ id: "recapture", title: "\u518D\u622A\u4E00\u5757", disabled: !s.has("screenshot.capture"), onPress: () => void jarvis.commands.run("capture-translate") });
    } else {
      actions.push({ id: "retry", title: "\u91CD\u8BD5", onPress: () => void s.translate() });
    }
    if (kind === "network") {
      actions.push({ id: "settings", title: "\u586B API key \u8D70\u5B98\u65B9\u63A5\u53E3", onPress: () => void jarvis.system.openExtensionSettings() });
    }
    return actions;
  }

  // extensions/translation/src/popover.ts
  function renderPopover(s) {
    return ui.scroll({ children: [sourceCard(s), languageRow(s), resultCard(s)] });
  }
  function sourceCard(s) {
    const meta = [];
    if (s.lines > 0 && s.origin !== "typed") meta.push(`${s.lines} \u884C`);
    if (s.imageSize) meta.push(`${s.imageSize.width}\xD7${s.imageSize.height}`);
    return ui.card({
      key: "source-card",
      children: [
        ui.editor({ key: "source", value: s.source, rows: 3, minRows: 2, maxRows: 6, label: "\u539F\u6587", placeholder: "\u628A\u8981\u7FFB\u8BD1\u7684\u6587\u5B57\u653E\u5230\u8FD9\u91CC\u2026", onChange: (v) => s.setSource(v) }),
        ui.stack({
          axis: "horizontal",
          spacing: "tight",
          alignment: "center",
          children: [
            ...s.detected.name ? [ui.badge({ key: "detected", title: `\u8BC6\u522B\u4E3A ${s.detected.name}`, tint: "neutral" })] : [],
            ui.button({
              key: "speak-source",
              title: "\u6717\u8BFB",
              symbol: "speaker.wave.2",
              variant: "secondary",
              size: "inline",
              disabled: !s.has("speech.speak") || s.source.trim() === "",
              help: "\u6717\u8BFB\u539F\u6587",
              onPress: () => s.speak(s.source, s.detected.code)
            }),
            ui.copy({ key: "copy-source", text: s.source, label: "\u590D\u5236\u539F\u6587", variant: "chip", disabled: s.source.trim() === "" }),
            ui.spacer(),
            ...meta.length ? [ui.text({ key: "source-meta", text: meta.join(" \xB7 "), style: "footnote" })] : []
          ]
        })
      ]
    });
  }
  function languageRow(s) {
    const fromOptions = [{ value: "auto", title: s.detected.name ? `${s.detected.name} \xB7 \u81EA\u52A8\u68C0\u6D4B` : "\u81EA\u52A8\u68C0\u6D4B" }, ...languageOptions];
    return ui.stack({
      key: "language",
      axis: "horizontal",
      spacing: "regular",
      alignment: "center",
      children: [
        ui.picker({
          key: "from",
          layout: "compact",
          label: "\u539F\u6587\u8BED\u8A00",
          options: fromOptions,
          value: s.sourceOverride ?? "auto",
          disabled: s.busy,
          onChange: (v) => {
            s.setSourceOverride(v);
            s.retranslate();
          }
        }),
        ui.symbol({ name: "arrow.left.arrow.right", size: "small", tint: "neutral" }),
        ui.picker({
          key: "to",
          layout: "compact",
          label: "\u7FFB\u8BD1\u6210",
          options: languageOptions,
          value: s.target,
          disabled: s.busy,
          onChange: (v) => {
            s.setTarget(v);
            s.retranslate();
          }
        })
      ]
    });
  }
  function resultCard(s) {
    const done = s.phase === "done" && s.translation !== null;
    const hotkeyT = s.hotkey("capture-translate");
    const children = [];
    if (s.phase === "translating") {
      children.push(
        ui.progress({ tint: "accent", label: "\u7FFB\u8BD1\u4E2D \xB7 Google" }),
        ui.text({ key: "hold", text: "\u539F\u6587\u5DF2\u7ECF\u8BC6\u522B\u51FA\u6765\uFF0C\u8BD1\u6587\u9A6C\u4E0A\u5230\uFF1B\u8FD9\u671F\u95F4\u5F39\u7A97\u4E0D\u4F1A\u81EA\u5DF1\u6536\u3002", style: "subtle" })
      );
    } else if (s.phase === "failed" && s.failure) {
      children.push(ui.note({ key: "failure", tint: "danger", symbol: "exclamationmark.triangle", title: s.failure.title, body: s.failure.body, actions: failureActions(s) }));
    } else {
      children.push(ui.result({ key: "translation", text: s.translation?.text ?? "", copy: false, tint: done ? "accent" : "neutral", empty: "\u8BD1\u6587\u4F1A\u51FA\u73B0\u5728\u8FD9\u91CC" }));
      children.push(...dictionaryRows(s));
    }
    const backend = done && s.translation ? `Google \xB7 ${s.translation.backend === "v2" ? "\u5B98\u65B9\u63A5\u53E3" : "\u514D\u8D39\u7AEF\u70B9"} \xB7 ${(s.elapsedMs / 1e3).toFixed(1)} s` : "Google";
    children.push(
      ui.stack({
        axis: "horizontal",
        spacing: "tight",
        alignment: "center",
        children: [
          ui.copy({ key: "copy-translation", text: s.translation?.text ?? "", label: "\u590D\u5236\u8BD1\u6587", variant: "chip", disabled: !done }),
          ui.button({
            key: "speak-translation",
            title: "\u6717\u8BFB",
            symbol: "speaker.wave.2",
            variant: "secondary",
            size: "inline",
            disabled: !done || !s.has("speech.speak"),
            help: "\u6717\u8BFB\u8BD1\u6587",
            onPress: () => s.speak(s.translation?.text ?? "", s.target)
          }),
          ui.button({
            key: "recapture",
            title: hotkeyT ? `\u518D\u622A\u4E00\u5757 ${hotkeyT}` : "\u518D\u622A\u4E00\u5757",
            symbol: "viewfinder",
            variant: "secondary",
            size: "inline",
            disabled: s.busy || !s.has("screenshot.capture"),
            help: "\u6846\u9009\u5C4F\u5E55\u4E0A\u7684\u53E6\u4E00\u5757",
            onPress: () => void jarvis.commands.run("capture-translate")
          }),
          ...s.dirty ? [ui.button({ key: "translate", title: "\u7FFB\u8BD1", variant: "primary", size: "inline", disabled: s.busy || s.source.trim() === "", help: "\u6309\u6539\u8FC7\u7684\u539F\u6587\u91CD\u7FFB", onPress: () => void s.translate() })] : [],
          ui.spacer(),
          ui.text({ key: "backend", text: backend, style: "footnote" })
        ]
      })
    );
    return ui.card({ key: "result-card", tint: done ? "accent" : "neutral", children });
  }

  // extensions/translation/src/index.ts
  var session = new Session();
  var background = new Session({ headless: true });
  async function captureTranslate(context) {
    session.adopt(context);
    if (!await session.capture()) return;
    await session.translate();
  }
  async function captureCopy(context) {
    const s = background;
    s.adopt(context);
    if (!await s.capture()) {
      await s.reportFailureSilently();
      return;
    }
    if (!await s.translate() || !s.translation) {
      await s.reportFailureSilently();
      return;
    }
    const translated = s.translation.text;
    try {
      await jarvis.clipboard.write(translated);
      s.autoCopied = true;
    } catch (error) {
      s.fail(
        error instanceof JarvisError && error.code === "permission.denied" ? failureFor(error, true) : { kind: "other", title: "\u8BD1\u6587\u6CA1\u653E\u8FDB\u526A\u8D34\u677F", body: `${describe2(error)}\u3002\u7528\u300C\u622A\u5C4F\u7FFB\u8BD1\u300D\u80FD\u5728\u5F39\u7A97\u91CC\u770B\u5230\u8BD1\u6587\u5E76\u590D\u5236\u3002` }
      );
      await s.reportFailureSilently();
      return;
    }
    if (s.has("notifications.post")) {
      try {
        await jarvis.notifications.post({ title: "\u5DF2\u590D\u5236\u8BD1\u6587", body: translated.slice(0, 120) });
      } catch (error) {
        jarvis.log.warn("\u300C\u5DF2\u590D\u5236\u8BD1\u6587\u300D\u6A2A\u5E45\u6CA1\u53D1\u51FA\u53BB", error instanceof Error ? error.message : String(error));
      }
    }
  }
  async function translateClipboard(context) {
    session.adopt(context);
    if (await session.readClipboard()) await session.translate();
  }
  async function translateText(context) {
    session.adopt(context);
    const text = context.argument?.trim() ?? "";
    if (text === "") {
      if (await session.readClipboard()) await session.translate();
      return;
    }
    session.adoptText(text, "typed");
    await session.translate();
  }
  var toolbox = {
    activate: (context) => session.adopt(context),
    render: () => renderPage(session)
  };
  defineExtension({
    toolbox,
    popover: {
      activate: (context) => session.adopt(context),
      render: () => renderPopover(session)
    },
    commands: {
      "capture-translate": captureTranslate,
      "capture-copy": captureCopy,
      "translate-clipboard": translateClipboard,
      "translate-text": translateText
    }
  });
})();
