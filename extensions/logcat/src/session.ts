/**
 * 会话状态与三条异步路：找设备 → 开日志流 → 跟进程。
 *
 * **日志行从不经过这里**：`android.logcat` 交回的只是一个句柄，行在宿主里、由 `logView` 节点画；这里只决定「接哪台、留几行、
 * 看哪些」——条件改了，下一棵树把新条件交给宿主，宿主自己在它留着的行上重判。因此一秒上千行时这个 JSContext 一点活都没有。
 *
 * 几条规矩：
 *
 * 1. **轮询只在页面开着时跑**（`generation`）：设备每 3 s、进程每 5 s，都是串着的 `setTimeout`（宿主没有 `setInterval`）；
 *    页面离开代号 +1，在途的结果回来也不再接着排。
 * 2. **一条流一个代号**（`streamGeneration`）：换设备、刷新、改行数都先关旧的再开新的；开得晚回来的旧流当场关掉，不留在宿主里占着那 4 条的名额。
 * 3. **宿主不自动重连，这里重连**：接上过日志的那台掉线了，日志区不动（手里那条流还画着）；它回来时自己重接。流断了而设备还在（`adb kill-server`），
 *    只在页面上说一句、给一颗「重新连接」——这时候自己重接，多半会接上一条马上又断的流。
 */
import {
  jarvis,
  sleep,
  type ActivationContext,
  type AndroidDevice,
  type AndroidProcess,
  type CapabilityID,
  type LogLevelLetter,
  type LogStreamEvent,
  type Surface,
  type Unsubscribe,
} from "@fusionseek/jarvis-extension-sdk";
import {
  addFilter,
  allProcesses,
  belongsTo,
  bufferLinesFrom,
  chooseSerial,
  defaultBufferLines,
  describeError,
  devicePollMs,
  levelOrder,
  processPollMs,
  trackPids,
  updateFilter,
  type ActiveFilter,
  type FilterKind,
} from "./model.js";

/** 两项都要：列设备与进程（`android.apps.read`）、开日志流（`android.logcat.read`）。 */
export const requiredCapabilities: CapabilityID[] = ["android.apps.read", "android.logcat.read"];

/** 一条流的统计（`logStream.observe` 的 `stats`）。 */
export interface StreamStats {
  received: number;
  retained: number;
  rate: number;
}

export class Session {
  /** 此刻拿到的能力。 */
  granted: string[] = [];
  /** 画在哪一面；工具箱面板与窗口各一种排法。 */
  surface: Surface | null = null;
  /** adb 看得见的设备；`null` = 还没问到（或列设备失败）。 */
  devices: AndroidDevice[] | null = null;
  /** 列设备失败的那句话（「未找到 adb：在 设置 · APK 工具 里配好 platform-tools」）。 */
  devicesError: string | null = null;
  /** 选着的设备。 */
  serial: string | null = null;
  /** 宿主交回的句柄；`null` = 没有流（还没接上、刚关掉）。 */
  stream: string | null = null;
  /** 正在开一条流。 */
  opening = false;
  /** 开流失败的那句话。 */
  openError: string | null = null;
  /** 流断了（adb 退出）的那句话；没断为 `null`。 */
  ended: string | null = null;
  stats: StreamStats | null = null;
  /** 此刻在跑的进程；`null` = 还没读到。 */
  processes: AndroidProcess[] | null = null;
  /** 选中的进程名；`null` = 全部进程。 */
  process: string | null = null;
  /** 选中的进程此刻与曾经出现过的 pid（`trackPids`）。 */
  trackedPids: number[] = [];
  /** 级别 chip 选着的那几档。 */
  levels: LogLevelLetter[] = [...levelOrder];
  /** 已加的筛选 chip（「添加筛选」加进来的，先后 = 加进来的先后）。只在内存里：离开页面再回来还在，重启后回到没有筛选。 */
  filters: ActiveFilter[] = [];
  /** 查找框里的字。 */
  search = "";
  /** 留几行（偏好 `bufferLines`）。 */
  bufferLines = defaultBufferLines;

  private active = false;
  private generation = 0;
  private streamGeneration = 0;
  /** 接上之后见过它掉线：回来时要重接。 */
  private sawDisconnect = false;
  /** 设备的名字按序列号记住：拔掉之后下拉里还写得出「Pixel 8（已断开）」。 */
  private names = new Map<string, string>();
  private stopObserving: Unsubscribe | null = null;
  private stopPreferences: Unsubscribe | null = null;
  private stopPermissions: Unsubscribe | null = null;

  // ── 生命周期 ──────────────────────────────────────────────────────────

  /**
   * 页面 activate：记下授权与行数，**不等**任何调用就返回——第一棵树要立刻画出来（「正在找设备」）。
   * @param context 宿主给的上下文。
   */
  activate(context: ActivationContext): void {
    this.granted = [...context.granted];
    this.surface = context.surface;
    this.bufferLines = bufferLinesFrom(context.preferences.bufferLines);
    this.active = true;
    this.stopPreferences ??= jarvis.preferences.onChange((changes) => {
      if ("bufferLines" in changes) void this.changeBufferLines(bufferLinesFrom(changes.bufferLines), false);
    });
    // 用户可能在设置里点了「允许」：那一刻接着跑，不必等下一次进来。
    this.stopPermissions ??= jarvis.permissions.onChange((granted) => {
      const before = this.hasAccess();
      this.granted = [...granted];
      if (!before && this.hasAccess() && this.active) this.start();
      jarvis.ui.update();
    });
    if (this.hasAccess()) this.start();
  }

  /** 页面离开：停轮询、关流（宿主收摊时也会关，这里先关：不占着那 4 条的名额）。 */
  deactivate(): void {
    this.active = false;
    this.generation += 1;
    this.stopPreferences?.();
    this.stopPreferences = null;
    this.stopPermissions?.();
    this.stopPermissions = null;
    void this.closeStream();
  }

  hasAccess(): boolean {
    return requiredCapabilities.every((capability) => this.granted.includes(capability));
  }

  /** 「允许」那一颗：再问一次两项授权，点了头就接着找设备。 */
  async requestAccess(): Promise<void> {
    try {
      const result = await jarvis.permissions.request(requiredCapabilities);
      this.granted = [...new Set([...this.granted, ...result.granted])];
    } catch (error) {
      jarvis.log.warn("请求授权失败", describeError(error, "请求授权失败").message);
    }
    if (this.hasAccess() && this.active) this.start();
    jarvis.ui.update();
  }

  private start(): void {
    const generation = ++this.generation;
    void this.deviceLoop(generation);
    void this.processLoop(generation);
  }

  // ── 设备 ──────────────────────────────────────────────────────────────

  private async deviceLoop(generation: number): Promise<void> {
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
  async pollDevices(generation = this.generation): Promise<void> {
    let devices: AndroidDevice[];
    try {
      devices = await jarvis.android.devices();
    } catch (error) {
      if (generation !== this.generation) return;
      this.devicesError = describeError(error, "读不到 adb 的设备列表").message;
      this.devices = null;
      jarvis.ui.update();
      return;
    }
    if (generation !== this.generation) return;
    this.devicesError = null;
    this.devices = devices;
    for (const device of devices) this.names.set(device.serial, device.name);
    // 手里还有一条流（哪怕设备已经拔掉，日志还画着）就留着这台：日志区不动，等它回来。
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
  get selectedDevice(): AndroidDevice | undefined {
    return this.devices?.find((device) => device.serial === this.serial);
  }

  /** 选着的那台连着且能读。 */
  get connected(): boolean {
    return this.selectedDevice?.ready === true;
  }

  /** 选着的那台给人看的名字（拔掉了用记住的那个）。 */
  get deviceName(): string | null {
    if (this.serial === null) return null;
    return this.selectedDevice?.name ?? this.names.get(this.serial) ?? this.serial;
  }

  /**
   * 下拉里换一台设备：旧的那条流关掉，进程的选择清掉（换了手机，那个进程多半不在了）。
   * @param serial 选中的序列号。
   */
  async selectDevice(serial: string): Promise<void> {
    if (serial === this.serial) return;
    this.switchDevice(serial);
    if (this.connected) await this.openStream();
    jarvis.ui.update();
  }

  private switchDevice(serial: string | null): void {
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
  async openStream(): Promise<void> {
    const serial = this.serial;
    if (serial === null || !this.active) return;
    const token = ++this.streamGeneration;
    const lines = this.bufferLines;
    this.opening = true;
    this.openError = null;
    await this.releaseStream();
    jarvis.ui.update();
    let opened: { stream: string };
    try {
      opened = await jarvis.android.logcat({ serial, lines });
    } catch (error) {
      if (token !== this.streamGeneration) return;
      this.opening = false;
      this.openError = describeError(error, "接不上这台设备的日志").message;
      jarvis.ui.update();
      return;
    }
    if (token !== this.streamGeneration || !this.active || serial !== this.serial) {
      // 开得晚回来的旧流：当场关掉。
      void jarvis.logStream.close(opened.stream).catch(() => undefined);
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
    // 进程下拉不等 5 s 的轮询：接上就读一次。
    void this.pollProcesses(this.generation);
  }

  /** 关掉此刻的流（页面离开、换设备）。 */
  async closeStream(): Promise<void> {
    this.streamGeneration += 1;
    this.opening = false;
    await this.releaseStream();
  }

  private async releaseStream(): Promise<void> {
    const stream = this.stream;
    this.stopObserving?.();
    this.stopObserving = null;
    this.stream = null;
    this.stats = null;
    this.ended = null;
    if (stream !== null) await jarvis.logStream.close(stream).catch(() => undefined);
  }

  private onStreamEvent(stream: string, event: LogStreamEvent): void {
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
  async refresh(): Promise<void> {
    this.openError = null;
    if (!this.connected) {
      // 没连着就先问一次设备：可能刚插上，轮询还没轮到。
      await this.pollDevices();
      return;
    }
    await this.openStream();
  }

  /** 「清空」：只清 Jarvis 里这一份，手机里的不动；接着收。 */
  async clear(): Promise<void> {
    const stream = this.stream;
    if (stream === null) return;
    try {
      await jarvis.logStream.clear(stream);
      if (this.stats) this.stats = { ...this.stats, retained: 0 };
    } catch (error) {
      jarvis.log.warn("清空失败", describeError(error, "清空失败").message);
    }
    jarvis.ui.update();
  }

  /**
   * 改行数（页面上的下拉写偏好，设置页改了经 `preferences.onChange` 进来）：按新行数重接。
   * @param lines 新行数。
   * @param write 要不要写回偏好（页面上改的要；设置页改的不要——那是回声）。
   */
  async changeBufferLines(lines: number, write: boolean): Promise<void> {
    if (lines === this.bufferLines) return;
    this.bufferLines = lines;
    if (write) {
      await jarvis.preferences.set("bufferLines", String(lines)).catch((error: unknown) => {
        jarvis.log.warn("行数没写进偏好", describeError(error, "写偏好失败").message);
      });
    }
    if (this.connected && this.active) await this.openStream();
    jarvis.ui.update();
  }

  // ── 进程 ──────────────────────────────────────────────────────────────

  private async processLoop(generation: number): Promise<void> {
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
  async pollProcesses(generation = this.generation): Promise<void> {
    const serial = this.serial;
    if (serial === null) return;
    let processes: AndroidProcess[];
    try {
      processes = await jarvis.android.processes({ serial });
    } catch {
      // 读不到就留着上一份：下一轮再试，日志区不受影响。
      return;
    }
    if (generation !== this.generation || serial !== this.serial) return;
    this.processes = processes;
    if (this.process !== null) this.trackedPids = trackPids(this.trackedPids, processes, this.process);
    jarvis.ui.update();
  }

  /** 选中的进程此刻在跑。 */
  get processRunning(): boolean {
    const selected = this.process;
    return selected !== null && (this.processes ?? []).some((process) => belongsTo(process.name, selected));
  }

  /**
   * 进程 chip 换了一项：「全部进程」清掉；选一个就从此刻的进程表里记下它的 pid，之后每 5 s 跟一次。
   * @param name 进程名；空串 = 全部进程。
   */
  selectProcess(name: string): void {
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
  toggleLevel(level: LogLevelLetter): void {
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
  addFilter(kind: FilterKind): void {
    this.filters = addFilter(this.filters, kind);
    jarvis.ui.update();
  }

  /**
   * 一枚筛选的弹层点了「确定」：标签类交回数组、文字类交回字符串。
   * @param kind 那一种。
   * @param value 新的取值。
   */
  updateFilter(kind: FilterKind, value: unknown): void {
    this.filters = updateFilter(this.filters, kind, value);
    jarvis.ui.update();
  }

  /**
   * 点了一枚筛选的 ×：它的条件一起去掉。
   * @param kind 那一种。
   */
  removeFilter(kind: FilterKind): void {
    this.filters = this.filters.filter((filter) => filter.kind !== kind);
    jarvis.ui.update();
  }

  setSearch(text: string): void {
    this.search = text;
    jarvis.ui.update();
  }

  /** 工具箱面板里那颗「在窗口中打开」。宿主拒绝时只记日志：面板照常能用。 */
  async openWindow(): Promise<void> {
    try {
      await jarvis.window.open();
    } catch (error) {
      jarvis.log.warn("在窗口中打开失败", describeError(error, "在窗口中打开失败").message);
    }
  }
}
