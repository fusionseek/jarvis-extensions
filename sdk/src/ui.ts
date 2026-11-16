/**
 * 声明式 UI 节点。
 *
 * 扩展**不画像素**：`render()` 返回一棵节点树，宿主用 SwiftUI 把它画成与内置工具逐像素同源的
 * 控件——字体走 `Font.jarvis`，色板走 `JarvisDesign.SettingsChrome.Palette`，每一颗可点的东西
 * 自动挂上 `controlFocusHighlight`（指针悬停时那圈流动的炫彩光）。因此这里没有颜色值、没有
 * 像素尺寸、没有 CSS：能选的只有**语义**（tint / style / variant / size）。
 *
 * 组件与宿主实现的逐项对应表见 `docs/07-ui-components.md`。
 */

/** 语义色。逐个对应面板已有的色停，扩展不得引入新色。 */
export type Tint = "accent" | "live" | "alert" | "danger" | "violet" | "blue" | "amber" | "neutral";

/** 文字档位。对应面板工具那一档字阶（标题 13 / 说明 11 / 脚注 10 …）。 */
/** `metric`：统计卡上的大数字（面板 18pt、窗口 26pt；jarvis-mac `specs/20261029-082059-proxy-window-desktop-layout` D-4，宿主 ≥ 3.3.1）。 */
export type TextStyle = "sectionTitle" | "title" | "body" | "subtle" | "footnote" | "mono" | "readout" | "metric";

/** 栈的节奏。tight = 6（清单）、regular = 10（工具段内）、loose = 14（段与段）。 */
export type StackSpacing = "none" | "tight" | "regular" | "loose";

export type ButtonVariant = "primary" | "secondary" | "link" | "danger";

/** 栏级 26pt / 行内 22pt。判据是它统辖多大一块，不是重要与否。 */
export type ControlSize = "bar" | "inline";

/** 事件回调。SDK 在提交树时把函数换成句柄，宿主回传事件时再找回来。 */
export type Handler<Payload = void> = (payload: Payload) => void;

export interface FileHandle {
  /** 宿主颁发的临时句柄，只在本次会话内有效。 */
  id: string;
  name: string;
  byteCount: number;
  /** 小写扩展名，没有则为空串。 */
  extension: string;
}

/** 段标题右端或行末的一颗小动作。 */
export interface ActionSpec {
  id: string;
  title: string;
  symbol?: string;
  tint?: Tint;
  disabled?: boolean;
  /** 悬停 tooltip，同时给 VoiceOver 用。图标按钮必填。 */
  help?: string;
  onPress: Handler;
}

interface Keyed {
  /**
   * 稳定身份。列表里的行、会增删的段必须给：宿主按它做 diff，没有它的节点在增删时会被整块重建，
   * 正在输入的框会丢焦点。
   */
  key?: string;
}

export interface StackNode extends Keyed {
  kind: "stack";
  axis?: "vertical" | "horizontal";
  spacing?: StackSpacing;
  alignment?: "leading" | "center" | "trailing";
  /**
   * 只给横排（SDK 2.18，jarvis-mac `specs/20261116-175127-logcat-filter-chips` F-4，宿主 ≥ 3.3.8）：一行放不下时折到下一行，行距 = `spacing`；
   * `alignment: "center"` 时一行里高矮不一的子节点竖向居中。折行的那一排里 `spacer` 不占宽——要推到右边的控件别放进折行的排。
   */
  wrap?: boolean;
  children: UINode[];
}

/** 整块内容装不下时的滚动。只允许出现在根上。 */
export interface ScrollNode extends Keyed {
  kind: "scroll";
  children: UINode[];
}

/** 段标题右端（窗口里是面板头）的一段。 */
export interface SectionSegment {
  /** 1–40 字，一组里不重复。 */
  value: string;
  /** 1–12 字。 */
  title: string;
  /** ≤ 80 字，悬停说明。 */
  help?: string;
}

export interface SectionNode extends Keyed {
  kind: "section";
  /** 段标题，形如「输入 · INPUT」；面板里按 10pt bold、字距 1 画。窗口里整段画成一块带框的面板，标题 14pt semibold（宿主 ≥ 3.3.1）。 */
  title: string;
  /** 段标题右端的读数（如 `26 字符 · 36 字节`）。 */
  trailing?: string;
  tint?: Tint;
  actions?: ActionSpec[];
  /**
   * 段标题右端（窗口里是面板头）的紧凑分段，2–5 项（jarvis-mac `specs/20261029-082059-proxy-window-desktop-layout` D-3，宿主 ≥ 3.3.1）。
   * 切换「这一块看哪一份」用它，不用通栏 `segmented`——通栏分段放进窗口就是手机的顶部 Tab。
   * `segments` / `segment` / `segmentLabel` / `onSegment` 要一起给。
   */
  segments?: SectionSegment[];
  /** 选中的那一段（必须是 `segments` 里的一个）。 */
  segment?: string;
  /** 1–40 字。VoiceOver。 */
  segmentLabel?: string;
  /** 点了另一段，回传它的 `value`。 */
  onSegment?: Handler<string>;
  children: UINode[];
}

export interface HairlineNode extends Keyed {
  kind: "hairline";
}

export interface SpacerNode extends Keyed {
  kind: "spacer";
}

export interface TextNode extends Keyed {
  kind: "text";
  text: string;
  style?: TextStyle;
  tint?: Tint;
  /** 行数上限；省略不限。 */
  lines?: number;
  selectable?: boolean;
}

export interface RowNode extends Keyed {
  kind: "row";
  symbol?: string;
  /**
   * 行首图标换成宿主颁发的一张图（例如 `android.appDetails` 读出来的应用图标）；有它就不画 `symbol`。SDK 2.4 起。
   *
   * 只认宿主颁发的句柄，与 `image` 节点同一条：扩展手里没有像素，也就画不出一枚冒充别的应用的图标。
   * 宿主把它裁进同一口 32pt 图标井里，因此一列里有图的行与没图（回落 `symbol`）的行对得齐。
   */
  image?: FileHandle;
  title: string;
  subtitle?: string;
  tint?: Tint;
  /** 选中态：图标底片与标题点亮、行末换成青点、整行托起一层外发光。 */
  selected?: boolean;
  accessory?: "chevron" | "dot" | "none";
  /** 行内 22pt 动作。 */
  actions?: ActionSpec[];
  onPress?: Handler;
  /** 指针停留 320ms 后浮出的摘要卡；宿主负责延时、落点与 Reduce Motion。 */
  hoverCard?: UINode;
  /** VoiceOver 读的整行标签；省略时由标题与说明拼出。 */
  label?: string;
}

/** 带左侧色条的读数行（时间转换器那四行的形态）。 */
export interface ReadoutNode extends Keyed {
  kind: "readout";
  label: string;
  value: string;
  tint?: Tint;
  /** 右端给一颗复制钮。 */
  copy?: boolean;
}

/**
 * 输入类节点（`field` / `editor` / `search`）的文本**由宿主持有**。
 *
 * 用户每敲一个字，宿主先更新自己的文本框，再把 `onChange` 送给 JS；JS 下一次 `render()` 里的
 * `value` 只在**与宿主此刻持有的文本不同**时才覆写回去。因此打字不经 JS 往返，中文输入法的
 * 拼音组合态也不会被一次异步回写打断；扩展想"改掉用户输入"（清空、粘贴）照常改 `value` 即可。
 */
export interface FieldNode extends Keyed {
  kind: "field";
  value: string;
  placeholder?: string;
  mono?: boolean;
  /** VoiceOver 标签。必填：一个没有名字的输入框读不出它要什么。 */
  label: string;
  autoFocus?: boolean;
  disabled?: boolean;
  onChange: Handler<string>;
  onSubmit?: Handler<string>;
}

export interface EditorNode extends Keyed {
  kind: "editor";
  value: string;
  placeholder?: string;
  /** 默认行数；宿主给一枚可拖的高度手柄，范围 minRows…maxRows。 */
  rows?: number;
  minRows?: number;
  maxRows?: number;
  mono?: boolean;
  label: string;
  /** 报错时描边与左侧竖条转红。 */
  error?: boolean;
  readOnly?: boolean;
  onChange?: Handler<string>;
}

export interface SearchNode extends Keyed {
  kind: "search";
  value: string;
  placeholder?: string;
  label: string;
  onChange: Handler<string>;
}

export interface SegmentedNode extends Keyed {
  kind: "segmented";
  options: { value: string; title: string; help?: string }[];
  value: string;
  label: string;
  /** compact = 挤在段标题右端的迷你分段（ms/s）；full = 通栏两段（文本 / 文件 TAB）。 */
  layout?: "compact" | "full";
  disabled?: boolean;
  onChange: Handler<string>;
}

export interface ToggleNode extends Keyed {
  kind: "toggle";
  title: string;
  subtitle?: string;
  value: boolean;
  disabled?: boolean;
  onChange: Handler<boolean>;
}

export interface ChipNode extends Keyed {
  kind: "chip";
  title: string;
  symbol?: string;
  /** 宿主颁的一张图（SDK 2.12）：画在标题前、高 14；有它就不画 `symbol`，句柄失效时退回 `symbol`。 */
  image?: FileHandle;
  selected?: boolean;
  tint?: Tint;
  /** 在 `lanes` 里：拖不动，但仍是道里的一格（别的可以落在它前后）。 */
  disabled?: boolean;
  help?: string;
  /**
   * 只在 `lanes` 的 children 里用（SDK 2.16）：它在哪条道，必须是那块 `lanes` 某条道的 `key`；这时 chip 的 `key` 必填。
   * 别处的 chip 不认这个字段。
   */
  lane?: string;
  onPress?: Handler;
}

/** `lanes` 的一条道（SDK 2.16）。 */
export interface LaneSpec {
  /** 稳定身份，1–64 字。`on.move` 回传的 `lane` 就是它。 */
  key: string;
  /** 道名，1–24 字（同段标题）。 */
  title: string;
  /** 这条道空着时画的一句，≤ 80 字。 */
  empty?: string;
}

/** `lanes` 拖完回传的一次挪动（SDK 2.16，bridge `$defs.lanesMove`）。 */
export interface LanesMove {
  /** 挪的那一颗 chip 的 `key`。 */
  key: string;
  /** 落到哪条道。 */
  lane: string;
  /** 在那条道里排第几：不算它自己，从 0 起。 */
  index: number;
}

/**
 * 分道拖排（SDK 2.16，jarvis-mac `specs/20261106-092550-menubar-arrange-from-toolbox` A-2，宿主 ≥ 3.3.7）：1–6 条横道，
 * children 全是带 `lane` 与 `key` 的 `chip`，同一条道里的顺序就是 children 里的先后。chip 可以在道内、道间拖动，键盘 ⌥← / ⌥→ 道内挪、⌥↑ / ⌥↓ 换道，
 * VoiceOver 有同样的自定义动作。
 *
 * **宿主不存顺序**：挪完回传 `onMove`，松手处先乐观地摆着，等你重推的下一棵树来定（下一棵树一律为准，5 s 没来就退回原处）。
 * 没挪动不回传。
 */
export interface LanesNode extends Keyed {
  kind: "lanes";
  /** 1–6 条。 */
  lanes: LaneSpec[];
  /** 读屏用的名字，≤ 40 字。 */
  label?: string;
  onMove: Handler<LanesMove>;
  /** 只能是 `chip`，每颗带 `lane` 与 `key`，至多 200 颗。 */
  children: UINode[];
}

export interface PickerNode extends Keyed {
  kind: "picker";
  options: { value: string; title: string; detail?: string }[];
  value: string;
  label: string;
  /**
   * 弹层里给搜索框；选项多于 8 个时宿主自动给。宿主 ≥ 3.3.8 点开的是统一的单选列表弹层（与 `filter` 的 `single` 同一只，
   * jarvis-mac `specs/20261116-175127-logcat-filter-chips` F-1）：按标题、说明、值包含匹配，回车选第一项。更早的宿主画系统菜单，不认它。
   */
  searchable?: boolean;
  /**
   * `full`（默认）= 320 宽的通栏下拉；`compact` = 一枚「值 ▾」chip，挤在段标题右端或一行的两侧
   * （原地弹窗的语言行、页面上「翻译成 · 中文 ▾」那种标签 + 值的行）。点开的是同一份下拉。
   */
  layout?: "full" | "compact";
  /** 只灰展开那一段；带 `action` 时尾部那一段照常可按。 */
  disabled?: boolean;
  /**
   * 长在触发器尾部的一颗动作（宿主 ≥ 3.3.8，jarvis-mac `specs/20261116-175127-logcat-filter-chips` W-2）：`值 ▾ │ ⟳`，
   * 分隔线隔开、同筛选 chip 的 × 那一段。有 `symbol` 画符号、没有画 `title`；悬停提示与读屏用 `help`，省略用 `title`。
   * 用在「换一个来源 / 重新接这一个」是一件事的地方（Logcat 的设备 + 刷新）。更早的宿主不画它。
   */
  action?: ActionSpec;
  onChange: Handler<string>;
}

export interface ButtonNode extends Keyed {
  kind: "button";
  title: string;
  symbol?: string;
  variant?: ButtonVariant;
  size?: ControlSize;
  disabled?: boolean;
  help?: string;
  /**
   * 就地两步确认：第一次按下把标题换成 `confirm.title`，`timeoutSeconds`（默认 4）内再按一次才真的触发。
   * 面板 15 秒会自动收回，弹 modal 会被收回动作截断，因此破坏性动作一律走这条。
   */
  confirm?: { title: string; timeoutSeconds?: number };
  onPress: Handler;
}

export interface IconButtonNode extends Keyed {
  kind: "iconButton";
  /** 没给 `image`、或句柄失效时画它。 */
  symbol: string;
  /**
   * 宿主颁的一张图（SDK 2.12：`menuBarExtras.capture` 的截图、`list()` 的应用图标）：按比例放进按钮，按钮随图变宽、至少是正方形——
   * 菜单栏上的读数类图标是横长的，不会被压扁。
   */
  image?: FileHandle;
  /** VoiceOver 与 tooltip 都读它。必填。 */
  label: string;
  size?: ControlSize;
  /** 开关式按钮的「开着」态：整片点亮成青色。 */
  active?: boolean;
  disabled?: boolean;
  onPress: Handler;
}

/** 复制钮。宿主负责写入系统剪贴板与「已复制」那一秒的对勾，不需要 clipboard.write 能力。 */
export interface CopyNode extends Keyed {
  kind: "copy";
  text: string;
  label?: string;
  variant?: "chip" | "icon";
  disabled?: boolean;
}

export interface ResultNode extends Keyed {
  kind: "result";
  text: string;
  mono?: boolean;
  lines?: number;
  copy?: boolean;
  tint?: Tint;
  /** 没有结果时那一句（如「结果会实时出现在这里」）。 */
  empty?: string;
  /** 报错态：描边与左侧竖条转红，文字用报错色。 */
  error?: boolean;
}

export interface ProgressNode extends Keyed {
  kind: "progress";
  /** 0…1；省略 = 不确定进度。 */
  value?: number;
  tint?: Tint;
  label?: string;
}

export interface BadgeNode extends Keyed {
  kind: "badge";
  title: string;
  tint: Tint;
}

/** 带语义色的说明卡（信息 / 警告 / 失败）。 */
export interface NoteNode extends Keyed {
  kind: "note";
  tint: Tint;
  symbol?: string;
  title?: string;
  body: string;
  actions?: ActionSpec[];
}

export interface EmptyNode extends Keyed {
  kind: "empty";
  symbol?: string;
  title: string;
  hint?: string;
  action?: ActionSpec;
}

export interface ListNode extends Keyed {
  kind: "list";
  children: UINode[];
  /** 滚到底时宿主调用；返回后宿主等下一次 render。有它才画底部哨兵行。 */
  onLoadMore?: Handler;
  emptyState?: EmptyNode;
}

export interface CardNode extends Keyed {
  kind: "card";
  tint?: Tint;
  /**
   * 沿左缘一道 3pt 的 `tint` 色条（宿主 ≥ 3.3.2，jarvis-mac `specs/20261030-194903-input-source-cards-orb-flash` C-2）：
   * 与工具箱里时间转换器读数行同一种画法；有色条时底与描边保持中性，不再按 `tint` 染底。同一种卡按类别分开时用它。
   */
  stripe?: boolean;
  children: UINode[];
  onPress?: Handler;
}

export interface SymbolNode extends Keyed {
  kind: "symbol";
  name: string;
  size?: "small" | "medium" | "large";
  tint?: Tint;
}

export interface QRCodeNode extends Keyed {
  kind: "qrcode";
  text: string;
}

export interface SwatchNode extends Keyed {
  kind: "swatch";
  /** `#RRGGBB`。 */
  hex: string;
  label?: string;
}

export interface DropZoneNode extends Keyed {
  kind: "dropzone";
  title: string;
  hint?: string;
  /** 小写扩展名白名单；省略接受任何文件。文件夹一律拒绝。 */
  accepts?: string[];
  multiple?: boolean;
  onDrop: Handler<FileHandle[]>;
}

export interface KeycapNode extends Keyed {
  kind: "keycap";
  text: string;
}

/**
 * 一张图：只能是宿主颁发的句柄（截图、剪贴板里的图、用户拖进来的图），宿主画成缩略图。
 * 它是给用户核对"截到的是哪一块"用的，不是相册——`large` 也只有内容宽 × 160pt。
 */
export interface ImageNode extends Keyed {
  kind: "image";
  file: FileHandle;
  /** VoiceOver 读的说明。必填。 */
  label: string;
  size?: "small" | "medium" | "large";
}

/** 一条流量曲线（SDK 2.10）：`upload` 与 `download` 各至多一条，颜色宿主定（下行青、上行橙）。 */
export interface ChartSeries {
  tone: "upload" | "download";
  /** ≤ 120 个非负数（旧的在前）。每条按自己的最大值归一。 */
  values: number[];
}

/**
 * 一块流量曲线（SDK 2.10，jarvis-mac `specs/20261028-130540-proxy-walkthrough-fixes` W-3）：与菜单栏菜单里那块同一种画法，
 * 在面板里满宽、高约 56pt。不可点、没有子节点。
 */
export interface ChartNode extends Keyed {
  kind: "chart";
  /** 1–2 条。 */
  series: ChartSeries[];
  /** ≤ 80 字。画在曲线下面的一行读数。 */
  caption?: string;
  /** ≤ 80 字。VoiceOver 读的说明；省略时读 `caption`，都没有读「流量曲线」。 */
  label?: string;
}

// ---------------------------------------------------------------------------
// 版式与读数（jarvis-mac `specs/20261028-191224-git-push-error-proxy-dashboard-issue-links` P-2 / P-3）：侧栏、自适应网格、表格、堆叠柱、宿主画的偏好控件。
// 构造器不在 `ui` 上，在 `layout` 上（`layout.ts`）：没用到它们的扩展重建之后产物逐字节不变。
// ---------------------------------------------------------------------------

/** 侧栏里的一项。 */
export interface SidebarItem {
  /** 1–40 字，同一个侧栏里不重。`onChange` 交回的就是它。 */
  value: string;
  /** 1–24 字。 */
  title: string;
  /** SF Symbol。 */
  symbol: string;
}

/**
 * 侧栏导航：**只许做根**。左侧一列 2–8 项，右侧恰好一个子节点（这一页的内容，可以是 `scroll`）。
 * 窗口里以它为根时正文不受 720pt 上限、铺满整扇窗。宿主借「项目」左栏那一行画每一项。
 */
export interface SidebarNode extends Keyed {
  kind: "sidebar";
  items: SidebarItem[];
  /** 选中的那一项（必须是 `items` 里的一个）。 */
  value: string;
  /** ≤ 80 字。VoiceOver 读的那一列的名字。 */
  label?: string;
  /** 点了另一项。扩展记下它、重画右侧那一页。 */
  onChange: Handler<string>;
  /** 恰好一个。 */
  children: [UINode];
}

/** 自适应网格：子节点按宽度排成若干列，每列至少 `minimum` pt（80–480 的整数，省略 160）。统计卡、节点卡一行放几张由宽度决定。 */
export interface GridNode extends Keyed {
  kind: "grid";
  minimum?: number;
  spacing?: StackSpacing;
  /**
   * 2–4 个 1–4 的整数，个数必须等于子节点数：一行放得下全部子节点时按比例分宽，折行时照旧等分
   * （主从两栏：进程 2 : 连接 3；jarvis-mac `specs/20261029-082059-proxy-window-desktop-layout` D-5，宿主 ≥ 3.3.1）。
   */
  weights?: number[];
  /**
   * 这个网格吃掉这一页剩下的高度、最后一行撑满：页的根是 `stack`（不滚动）时由竖排给；窗口里页的根是 `scroll` 时，
   * 内容比一窗矮才给、比一窗高照内容高整页滚（jarvis-mac 同一个 spec 第二轮 R-2）。一页至多一个（宿主 ≥ 3.3.1）。
   */
  fill?: boolean;
  children: UINode[];
}

/** 表格的一列。 */
export interface TableColumn {
  /** ≤ 24 字。 */
  title: string;
  /** narrow 56 / regular 104 / wide 200 / fill 吃掉剩下的；省略 regular。 */
  width?: "narrow" | "regular" | "wide" | "fill";
  /** 省略 leading。数字列给 trailing。 */
  alignment?: "leading" | "trailing";
  /** 等宽字。 */
  mono?: boolean;
}

/** 表格的一行：`cells` 的个数必须等于列数。 */
export interface TableRow {
  /** 每格 ≤ 200 字；宿主单行截断、悬停看全文、可选中。 */
  cells: string[];
  /** 整行的字着色。 */
  tint?: Tint;
  /** 1–120 字，一张表里不重复。有它的行在表挂了 `onSelect` 时可点（宿主 ≥ 3.3.1）。 */
  id?: string;
}

/** 表格：表头 + 斑马纹行，1–8 列、至多 300 行。挂了 `onSelect` 的表行可点。 */
export interface TableNode extends Keyed {
  kind: "table";
  columns: TableColumn[];
  rows: TableRow[];
  /** ≤ 80 字。没有行时画在表头下面。 */
  emptyText?: string;
  /** ≤ 80 字。VoiceOver。 */
  label?: string;
  /** 选中那一行的 `id`；不在这一次的行里时什么都不高亮（jarvis-mac `specs/20261029-082059-proxy-window-desktop-layout` D-6，宿主 ≥ 3.3.1）。 */
  selection?: string;
  /** 点了带 `id` 的一行，回传它的 `id`。点已选中的那一行同样回传——要不要取消选中由扩展决定。 */
  onSelect?: Handler<string>;
  /** 表头钉住、行在表里滚，表撑满被给的高度（主从两栏里用，配 `grid.fill`）。 */
  scroll?: boolean;
}

/** 柱状图的一条（与 `ChartSeries` 同一对色调）。 */
export interface BarsSeries {
  tone: "upload" | "download";
  /** 个数必须等于 `labels`，≥ 0。 */
  values: number[];
}

/** 一排堆叠柱（下行在下、上行叠在上面），高约 96pt。不可点、没有子节点。 */
export interface BarsNode extends Keyed {
  kind: "bars";
  /** 横轴 1–48 个，每个 ≤ 6 字；放不下时宿主每隔几个画一个。 */
  labels: string[];
  /** 1–2 条，upload / download 各至多一条。 */
  series: BarsSeries[];
  /** ≤ 80 字。画在柱下一行。 */
  caption?: string;
  /** ≤ 80 字。VoiceOver；省略时读 `caption`，都没有读「流量柱状图」。 */
  label?: string;
}

/**
 * 宿主画的偏好控件：manifest `contributes.settings.preferences` 里声明过的那一项，与设置页同一个控件（紧凑排版）。
 * 扩展读不到、写不到控件里的字——`urlList` 的地址仍是用户亲手填的，白名单语义不变。没声明过的宿主拒绝整棵树。
 */
/**
 * 窗口一页的页头（jarvis-mac `specs/20261029-082059-proxy-window-desktop-layout` D-2，宿主 ≥ 3.3.1）：左边标题与一行状态，右边 0–6 颗控件。
 * 页头里的 `toggle` 画紧凑一档（副标题进悬停说明）、`segmented` 一律紧凑、`search` 定宽。不可点。
 */
export interface HeaderNode extends Keyed {
  kind: "header";
  /** 1–24 字。 */
  title: string;
  /** ≤ 120 字。状态行：开没开、走哪条线、一共多少。 */
  subtitle?: string;
  /** 状态行前那颗点；省略不画点。`alert` / `danger` 时状态行的字也着色。 */
  tint?: Tint;
  /**
   * 只能是 toggle / segmented / button / iconButton / search / chip / copy / picker，至多 6 颗。
   * `picker`（宿主 ≥ 3.3.8，W-3）：这一页看的是哪一个来源（Logcat 的设备）——画成「值 ▾」那一枚。
   */
  children: UINode[];
}

export interface PreferenceNode extends Keyed {
  kind: "preference";
  /**
   * 那一项偏好的 key（线缆上原样是 `props.preference`）。不叫 `key`：`key` 是每个节点的稳定身份，序列化时不进 props。
   */
  preference: string;
}

/** logcat 的级别字母（`A` 在宿主那边当 `F`）。 */
export type LogLevelLetter = "V" | "D" | "I" | "W" | "E" | "F";

/**
 * `logView` 的过滤条件（SDK 2.17）。各条件之间取交集；省略的条件不起作用。
 *
 * 切不出字段的行（`--------- beginning of main` 这一类）只在没有 `levels` / `pids` / `tags` / `excludeTags` 时显示。
 */
export interface LogViewFilter {
  /** 只看这几档；省略或空 = 全部。 */
  levels?: LogLevelLetter[];
  /**
   * 只看这些进程，≤ 256 个正整数。省略 = 全部进程；**空数组 = 一行都不显示**（选中的进程还没跑起来时就是这个样子）。
   */
  pids?: number[];
  /** 标签包含其中任意一个（不分大小写），≤ 16 个。 */
  tags?: string[];
  /** 标签包含其中任意一个的行不显示（不分大小写），≤ 16 个。 */
  excludeTags?: string[];
  /** 正文包含（不分大小写），≤ 200 字。 */
  text?: string;
  /** `text` 当正则（不分大小写）。写错时这一条不生效，节点角上写「正则无效」。 */
  regex?: boolean;
  /**
   * 整行正则（SDK 2.18，jarvis-mac `specs/20261116-175127-logcat-filter-chips` F-5，宿主 ≥ 3.3.8）：时间、进程号、级别、标签、正文一起匹配，
   * 不分大小写，≤ 200 字。与 `text` 取交集；切不出字段的行（`--------- beginning of main`）也参与。写错时这一条不生效，节点角上写「正则无效」。
   */
  lineRegex?: string;
}

/** `logView` 的搜索（SDK 2.17）：在**显示出来的**行里找，与过滤取交集；命中至多 10,000 处。 */
export interface LogViewSearch {
  /** ≤ 200 字；空串 = 不搜。 */
  query: string;
  regex?: boolean;
  caseSensitive?: boolean;
}

/**
 * 画一条宿主的日志流（SDK 2.17，jarvis-mac `specs/20261115-235803-logcat-extension-log-stream` L-4，宿主 ≥ 3.3.7）。
 *
 * 画法就是日志查看器的那块日志区：自绘、只画看得见的几十行，threadtime 的列与级别色、行号（从这条流开头起的序号，丢掉的行也算）、
 * 选中与 `⌘C` 都是现成的；底部一条状态行（「显示 a / b 行 · 每秒 n 行」），有搜索时右上角一枚命中导航（`3 / 120` + 上下，`⌘G` / `⇧⌘G`）。
 * 新行进来时贴底；往上滚一格停下跟随，底部浮条「↓ N 条新日志 · 回到底部」。
 *
 * **行不经过扩展**：这里只给句柄与条件，改条件不需要你碰任何一行。一棵树至多一个；它自己滚，不许放进 `scroll` / `list` / `card` / `grid`；
 * 没有子节点、不挂事件；吃掉所在竖排剩下的高（至少 160pt）。窗口里有它的页铺满整扇窗（不收在 720pt 以内）。
 */
export interface LogViewNode extends Keyed {
  kind: "logView";
  /** `jarvis.android.logcat()` 交回的句柄。句柄已关闭、不是这个会话的时，宿主画「日志流已关闭」，不拒整棵树。 */
  stream: string;
  /** ≤ 40 字，读屏用；省略为「日志」。 */
  label?: string;
  /** ≤ 80 字，一行都没有时画的那一句。 */
  emptyText?: string;
  filter?: LogViewFilter;
  /**
   * 扩展自己画搜索框时交过来的查询；右上角画命中导航，⌘G / ⇧⌘G 跳。
   * 省略时查找归宿主（宿主 ≥ 3.3.8，jarvis-mac `specs/20261116-175127-logcat-filter-chips` W-1）：⌘F 在日志区右上角打开日志查看器那条查找条
   * （字面 / 通配 / 正则、区分大小写、计数、上一处 / 下一处），查询不进扩展。页面上不必再放搜索框。
   */
  search?: LogViewSearch;
  /** 新行进来时贴底；省略为 `true`。 */
  follow?: boolean;
}

/** `filter` 的一个选项（SDK 2.18）。 */
export interface FilterOption {
  /** ≤ 200 字；`single` 里可以是空串（「全部」那一项）。 */
  value: string;
  /** 1–200 字。 */
  title: string;
  /** ≤ 200 字，画在标题后面（「com.example (4120) · u0_a201」）。 */
  detail?: string;
}

/** `filter` 的候选由宿主数（SDK 2.18）：扩展拿不到候选，只拿到用户勾下的值。 */
export interface FilterOptionsSource {
  /** 这个会话自己的日志流句柄（`android.logcat` 交回的）；别的会话的、关掉了的当没有候选。 */
  stream: string;
  /** 数哪一列：本期只有标签（按此刻留着的行里出现的次数降序，至多 500 个）。 */
  field: "tag";
}

interface FilterNodeBase extends Keyed {
  kind: "filter";
  /** 字段名，1–24 字：没有取值时 chip 上写它；弹层标题、读屏名也是它。 */
  title: string;
  /** 前置符号；省略为漏斗。 */
  symbol?: string;
  /** ≤ 120 字：悬停提示；`text` 的弹层里画在标题下面。 */
  help?: string;
  /**
   * 挂了才有分隔线与 ×（移除这一枚）；**没挂就是固定的筛选器**（「进程」那种一直在的）。
   * 宿主不记「加了哪些」：移除之后你在下一棵树里不再画它。
   */
  onRemove?: Handler;
}

/** 单选：点一项即生效并收起；多于 8 项时弹层里有搜索框。 */
export interface SingleFilterNode extends FilterNodeBase {
  mode: "single";
  /** 选中项的 `value`。chip 上写那一项的 `title`。 */
  value: string;
  /** 1–500 项。 */
  options: FilterOption[];
  onChange: Handler<string>;
}

/** 多选：勾选草稿 + 「确定」（回车 = 确定）；弹层里有「清除」与搜索框。chip 上写「第一项 等」加角标。 */
export interface MultipleFilterNode extends FilterNodeBase {
  mode: "multiple";
  /** 勾下的值，≤ 64 个、每个 1–200 字。 */
  value: string[];
  /** 候选：与 `optionsFrom` 二选一。 */
  options?: FilterOption[];
  /** 候选由宿主从日志流里数：与 `options` 二选一。 */
  optionsFrom?: FilterOptionsSource;
  /** 搜索框里敲的字可以作为一个新值勾上（不必先出现在候选里）。 */
  allowsCustom?: boolean;
  /** 「确定」时交回整份：原来就勾着的照原来的先后，新勾的接在后面。 */
  onChange: Handler<string[]>;
}

/** 一行输入 + 「确定」（回车 = 确定）。空串 = 不限。 */
export interface TextFilterNode extends FilterNodeBase {
  mode: "text";
  /** ≤ 200 字。chip 上写它（`regex` 写成 `/…/`）。 */
  value: string;
  /** `regex`：宿主编译一遍，写错时弹层里说「正则写得不对」、「确定」置灰。省略为 `plain`。 */
  syntax?: "plain" | "regex";
  /** ≤ 80 字。 */
  placeholder?: string;
  onChange: Handler<string>;
}

/**
 * 一枚筛选 chip（SDK 2.18，jarvis-mac `specs/20261116-175127-logcat-filter-chips` F-2，宿主 ≥ 3.3.8）。
 *
 * 画法就是日志查看器工具栏上的那一枚：漏斗 + 摘要（多选时带计数角标），点开是同一只深色弹层。条件怎么合成归你——
 * `onChange` 交回新值，你在下一棵树里改 `value`、改 `logView.filter`。没有子节点。
 */
export type FilterNode = SingleFilterNode | MultipleFilterNode | TextFilterNode;

/** `filterAdd` 的一项（SDK 2.18）。 */
export interface FilterAddOption {
  /** 1–64 字，`onAdd` 原样交回。 */
  value: string;
  /** 1–40 字。 */
  title: string;
}

/**
 * 「添加筛选」（SDK 2.18，F-3，宿主 ≥ 3.3.8）：日志查看器的那一颗，弹层里搜索框 + 一列可加的项，回车加第一项。
 * 宿主不记加了哪些：`onAdd` 之后你在下一棵树里多画一枚 `filter`、从 `options` 里去掉那一项。`options` 空时置灰。
 */
export interface FilterAddNode extends Keyed {
  kind: "filterAdd";
  /** 0–32 项。 */
  options: FilterAddOption[];
  /** ≤ 40 字，读屏用；省略为「添加筛选」。 */
  label?: string;
  onAdd: Handler<string>;
}

export type UINode =
  | StackNode
  | ScrollNode
  | SectionNode
  | HairlineNode
  | SpacerNode
  | TextNode
  | RowNode
  | ReadoutNode
  | FieldNode
  | EditorNode
  | SearchNode
  | SegmentedNode
  | ToggleNode
  | ChipNode
  | PickerNode
  | ButtonNode
  | IconButtonNode
  | CopyNode
  | ResultNode
  | ProgressNode
  | BadgeNode
  | NoteNode
  | EmptyNode
  | ListNode
  | CardNode
  | SymbolNode
  | QRCodeNode
  | SwatchNode
  | DropZoneNode
  | KeycapNode
  | ImageNode
  | ChartNode
  | SidebarNode
  | GridNode
  | TableNode
  | BarsNode
  | PreferenceNode
  | HeaderNode
  | LanesNode
  | LogViewNode
  | FilterNode
  | FilterAddNode;

export type UINodeKind = UINode["kind"];

/** 一次 render 最多提交多少节点。超出宿主拒绝整棵树并进错误屏。 */
export const maximumNodesPerRender = 500;

// ---------------------------------------------------------------------------
// 构造器：只是给对象字面量加上类型推断，不做任何运行时工作。
// ---------------------------------------------------------------------------

type Props<N extends UINode> = Omit<N, "kind">;

function make<N extends UINode>(kind: N["kind"]) {
  return (props: Props<N>): N => ({ kind, ...props }) as N;
}

export const ui = {
  stack: make<StackNode>("stack"),
  scroll: make<ScrollNode>("scroll"),
  section: make<SectionNode>("section"),
  hairline: (): HairlineNode => ({ kind: "hairline" }),
  spacer: (): SpacerNode => ({ kind: "spacer" }),
  text: make<TextNode>("text"),
  row: make<RowNode>("row"),
  readout: make<ReadoutNode>("readout"),
  field: make<FieldNode>("field"),
  editor: make<EditorNode>("editor"),
  search: make<SearchNode>("search"),
  segmented: make<SegmentedNode>("segmented"),
  toggle: make<ToggleNode>("toggle"),
  chip: make<ChipNode>("chip"),
  picker: make<PickerNode>("picker"),
  button: make<ButtonNode>("button"),
  iconButton: make<IconButtonNode>("iconButton"),
  copy: make<CopyNode>("copy"),
  result: make<ResultNode>("result"),
  progress: make<ProgressNode>("progress"),
  badge: make<BadgeNode>("badge"),
  note: make<NoteNode>("note"),
  empty: make<EmptyNode>("empty"),
  list: make<ListNode>("list"),
  card: make<CardNode>("card"),
  symbol: make<SymbolNode>("symbol"),
  qrcode: make<QRCodeNode>("qrcode"),
  swatch: make<SwatchNode>("swatch"),
  dropzone: make<DropZoneNode>("dropzone"),
  keycap: make<KeycapNode>("keycap"),
  image: make<ImageNode>("image"),
  chart: make<ChartNode>("chart"),
} as const;
