/**
 * 工具箱那一页（400×520）：三段里各有哪些图标、哪些被刘海挡住、怎么分段。
 *
 * 页面跑在前台会话，收放的状态在后台会话：这一页不存状态，从菜单栏上自己那枚边界有多宽读出「此刻收没收着」，
 * 按钮经 `jarvis.commands.run("toggle")` 交给后台。打开这一页时读一次清单、订「有哪些项」的变化，离开就退订。
 */
import { jarvis, layout as layoutNodes, ui, type ActivationContext, type FileHandle, type MenuBarExtra, type ScreenInfo, type UINode, type Unsubscribe } from "@fusionseek/jarvis-extension-sdk";
import { ALWAYS, REVEAL_POLL_MS, REVEAL_TIMEOUT_MS, arrangeProblem, arrangement, classify, displayName, isReachable, revealFor, type Layout, type LaneMove } from "./model.js";

type Status =
  | { kind: "loading" }
  | { kind: "denied" }
  | { kind: "noAccessibility" }
  | { kind: "ready"; layout: Layout; items: MenuBarExtra[] }
  | { kind: "failed"; message: string };

export class PageSession {
  status: Status = { kind: "loading" };
  private granted: string[] = [];
  private stopObserving: Unsubscribe | undefined;
  private screens: ScreenInfo[] = [];
  private refreshing: Promise<void> | undefined;
  /** 截到的图（1.1）：打开这一页时截一次；露着的当场截，藏着的是最近一次露着时的。 */
  private images = new Map<string, FileHandle>();
  /** 正在挪一颗（1.2）：挪完之前不接下一次。 */
  arranging = false;
  /** 上一次没挪成的那一句（1.2）：下一次挪成了、或离开这一页就清掉。 */
  notice: string | undefined;

  /**
   * 页面出现了。
   * @param context 此刻的授权。
   */
  async activate(context: Pick<ActivationContext, "granted">): Promise<void> {
    this.granted = context.granted;
    await this.refresh();
    await this.captureImages();
    if (this.granted.includes("menuBarExtras.read")) {
      // 订阅推来的变化不经过任何界面事件：重读完要自己请宿主重画。
      this.stopObserving ??= jarvis.menuBarExtras.observe(() => void this.refresh().then(() => jarvis.ui.update()));
    }
  }

  /** 这一颗画哪张图：截到的，没有就用应用图标。 */
  image(item: MenuBarExtra): FileHandle | undefined {
    return this.images.get(item.id) ?? item.icon;
  }

  /** 截一次（没给截图授权、或 Jarvis 没有屏幕录制权限时就用应用图标）。 */
  private async captureImages(): Promise<void> {
    if (this.status.kind !== "ready" || !this.granted.includes("menuBarExtras.capture")) return;
    const { shown, hidden, always } = this.status.layout;
    const ids = [...always, ...hidden, ...shown].map((item) => item.id).slice(0, 40);
    if (ids.length === 0) return;
    const captures = await jarvis.menuBarExtras.capture(ids).catch(() => []);
    for (const capture of captures) if (capture.image) this.images.set(capture.id, capture.image);
  }

  /** 页面不在了：退订（订阅留着，宿主就会每 10 s 看一眼窗口列表）。 */
  deactivate(): void {
    this.notice = undefined;
    this.stopObserving?.();
    this.stopObserving = undefined;
  }

  /** 重读一次（并发的合成一次）。 */
  refresh(): Promise<void> {
    this.refreshing ??= this.load().finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }

  private async load(): Promise<void> {
    if (!this.granted.includes("menuBarExtras.read")) {
      this.status = { kind: "denied" };
      return;
    }
    try {
      const [items, screens] = await Promise.all([jarvis.menuBarExtras.list(), jarvis.screens.list()]);
      this.screens = screens;
      this.status = { kind: "ready", layout: classify(items, this.screens), items };
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "permission.unavailable") this.status = { kind: "noAccessibility" };
      else if (code === "permission.denied") this.status = { kind: "denied" };
      else this.status = { kind: "failed", message: error instanceof Error ? error.message : String(error) };
    }
  }

  /** 收放：交给后台会话（状态在那里）；稍后清单变了，这一页跟着重画。 */
  async toggle(): Promise<void> {
    await jarvis.commands.run("toggle");
    setTimeout(() => void this.refresh(), 400);
  }

  /**
   * 拖完一颗（`lanes` 的 `onMove`，1.2）：算出挪到谁旁边；要用到藏着的段就先请后台露出来、等它们进屏幕；挪；再请后台收回去。
   * 挪不成时页面顶上一句话，图标留在原处（下一棵树就是原来的样子）。
   * @param move 那一次挪动。
   */
  async arrange(move: LaneMove): Promise<void> {
    if (this.arranging) return;
    if (!this.granted.includes("menuBarExtras.control")) {
      const result = await jarvis.permissions.request(["menuBarExtras.control"]);
      this.granted = result.granted;
      if (!this.granted.includes("menuBarExtras.control")) {
        this.notice = arrangeProblem({ code: "permission.denied" });
        return jarvis.ui.update();
      }
    }
    this.arranging = true;
    let revealed = false;
    try {
      const items = await jarvis.menuBarExtras.list();
      const plan = arrangement(items, this.screens, move);
      if (!plan) return;
      const reveal = revealFor(items, this.screens, plan);
      if (reveal) {
        revealed = true;
        await jarvis.commands.run("arrange", reveal);
      }
      const anchor = "before" in plan.target ? plan.target.before : plan.target.after;
      if (!(await this.waitUntilReachable([plan.id, anchor]))) {
        this.notice = arrangeProblem("unreachable");
        return;
      }
      const result = await jarvis.menuBarExtras.move(plan.id, plan.target);
      this.notice = result.moved ? undefined : arrangeProblem("unverified");
    } catch (error) {
      const shape = error as { code?: string; detail?: string };
      this.notice = arrangeProblem({ code: shape.code, detail: shape.detail });
    } finally {
      if (revealed) await jarvis.commands.run("arrange", "done").catch(() => undefined);
      this.arranging = false;
      await this.refresh();
      jarvis.ui.update();
    }
  }

  /** 露出来之后等这几颗都挪进看得见的地方（不在刘海下、不在屏外）。 */
  private async waitUntilReachable(ids: string[]): Promise<boolean> {
    const deadline = Date.now() + REVEAL_TIMEOUT_MS;
    for (;;) {
      const items = await jarvis.menuBarExtras.list();
      const found = ids.map((id) => items.find((item) => item.id === id));
      if (found.every((item) => item !== undefined && isReachable(item, this.screens))) return true;
      if (found.some((item) => item === undefined) || Date.now() >= deadline) return false;
      await new Promise<void>((resolve) => setTimeout(resolve, REVEAL_POLL_MS));
    }
  }

  /** 再问一次授权（只在按钮回调里调）。 */
  async requestAccess(): Promise<void> {
    const result = await jarvis.permissions.request(["menuBarExtras.read", "menuBar.pointer", "menuBarExtras.capture", "menuBarExtras.control"]);
    await this.activate({ granted: result.granted });
  }
}

type ImageOf = (item: MenuBarExtra) => FileHandle | undefined;

/** 一颗图标一枚 chip（1.2）：截到的图，没有就用应用图标；钉死的系统项画成拖不动的。 */
function chip(item: MenuBarExtra, lane: string, image: ImageOf): UINode {
  return ui.chip({
    key: item.id,
    lane,
    title: displayName(item),
    image: image(item),
    symbol: "app.dashed",
    disabled: !item.movable,
    help: item.movable ? item.title || undefined : "系统钉死在最右，挪不动",
  });
}

/**
 * 画一页。
 * @param session 页面状态。
 * @returns 节点树。
 */
export function renderPage(session: PageSession): UINode {
  const status = session.status;
  switch (status.kind) {
    case "loading":
      return ui.empty({ key: "loading", symbol: "menubar.rectangle", title: "正在读菜单栏", hint: "第一次要问一遍各个应用，约一两秒" });
    case "denied":
      return ui.empty({
        key: "denied",
        symbol: "lock",
        title: "还没允许读菜单栏",
        hint: "收起与显示不需要授权，照常能用；要列出每一段里有哪些图标，得允许「读取菜单栏上有哪些图标」",
        action: { id: "grant", title: "允许", onPress: () => void session.requestAccess() },
      });
    case "noAccessibility":
      return ui.empty({
        key: "ax",
        symbol: "hand.raised",
        title: "Jarvis 还没有辅助功能权限",
        hint: "macOS 26 起，菜单栏图标属于哪个应用只能经辅助功能认出来。收起与显示不受影响",
        action: { id: "open-ax", title: "打开系统设置", onPress: () => void jarvis.permissions.openSystemSettings("accessibility") },
      });
    case "failed":
      return ui.empty({ key: "failed", symbol: "exclamationmark.triangle", title: "没读出来", hint: status.message });
    case "ready":
      return ready(session, status.layout, status.items);
  }
}

function ready(session: PageSession, layout: Layout, items: MenuBarExtra[]): UINode {
  const image: ImageOf = (item) => session.image(item);
  const hiddenCount = layout.hidden.length + layout.always.length;
  const hasAlways = items.some((item) => item.mine === ALWAYS);
  const children: UINode[] = [
    ui.row({
      key: "state",
      symbol: layout.collapsed ? "chevron.left" : "chevron.right",
      title: layout.collapsed ? `已收起 ${hiddenCount} 颗` : "隐藏的图标正露着",
      subtitle: layout.hasDivider ? "点菜单栏上的「‹」也一样" : "菜单栏上还没有分隔竖线：打开「在菜单栏显示」",
      actions: [{
        id: "toggle",
        title: layout.collapsed ? "显示" : "收起",
        symbol: layout.collapsed ? "eye" : "eye.slash",
        help: layout.collapsed ? "显示隐藏的图标" : "收起",
        onPress: () => void session.toggle(),
      }],
      accessory: "none",
    }),
  ];
  if (session.notice) {
    children.push(ui.note({ key: "notice", tint: "alert", body: session.notice }));
  }
  const lanes = [
    { key: "shown", title: "显示", empty: "竖线右边的图标一直显示" },
    { key: "hidden", title: "隐藏", empty: "拖到这里，收起时它就藏起来" },
  ];
  if (hasAlways) lanes.push({ key: "always", title: "永远隐藏", empty: "拖到这里，只有 ⌥ 点「‹」时才出来" });
  children.push(
    layoutNodes.lanes({
      key: "lanes",
      label: "菜单栏的分段",
      lanes,
      onMove: (move) => void session.arrange(move),
      children: [
        ...layout.shown.map((item) => chip(item, "shown", image)),
        ...layout.hidden.map((item) => chip(item, "hidden", image)),
        ...(hasAlways ? layout.always.map((item) => chip(item, "always", image)) : []),
      ],
    }),
  );
  if (layout.notched.length > 0) {
    children.push(
      ui.text({
        key: "notch",
        style: "footnote",
        text: `${layout.notched.map(displayName).join("、")} 在显示段里，但落在刘海下面看不见：拖到「隐藏」收起，或者少放几颗。`,
      }),
    );
  }
  children.push(
    ui.text({
      key: "how",
      style: "footnote",
      text: "把图标拖到另一段或同一段里的另一个位置，Jarvis 就替你在菜单栏里挪过去（挪的那一下指针会闪一下）；也可以照旧按住 ⌘ 在菜单栏里拖。最左边那条竖线是「永远隐藏」，只有 ⌥ 点「‹」才露出来。",
    }),
  );
  return ui.scroll({ key: "page", children: [ui.stack({ key: "content", children })] });
}
