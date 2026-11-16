/**
 * 页面：窗口里一页（页头 + 一行筛选 + 日志区），工具箱面板里同一组控件收成两行、日志区吃掉剩下的高。
 *
 * 两面画的是同一组东西、同样的 key——换一面不该让人以为点进来的是另一个工具；差别只在排法（窗口有页头、面板没有）
 * 与面板里多一颗「在窗口中打开」（日志要宽：一行是时间、PID、TID、级别、标签、正文六列，368pt 里正文只剩一小截）。
 *
 * 走查 1（jarvis-mac `specs/20261116-175127-logcat-filter-chips` W-4）：
 * - 设备是「看哪一台」，进了页头右边；刷新长在设备下拉的尾部（`picker.action`）：换一台、重接这一台是同一枚控件。
 * - 页头下第一行就是筛选：「进程」chip（不能移除）· 添加筛选 · 加进来的几枚 · 级别——这一段折行（`wrap`）；行数压在右端。
 * - 没有查找框：查找归宿主的日志区（⌘F），查询不进扩展。
 *
 * 根是 `stack` 不是 `scroll`：`logView` 自己滚，放进 `scroll` 宿主会拒；竖排里它吃掉剩下的高。
 */
import { layout, ui, type LogLevelLetter, type Tint, type UINode } from "@fusionseek/jarvis-extension-sdk";
import {
  addableFilters,
  allProcesses,
  bufferLineChoices,
  buildFilter,
  deviceIssue,
  filterCatalog,
  isADBMissing,
  isTagFilter,
  levelOrder,
  processOptions,
  statusLine,
  type ActiveFilter,
} from "./model.js";
import type { Session } from "./session.js";

/** 级别 chip 的色：与日志区里那一档的字同一种语义。 */
const levelTint: Record<LogLevelLetter, Tint> = { V: "neutral", D: "blue", I: "live", W: "amber", E: "danger", F: "violet" };
const levelHelp: Record<LogLevelLetter, string> = {
  V: "Verbose：最啰嗦的一档",
  D: "Debug：调试信息",
  I: "Info：一般信息",
  W: "Warn：警告",
  E: "Error：错误",
  F: "Fatal / Assert：崩溃与断言",
};

/**
 * 整页。
 * @param session 会话状态。
 * @returns 根节点。
 */
export function renderPage(session: Session): UINode {
  return session.surface === "window" ? renderWindow(session) : renderToolbox(session);
}

function renderWindow(session: Session): UINode {
  const status = statusLine({
    deviceName: session.deviceName,
    connected: session.connected,
    streaming: session.stream !== null,
    ended: session.ended !== null,
    process: session.process,
    processRunning: session.processRunning,
    rate: session.stats?.rate ?? null,
  });
  const gate = gateScreen(session);
  const header = layout.header({
    key: "header",
    title: "Logcat",
    ...(status.text !== null ? { subtitle: status.text, tint: status.tint } : {}),
    children: gate ? [] : [devicePicker(session), clearButton(session)],
  });
  if (gate) return ui.stack({ spacing: "loose", children: [header, gate] });
  const built = buildFilter(session.levels, session.filters, session.process === null ? null : session.trackedPids);
  return ui.stack({
    spacing: "regular",
    children: [
      header,
      // 筛选一行：前面那一段折行（chip 加多了接到下一行），行数压在右端、不跟着折。
      ui.stack({
        key: "controls",
        axis: "horizontal",
        spacing: "tight",
        alignment: "center",
        children: [filterRow(session, []), linesPicker(session)],
      }),
      ...problemLine(built.problems),
      ...endedNote(session),
      logView(session, built.filter),
    ],
  });
}

function renderToolbox(session: Session): UINode {
  const gate = gateScreen(session);
  if (gate) return ui.stack({ spacing: "loose", children: [gate] });
  const built = buildFilter(session.levels, session.filters, session.process === null ? null : session.trackedPids);
  const status = statusLine({
    deviceName: session.deviceName,
    connected: session.connected,
    streaming: session.stream !== null,
    ended: session.ended !== null,
    process: session.process,
    processRunning: session.processRunning,
    rate: session.stats?.rate ?? null,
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
          devicePicker(session),
          ui.spacer(),
          clearButton(session),
          ui.iconButton({ key: "window", symbol: "macwindow", label: "在窗口中打开：日志要宽，窗口里一行放得下全部六列", onPress: () => void session.openWindow() }),
        ],
      }),
      // 面板只有 376 宽：行数也进折行的那一段，排在级别后面。
      filterRow(session, [linesPicker(session)]),
      // 面板没有页头：只有要用户留意的状态（断开、流断了）才单列一行。
      ...(status.tint === "alert" && status.text !== null ? [ui.text({ key: "status", text: status.text, style: "footnote", tint: "alert", lines: 1 })] : []),
      ...problemLine(built.problems),
      ...endedNote(session),
      logView(session, built.filter),
    ],
  });
}

// ── 没有日志可画时的那一屏 ──────────────────────────────────────────────

/**
 * 还画不出日志区时该说什么；画得出来（手里有一条流——哪怕设备已经拔掉，日志还在）时为 `null`。
 * 三种「空」各说各的话：没授权、没装 adb、没有设备 / 设备读不了。
 */
function gateScreen(session: Session): UINode | null {
  if (!session.hasAccess()) {
    return ui.empty({
      key: "gate",
      symbol: "lock",
      title: "需要两项授权",
      hint: "列出设备与进程、接收手机日志。日志只画在 Jarvis 里，扩展读不到正文",
      action: { id: "grant", title: "允许", onPress: () => void session.requestAccess() },
    });
  }
  if (session.stream !== null) return null;
  if (session.devicesError !== null) {
    return isADBMissing(session.devicesError)
      ? ui.empty({ key: "gate", symbol: "wrench.and.screwdriver", title: "未找到 adb", hint: "在 设置 · APK 工具 里配好 platform-tools；配好之后这里自己接上" })
      : ui.empty({ key: "gate", symbol: "exclamationmark.triangle", title: "读不到 adb 的设备列表", hint: session.devicesError });
  }
  if (session.devices === null) {
    return ui.empty({ key: "gate", symbol: "iphone.gen3", title: "正在找设备", hint: "经 adb 列出连着的手机与模拟器" });
  }
  const device = session.selectedDevice;
  if (session.devices.length === 0 || device === undefined) {
    return ui.empty({ key: "gate", symbol: "cable.connector", title: "没有连着的设备", hint: "用 USB 连上手机并打开 USB 调试，或启动一台模拟器；连上之后这里自己接上" });
  }
  if (!device.ready) {
    const issue = deviceIssue(device);
    return ui.stack({
      key: "gate",
      spacing: "regular",
      children: [...(session.devices.length > 1 ? [devicePicker(session)] : []), ui.empty({ symbol: "iphone.slash", title: issue.title, hint: issue.hint })],
    });
  }
  if (session.openError !== null) {
    return ui.empty({
      key: "gate",
      symbol: "exclamationmark.triangle",
      title: "接不上日志",
      hint: session.openError,
      action: { id: "retry", title: "重试", onPress: () => void session.refresh() },
    });
  }
  return ui.empty({ key: "gate", symbol: "iphone.gen3", title: `正在接上 ${device.name}`, hint: `先补上手机里最近的 ${session.bufferLines.toLocaleString("en-US")} 行，再接着收` });
}

// ── 控件 ────────────────────────────────────────────────────────────────

function devicePicker(session: Session): UINode {
  const options = (session.devices ?? []).map((device) => ({
    value: device.serial,
    title: device.name,
    ...(device.ready ? {} : { detail: deviceIssue(device).title }),
  }));
  const serial = session.serial ?? "";
  if (serial !== "" && !options.some((option) => option.value === serial)) {
    options.unshift({ value: serial, title: `${session.deviceName ?? serial}（已断开）` });
  }
  // 不再置灰：只有一台时 1.1.0 之前把它灰掉，看上去像坏了；点开就是那一台（打着勾），尾部的刷新任何时候都能按。
  return ui.picker({
    key: "device",
    layout: "compact",
    label: "设备",
    options: options.length > 0 ? options : [{ value: "", title: "没有设备" }],
    value: serial,
    action: {
      id: "refresh",
      title: "刷新",
      symbol: "arrow.clockwise",
      help: "刷新：重新接一次这台设备，先补上手机里最近的那些行",
      disabled: session.opening,
      onPress: () => void session.refresh(),
    },
    onChange: (value) => void session.selectDevice(value),
  });
}

/**
 * 筛选一行：进程（固定）· 添加筛选 · 加进来的几枚 · 级别（+ 面板里的行数）。折行。
 * @param trailing 接在级别后面、一起折行的控件（面板里的行数）。
 */
function filterRow(session: Session, trailing: UINode[]): UINode {
  return ui.stack({
    key: "row-filters",
    axis: "horizontal",
    spacing: "tight",
    alignment: "center",
    wrap: true,
    children: [
      processChip(session),
      layout.filterAdd({
        key: "add-filter",
        label: "添加筛选",
        options: addableFilters(session.filters),
        onAdd: (value) => session.addFilter(value as ActiveFilter["kind"]),
      }),
      ...session.filters.map((filter) => filterChip(session, filter)),
      ...levelChips(session),
      ...trailing,
    ],
  });
}

/** 进程：一直在的那一枚（没有 ×）。单选、可搜，默认「全部进程」；选中的进程重启换了 pid 也继续跟着。 */
function processChip(session: Session): UINode {
  return layout.filter({
    key: "process",
    title: "进程",
    mode: "single",
    symbol: "cpu",
    help: "只看这个进程（含它的子进程）的日志；它重启换了 pid 也继续跟着",
    options: processOptions(session.processes, session.process),
    value: session.process ?? allProcesses,
    onChange: (value) => session.selectProcess(value),
  });
}

/** 加进来的一枚：标签类多选（候选由宿主从留着的行里数，也可以直接敲），文字类一行输入；都带 ×。 */
function filterChip(session: Session, filter: ActiveFilter): UINode {
  const entry = filterCatalog.find((candidate) => candidate.kind === filter.kind)!;
  const common = {
    key: `filter-${filter.kind}`,
    title: entry.title,
    help: entry.help,
    onRemove: () => session.removeFilter(filter.kind),
  };
  if (isTagFilter(filter)) {
    const stream = session.stream;
    return layout.filter({
      ...common,
      mode: "multiple",
      value: filter.values,
      ...(stream !== null ? { optionsFrom: { stream, field: "tag" as const } } : { options: [] }),
      allowsCustom: true,
      onChange: (values) => session.updateFilter(filter.kind, values),
    });
  }
  return layout.filter({
    ...common,
    mode: "text",
    value: filter.text,
    ...(filter.kind === "lineRegex" ? { syntax: "regex" as const, placeholder: "time.*out" } : { placeholder: "要包含的字" }),
    onChange: (text) => session.updateFilter(filter.kind, text),
  });
}

function levelChips(session: Session): UINode[] {
  return levelOrder.map((level) =>
    ui.chip({
      key: `level-${level}`,
      title: level,
      selected: session.levels.includes(level),
      tint: levelTint[level],
      help: levelHelp[level],
      onPress: () => session.toggleLevel(level),
    }),
  );
}

function linesPicker(session: Session): UINode {
  return ui.picker({
    key: "lines",
    layout: "compact",
    label: "显示行数",
    options: bufferLineChoices.map((choice) => ({ ...choice })),
    value: String(session.bufferLines),
    onChange: (value) => void session.changeBufferLines(Number(value), true),
  });
}

function clearButton(session: Session): UINode {
  return ui.iconButton({
    key: "clear",
    symbol: "trash",
    label: "清空 Jarvis 里这一份（手机里的日志不动）",
    disabled: session.stream === null,
    onPress: () => void session.clear(),
  });
}

function problemLine(problems: string[]): UINode[] {
  return problems.length === 0 ? [] : [ui.text({ key: "problems", text: problems.join("；"), style: "footnote", tint: "alert", lines: 2 })];
}

function endedNote(session: Session): UINode[] {
  if (session.ended === null) return [];
  if (!session.connected) {
    return [
      ui.note({
        key: "ended",
        tint: "alert",
        symbol: "bolt.slash",
        title: "设备断开了",
        body: "日志留在这里；设备回来时自己重新接上",
      }),
    ];
  }
  return [
    ui.note({
      key: "ended",
      tint: "alert",
      symbol: "exclamationmark.triangle",
      title: "日志流断了",
      body: session.ended,
      actions: [{ id: "reconnect", title: "重新连接", onPress: () => void session.refresh() }],
    }),
  ];
}

/** 日志区。不给 `search`：查找归宿主（⌘F），查询不进扩展。 */
function logView(session: Session, filter: ReturnType<typeof buildFilter>["filter"]): UINode {
  const waitingForProcess = session.process !== null && !session.processRunning && session.trackedPids.length === 0;
  return layout.logView({
    key: "log",
    stream: session.stream ?? "",
    label: "手机日志",
    emptyText: waitingForProcess ? `「${shorten(session.process ?? "", 48)}」还没在跑：启动它，日志会接着出现` : "这些条件下还没有日志",
    ...(filter ? { filter } : {}),
    follow: true,
  });
}

/** 截到 `limit` 个字，超出的末尾一个省略号（宿主的 `emptyText` ≤ 80 字）。 */
function shorten(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}
