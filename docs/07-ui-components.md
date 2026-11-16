# UI 组件目录（声明式节点 → 宿主实现）

## Overview

扩展的 `render()` 返回一棵 `UINode`；宿主的 `ExtensionRenderer` 把每种 `kind` 画成一个 SwiftUI 视图。
**每个节点视图只读 `JarvisDesign`**，并且逐项对应到某一块内置工具已经在用的构造——
这张目录的每一行都能在 `jarvis-mac` 里指出"它就是那个东西"。

因此扩展里没有颜色值、没有像素、没有字体：能选的只有语义。语义色 `Tint` 八档、文字 `TextStyle` 七档、
按钮两档尺寸——它们就是这块面板上已经存在的全部选项。

类型真源：[`sdk/src/ui.ts`](../sdk/src/ui.ts)。

SDK 2 删掉了 v1 的 `markdown` / `chart` / `dataTable` 三种数据节点：它们背后是 BigQuery 结果句柄与一套图表规格，
v2 的能力目录里没有 BigQuery，留着节点只会让扩展画出一块永远拿不到数据的空框。

## 三面：同一棵树画在哪

v2 的扩展最多有三面（[02](02-architecture.md#运行时前台会话与后台会话)）：工具箱面板页面、工作区窗口标签、原地结果弹窗。
`defineExtension` 按面交出 `toolbox` / `window` / `popover` 三份页面定义，后两份没给时宿主退回 `toolbox` 那一份；
`activate(context)` 的 `context.surface` 说这一次是哪一面。**节点目录对三面一样**，变的只是宽度与留白：

| 面 | 内容宽 | 高 | 内边距 | 为什么 |
| --- | --- | --- | --- | --- |
| `toolbox` | 368pt（400 面板扣左右各 16） | header 62 之下的 457，装不下滚动 | 16 | 面板恒为 400×520，这是全 App 唯一的内容画布 |
| `window` | 随窗宽，**收在 720pt 以内居中** | 随窗高 | 上下 16 | 节点按 368 设计，放宽到将近两倍还读得顺；再宽，`row` 的标题与读数之间隔着半扇窗 |
| `popover` | 400pt 宽，扣内距 12 | 随内容长，≤ 520 后滚动 | 12 | 一枚贴着选区的浮片，不是画布；与面板同宽，免得同一棵树换一面就重新折行 |
| `popover` · `popoverWidth: "content"`（SDK 2.12） | 树的理想宽度，夹在 120 与屏宽 − 32 之间 | 随内容，没有 120 的下限，≤ 520 | 6，圆角 10，无页头脚注 | 一条工具条：横排的 `stack` 里放 `iconButton` / `chip`。别放会撑满宽度的节点（`row`、通栏 `segmented`）——它们没有理想宽度可量 |

后台会话（服务、静默命令）**没有任何一面**，宿主不会调它的 `render()`。

判据：一棵树先按工具箱那 368pt 写对，窗口与弹窗自然成立。不要给三面画三套不同的东西——
同一个扩展换一面就换一种长相，用户会以为点进来的不是同一件东西；单给 `popover` 的理由只该是「弹窗里省掉输入段」这类取舍。

## 语义表

### `Tint`

| 值 | 色 | 来源 | 语义 |
| --- | --- | --- | --- |
| `accent` | `#00D4FF` | `SettingsChrome.Palette.accent` | 已接通 / 主动作 / 选中 |
| `live` | `rgba(46,204,115,0.8)` | `Palette.live` | 运行中 / 成功 |
| `alert` | `#FF6B2C` | `Palette.alert` | 需要你做点什么 / 警告 |
| `danger` | `#FF4D5E` | `PanelChrome.danger` | 失败 / 破坏性动作 |
| `violet` | `#8B5CF6` | 建议徽标 / 球体渐变 | 第二方向（解码 / 压缩）/ 建议 |
| `blue` | `#4D99F7` | `JSONFormatter.Syntax.literal` | 第三类信息 |
| `amber` | `#F7AD1A` | `JSONFormatter.Syntax.string` | 瞬态提示 / 量词 |
| `neutral` | `#6B7280` | `Palette.footnoteText` | 次要 / 不可用 |

### `TextStyle`

| 值 | 字号 / 字重 / 色 | 来源 |
| --- | --- | --- |
| `sectionTitle` | 10pt bold、字距 1、`bodyText`，大写英文副标 | 快传 / 时间转换器的段标题 |
| `title` | 13pt semibold `rowTitle` | `Toolbox.titleSize` |
| `body` | 12pt regular `bodyText` | 工具正文 |
| `subtle` | 11pt regular `subtleText` | 说明 |
| `footnote` | 10pt regular `footnoteText` | 时刻、脚注 |
| `mono` | 11pt 等宽 semibold `titleText` | 读数、代码 |
| `readout` | 13pt 等宽 semibold 白 | 时间转换器读数 |
| `metric`（宿主 ≥ 3.3.1） | 面板 18pt / 窗口 26pt semibold、等宽数字、白 | 统计卡上的大数字（代理窗口的延迟、连接数、速率） |

**窗口里字号大一档**（jarvis-mac `specs/20261029-082059-proxy-window-desktop-layout` D-1，宿主 ≥ 3.3.1）：画在工作区窗口里的节点，字号与控件高乘 1.2（正文 12 → 14.5、表格 11.5 → 14，与「项目」表格同档）；工具箱面板与原地弹窗逐像素不变。`metric` 不乘，两面各一个数。
提交时查文字档：拼错的档（不在上表里）整棵树被拒——3.3.0 及以前的宿主把它悄悄画成 `body`。

所有文字走 `Font.jarvis(size:weight:)`；`mono` / `readout` 走 `.system(design: .monospaced)`——
与内置工具一致：等宽字不跟用户挑的字体走。

## 节点目录

每一行：节点 → 宿主视图 → 借的是哪一处 tokens → 交互与无障碍规则。

### 布局

| 节点 | 宿主实现 | tokens | 规则 |
| --- | --- | --- | --- |
| `stack` | `VStack` / `HStack`；横排带 `wrap: true` 时是会折行的一排（SDK 2.18、宿主 ≥ 3.3.8） | `spacing`: none 0 / tight 6 / regular 10 / loose 14；折行时行距 = `spacing` | `loose` 是段与段（工具面板的 14pt），`regular` 段内，`tight` 清单行距。`wrap` 只给横排（竖排给了宿主拒）：一行放不下的接到下一行，`alignment: "center"` 时一行里高矮不一的竖向居中；折行的排里 `spacer` 不占宽，要推到右边的控件别放进去 |
| `scroll` | `ScrollView` + `.scrollBounceBehavior(.basedOnSize)`，内边距 16 | `Spacing.large` | **只允许在根上**；装得下时不回弹。根不是 `scroll` 时内容溢出会被裁剪并记警告 |
| `section` | 段标题行 + 内容；**窗口里是一块带框的面板**（宿主 ≥ 3.3.1）：白 3% 底 / 7% 边、圆角 10、内距 16，头一行在框里，标题 14pt semibold；放在 `grid` 的一格里时吃满格子的高（一行两块面板等高） | 标题 `sectionTitle`；`trailing` 10pt 等宽 `footnoteText`；`actions` 22pt 行内动作 | 标题、读数与动作**同处一行**（Base64 那条：那两行 chip 占掉的 60pt 正是两块框缺的）。`segments` / `segment` / `segmentLabel` / `onSegment`（宿主 ≥ 3.3.1）：段标题右端（窗口里是面板头）一枚紧凑分段，2–5 项、每项 ≤ 12 字，四样要一起给——切换「这一块看哪一份」用它，不用通栏 `segmented`。面板里的段落不再套框（不出现框套框）；窗口里段标题去掉「· 大写英文」那一截读得更干净 |
| `hairline` | `SettingsHairline` | 白 8.2% / 1pt | 通栏 |
| `spacer` | `Spacer(minLength: 0)` | — | 只在 `stack` 里有意义 |

### 文字与读数

| 节点 | 宿主实现 | tokens | 规则 |
| --- | --- | --- | --- |
| `text` | `Text` | `TextStyle` 表 | `lines` 尾截断；`selectable` 开 `.textSelection(.enabled)`；单条 ≤ 20 000 字符 |
| `readout` | 带左侧 3pt 竖条的读数行，右端复制钮 | `TimeConverter.Readout`：行高 48、圆角 8、白 3% 底 / 白 8% 边、caption 10pt bold、读数 13pt 等宽 | `tint` 决定竖条色；四行以内的读数用它，再多用 `list` |
| `badge` | `SettingsStatusBadge` | 12pt semibold、`tint` 10% 底 / 16% 边、圆角 6 | 只换色不换形 |
| `keycap` | 键帽 | `Toolbox.Search.Shortcut`：17pt 高、圆角 5、9.5pt | 表示快捷键 |
| `symbol` | `Image(systemName:)` | small 12 / medium 16 / large 20 | 必须是 SF Symbol 名；不存在时画 `questionmark` 并记警告 |
| `swatch` | 色块 | `ColorPicker.Preview`：34pt / 圆角 8、外套白 4% 底 / 白 12% 边 | 外框不是装饰：当前色可能与面板底同色 |
| `qrcode` | `QuickTransferQRCode` | 122pt | 最多一个；文本 ≤ 1 KB |
| `image` | 缩略图 | small 64pt 高 / medium 112 / large 160，宽不超内容宽，圆角 8、白 8% 边 | 只能是宿主颁发的句柄（截图、剪贴板里的图、拖进来的图）；它是给用户核对"截到的是哪一块"用的，不是相册；`label` 必填 |
| `chart`（SDK 2.10） | 流量曲线：与菜单栏菜单顶部那块**同一种画法**（`TrafficSparklineShape`） | 满宽、高 56pt，白 4% 底、圆角 8；下行系统青、上行系统橙，每条按自己的最大值归一；`caption` 11pt 一行 | `series` 1–2 条（`upload` / `download` 各至多一条），每条 ≤ 120 个非负数；`caption`、`label` ≤ 80 字；不可点、没有子节点 |

### 版式与读数（`layout.*`，jarvis-mac `specs/20261028-191224-git-push-error-proxy-dashboard-issue-links` P-2 / P-3）

构造器在 `layout` 上，不在 `ui` 上：`ui` 是一个对象，加成员会让每个扩展的产物都变；`layout` 没被用到时打包整块摇掉。
`import { layout } from "@fusionseek/jarvis-extension-sdk"`。宿主在提交时逐项校验（bridge `$defs.*NodeProps`），读不出来整棵树拒掉。

| 节点 | 宿主实现 | tokens | 规则 |
| --- | --- | --- | --- |
| `sidebar` | 左侧一列导航（每项借「项目」左栏那一行 `ProjectSidebarRow`）+ 1pt 分隔线 + 右侧那一页 | 侧栏 176 宽、上下 10；右侧左右内距 20 | **只许做根**；`items` 2–8 项（`value` 1–40 字不重、`title` ≤ 24 字、`symbol`），`value` 必须是其中一个；`onChange` 必挂、只挂它；**恰好一个子节点**，可以是 `scroll`。窗口里以它为根时正文不受 720pt 上限、铺满整扇窗；为窗口设计——400 宽的面板里请用 `segmented` |
| `grid` | 自排的网格：列数 = min(子节点数, 一行放得下几个 `minimum`)，一行里的子节点等高，格子里的 `card` / 面板吃满格子 | `minimum` 80–480 的整数（省略 160）；`spacing` 同 `stack`（窗口里 ×1.5） | 统计卡、节点卡一行放几张由宽度决定；不可点（点交给里面的 `card`）。`weights`（宿主 ≥ 3.3.1）：2–4 个 1–4 的整数、个数 = 子节点数，一行放得下全部子节点时按比例分宽（主从两栏 2 : 3），折行时等分。`fill`：吃掉这一页剩下的高度、最后一行撑满——页的根是 `stack`（不滚动）时由竖排给，配 `table.scroll` 做撑满窗口的主从两栏；窗口里页的根是 `scroll` 时内容比一窗矮才给（宿主 ≥ 3.3.1），比一窗高照内容高、整页滚；工具箱面板里不给。一页至多一个 |
| `table` | 表头 + 斑马纹行（白 3%），单行中间截断、悬停看全文、可选中 | 行高 24、表头 22、11.5pt / 表头 10.5pt bold；列宽 `narrow` 56 / `regular` 104 / `wide` 200 / `fill` 弹性，列距 10；窗口里 `wide` 至少 200×1.2、与 `fill` 平分多出来的宽（宿主 ≥ 3.3.1） | 1–8 列，≤ 300 行；每行 `cells` 个数 = 列数、每格 ≤ 200 字；`alignment: "trailing"` 给数字列，`mono` 用等宽字；`tint` 给整行的字着色；没有行时画 `emptyText`；**行是 props 不是节点**，不占 500 个节点的预算。选中（宿主 ≥ 3.3.1）：行带 `id`（1–120 字、一张表里不重复）、表挂 `onSelect` 时带 `id` 的行可点，回传它的 `id`（点已选中的那一行同样回传，取消选中由扩展决定）；`selection` 是选中那一行的 `id`，不在这一次的行里时什么都不高亮；选中行青 12% 底 / 30% 边、字青色；可点的行不可选中文字。`scroll`：表头钉住、行在表里滚、撑满被给的高度（至少 6 行），没有行时 `emptyText` 在表里正中。只许挂 `onSelect` |
| `bars` | 一排堆叠柱：下行（系统青）在下、上行（系统橙）叠在上面，按最高那一根归一 | 高 96，柱距占一格 30%，圆角 2，非零的柱至少 1.5pt；横轴标签 9.5pt、放不下时每隔几根画一个；`caption` 11pt 一行 | `labels` 1–48 个（≤ 6 字），`series` 1–2 条（`upload` / `download` 各至多一条），每条个数 = `labels`、≥ 0；`caption`、`label` ≤ 80 字；不可点、没有子节点 |
| `header`（宿主 ≥ 3.3.1，jarvis-mac `specs/20261029-082059-proxy-window-desktop-layout` D-2） | 窗口一页的页头：左边标题与一行状态（`tint` 给状态前一颗 7pt 点，`alert` / `danger` 时状态的字也着色），右边控件按内容宽靠右，下面一条分隔线 | 标题 22pt semibold、状态 13pt；控件间距 14；页头里的 `toggle` 是紧凑一档的玻璃开关（副标题进悬停说明）、`segmented` 一律紧凑、`search` 定宽 220 | `title` 1–24 字、`subtitle` ≤ 120 字；`children` 0–6 个、只能是 `toggle` / `segmented` / `button` / `iconButton` / `search` / `chip` / `copy` / `picker`（`picker` 要宿主 ≥ 3.3.8：这一页看的是哪一个来源，如 Logcat 的设备）；不可点。为窗口设计——面板有自己的 header，不要在面板里用 |
| `lanes`（SDK 2.16、宿主 ≥ 3.3.7，jarvis-mac `specs/20261106-092550-menubar-arrange-from-toolbox` A-2） | 分道拖排：每条道一行段标题（右端是颗数）+ 一块会换行的 chip 流，装在一块很淡的底里；拖着的那一颗浮起跟着指针、原处留 35% 的影子，落点处一道 2pt 青色插入线，经过的道底亮一档 | 道距 14、chip 距 6；道的底内距 8、圆角 9、至少 34 高、白 3%（落点 青 8% 底 / 35% 边）；浮起 ×1.04 + 柔影；挪 4pt 才算拖 | `lanes` 1–6 条（`key` 1–64 字不重、`title` 1–24 字、`empty` ≤ 80 字是空道那一句），`label` ≤ 40 字给读屏；**`children` 只能是 `chip`**，每颗带 `key` 与 `lane`（某条道的 `key`），同一条道里的顺序就是 children 的先后，至多 200 颗；`disabled` 的 chip 拖不动、仍占一格；`onMove` 必挂、只挂它，回传 `{ key, lane, index }`（`index` 不算它自己、从 0 起），没挪动不回传。键盘：chip 有焦点时 ⌥← / ⌥→ 道内挪、⌥↑ / ⌥↓ 换到上 / 下一条道的末尾；VoiceOver 有「左移」「右移」「移到〈道名〉」。**宿主不存顺序**：松手处先乐观地摆着，等你重推的下一棵树来定，5 s 没来就退回原处。Reduce Motion：不浮起、不做位移动画 |
| `logView`（SDK 2.17、宿主 ≥ 3.3.7，jarvis-mac `specs/20261115-235803-logcat-extension-log-stream` L-4） | 画一条宿主的日志流：**就是日志查看器的那块日志区**（`LogScrollView` + `LogTextView`，自绘 CoreText、只画看得见的几十行）——threadtime 的列（时间 / PID / TID / 级别 / 标签 / 正文）、级别色、行号栏（从这条流开头起的序号，丢掉的行也算，环形窗口丢头时不跳）、选中、`⌘C` 复制正文 / `⇧⌘C` 复制整行、右键菜单、超长行截断都是现成的；底部一条 22pt 状态行「显示 a / b 行 · 每秒 n 行」（停下跟随时右端「已停止跟随」）；有搜索时右上角一枚命中导航「3 / 120」+ 上 / 下（焦点在日志区时 `⌘G` / `⇧⌘G`），跳到的那一处整行铺当前命中色并停下跟随；**不给 `search` 时查找归宿主**（宿主 ≥ 3.3.8，jarvis-mac `specs/20261116-175127-logcat-filter-chips` W-1）：`⌘F` 在右上角打开日志查看器那条查找条（字面 / 通配 / 正则、`Aa`、「3 / 120」、上 / 下、×），回车 / `⌘G` 下一处、`⇧⌘G` 上一处、`Esc` 收起，查询不进扩展、离开页面不保留；窄的日志区（面板）里查找条跟着收窄——页面上不必再放搜索框 | 字、色、行高与日志查看器同一套 `JarvisDesign.LogViewer`；状态行 22pt；至少 160pt 高 | `stream` 必填（`android.logcat` 的句柄；已关闭、不是这个会话的画「日志流已关闭」，不拒整棵树）；`label` ≤ 40 字（读屏，省略为「日志」）、`emptyText` ≤ 80 字；`filter`：`levels`（`V D I W E F` 的子集，省略或空 = 全部）、`pids`（≤ 256 个正整数，省略 = 全部、**空数组 = 一行都不显示**）、`tags` / `excludeTags`（各 ≤ 16 个，标签包含，不分大小写）、`text`（≤ 200 字，正文包含，不分大小写）、`regex`（`text` 当正则；写错时这一条不生效、角上写「正则无效」），切不出字段的行只在没有级别 / 进程 / 标签条件时显示；`search`：`{ query ≤ 200 字, regex?, caseSensitive? }`，在显示出来的行里找，命中至多 10,000 处；`follow` 省略为 `true`：新行进来贴底，往上滚一格停下跟随、底部浮条「↓ N 条新日志 · 回到底部」（点它或按 End 回到底部）。**行不经过扩展**：改条件只是交下一棵树，宿主在它留着的行上重判。一棵树至多一个；它自己滚，不许放进 `scroll` / `list` / `card` / `grid`；没有子节点、不挂事件；吃掉所在竖排剩下的高——页的根用 `stack`。窗口里有它的页**铺满整扇窗**（不收在 720pt 以内，左右留 20）：一行六列，720 宽里正文只剩不到一半 |
| `filter`（SDK 2.18、宿主 ≥ 3.3.8，jarvis-mac `specs/20261116-175127-logcat-filter-chips` F-2，构造器 `layout.filter`） | 一枚筛选 chip：**就是日志查看器工具栏上的那一枚**——漏斗（或 `symbol`）+ 摘要（单选写选中项、多选写「第一项 等」加计数角标、文字写那串字，正则写成 `/…/`），挂了 `onRemove` 才有分隔线与 ×；点开是同一只深色弹层：`single` 是一列勾选行（点一项即生效并收起，多于 8 项有搜索框，按标题 / 说明 / 值包含匹配，回车选第一项）；`multiple` 是标题 +「清除」、搜索框、勾选草稿、「取消 / 确定」（回车 = 确定）；`text` 是一行输入 + 校验那一句 +「取消 / 确定」 | chip 高 34、圆角与日志工具栏同一档；弹层宽 260（单选与文字 320）、列表最高 280 后滚、行高 28 | `title` 1–24 字、`mode` 必填；`single`：`value` 字符串、`options` 1–500 项（`{ value ≤ 200 字（可空串）, title 1–200 字, detail? }`）；`multiple`：`value` 数组（≤ 64 个、每个 1–200 字），`options` 与 `optionsFrom: { stream, field: "tag" }` 二选一——后者的候选由宿主从这条日志流此刻留着的行里数（按次数降序至多 500 个），**扩展拿不到候选、只拿到用户勾下的值**；`allowsCustom` 让搜索框里敲的字作为新值勾上；`text`：`value` ≤ 200 字，`syntax: "regex"` 时宿主编译一遍、写错时「确定」置灰，`placeholder` ≤ 80 字；`help` ≤ 120 字（悬停提示，`text` 弹层里画在标题下）。`onChange` 必挂（单选 / 文字交回字符串，多选交回数组：原来勾着的照原先后、新勾的接在后面）；`onRemove` 可挂，**没挂就是固定的筛选器**。没有子节点 |
| `filterAdd`（SDK 2.18、宿主 ≥ 3.3.8，F-3，构造器 `layout.filterAdd`） | 「添加筛选」：**就是日志查看器的那一颗**（漏斗 + 字 + `filter_plus`），点开是搜索框 + 一列可加的项，回车加第一项 | 与日志工具栏的「添加筛选」同宽同高 | `options` 0–32 项（`{ value 1–64 字, title 1–40 字 }`，空 = 置灰「已全部加入」）、`label` ≤ 40 字（读屏）；`onAdd` 必挂、只挂它，交回那一项的 `value`。宿主不记加了哪些：你在下一棵树里多画一枚 `filter`、从 `options` 里去掉那一项 |
| `preference` | 设置页那一行偏好控件，紧凑排版（标题与说明在上、控件在下占满宽） | 同 设置 › 扩展 | 只点名 manifest `contributes.settings.preferences` 里声明过的一项（字段叫 `preference`，线缆上原样是 `props.preference`——`key` 是节点自己的身份）；没声明的整棵树拒掉。**扩展读不到、写不到控件里的字**：`urlList` 的地址仍是用户亲手在宿主画的框里填的，白名单语义不变。`secret` 的值不进偏好变更通知，扩展要知道变没变得自己现问 `preferences.get` |

### 清单与卡片

| 节点 | 宿主实现 | tokens | 规则 |
| --- | --- | --- | --- |
| `row` | 工具箱行 / 粘贴板行的骨架：图标井 + 标题 + 说明 + 记号 / 动作 | `Toolbox.Row`（圆角 12、12×10 内距、行距 6）、`IconWell`（32 / 圆角 8 / 白 4% 底 8% 边） | `image`（SDK 2.4）= 行首图标换成宿主颁发的一张图（例如应用图标），画在同一口 32pt 井里，**有它就不画 `symbol`**；常态**完全透明**（一列清单不是一叠卡片）；`selected` 换青 6% 底 + 青 25% 边 + `0 4 12` 青 10% 外发光、井点亮、记号换青点；`onPress` 存在才可点、才挂悬停光；`hoverCard` 指针停 320ms 才出、前半屏向下挂后半屏向上挂、Reduce Motion 直接出现 |
| `list` | `ScrollView` + `LazyVStack` | 行距 `tight` | 子节点必须带 `key`；`onLoadMore` 存在时底部画 22pt 定高哨兵（转圈 + 10pt 文字；Reduce Motion 只留文字），滚到它就调用；`emptyState` 在没有子节点时画（图标、标题、说明都画；宿主 3.3.0 及以前只画出默认图标） |
| `card` | `FloatingPanelCardBackground(tint:)` | 圆角 12、面板底 55% / 白 8% 边；带 `tint` 时 tint 10% 底 / 16% 边；`stripe`（宿主 ≥ 3.3.2）：左缘 3pt `tint` 色条、底与边回到中性（白 3% / 8%），与时间转换器读数行同一种 | 带 `onPress` 时整卡可点 + 悬停光；不可点时不亮。同一种卡按类别分开（每组一种色条）用 `stripe`，别用 tint 染底 |
| `note` | 语义说明卡（数据导出「访问受限」、Base64 报错那一类） | 同 `card` 带 tint；符号 15pt、标题 13pt semibold、正文 12pt、动作 22pt 行内 | 一屏解释，不是一句红字：拿不到什么、为什么、还剩哪几条路 |
| `empty` | `Toolbox.Empty` 那一屏 | 井 56 / glyph 20 / 标题 13 semibold / 提示 11 宽 260 / 按钮 28 高圆角 8 | 三种"空"各说各的话（没内容 / 没权限 / 没连上） |

### 输入

| 节点 | 宿主实现 | tokens | 规则 |
| --- | --- | --- | --- |
| `field` | 单行 `TextField` | `TimeConverter.Input`：白 3% 底 / 白 7% 边 / 圆角 8 / 10×4 内距；`mono` 12pt 等宽 | 有焦点时宿主自动 `hold`；`label` 必填；占位提示在光标落进来时让开（URL 解析那条） |
| `editor` | 多行 `TextEditor` + `plainTextEditing()` + 高度手柄 | `Base64.Editor`：默认 2 行 34pt、可拖 1…10 行、圆角 8、12,10×9 内距、12pt 等宽 semibold；手柄 28×3 白 28%（hover 60%）命中 12pt | 智能引号、破折号、拼写全部关掉；空时画 placeholder（`allowsHitTesting(false)`）；`error` 时描边与左竖条转红（`#FF5C4F`）；拖拽途中连续、松手对齐整行 |
| `search` | 工具箱搜索框 | `Toolbox.Search`：32 高 / 圆角 10 / 12.5pt | 聚焦青边 + 轻辉光；有内容时右端清除钮，空时 `⌘F` 键帽；`Esc` 只在有内容时清空，否则放行给面板收起 |
| `segmented` | 分段 | `compact`: `TimeConverter.Segmented`（白 6% 底 / 圆角 6 / 选中青 20% / 9pt bold）；`full`: `HashGenerator.Tab`（通栏两段各 26 高 / 圆角 8 / 选中青 7.8% 底 + 青边） | `compact` 挤在段标题右端（ms/s），`full` 是两块内容并列的入口（文本 / 文件）；档数 ≤ 5 |
| `toggle` | `SettingsGlassToggleStyle` | 56×30 玻璃开关 | 命中区是整颗轨道，不含标签；`disabled` 整体 45% 不隐藏 |
| `chip` | 紧凑 chip | `Base64.Options` 紧凑 chip：7×3 内距、10pt 等宽 bold；选中 `tint` 20% 底 + `tint` 边，未选白 3% 底 / 白 8% 边 | 文案压到最短，完整含义放 `help`（tooltip + VoiceOver）。`image`（SDK 2.12）：宿主颁的图，画在标题前、高 14，句柄失效时退回 `symbol`。直接放在 `grid` 的一格里时（宿主 ≥ 3.3.2）撑满格子、内容居中、标题单行：一排单选用 `grid` 排成等宽的块 |
| `picker` | 下拉 | 触发器是一枚「值 ▾」（白 5% 底 / 白 10% 边 / 圆角 8 / 12pt semibold）；宿主 ≥ 3.3.8 点开的是统一的单选列表弹层（与 `filter` 的 `single` 同一只，jarvis-mac `specs/20261116-175127-logcat-filter-chips` F-1）：标题 = `label`、一列勾选行（`detail` 写在标题后面）、点一项即生效并收起，宽 320、列表最高 280 后滚；更早的宿主画系统菜单 | `searchable` 或选项 > 8 时有搜索框（按标题 / 说明 / 值包含匹配，忽略大小写与全半角，回车选第一项）；`compact` 用在段标题右端或「标签 + 值」的一行里（原地弹窗的语言行）；`action`（`ActionSpec`，宿主 ≥ 3.3.8，W-2）：触发器尾部多一段 `值 ▾ │ ⟳`（分隔线 + 28 宽，同筛选 chip 的 ×），有 `symbol` 画符号、没有画 `title`，`help` 作悬停提示；`disabled` 只灰展开那一段，动作自己的 `disabled` 只灰它自己 |
| `dropzone` | `HashGenerator.DropZone` | 高 88 / 圆角 10 / 青 30% 虚线 `[4,3]`；悬停底青 5% + 青 85% 虚线 1.5pt + 12pt 外发光 | 点也能选文件（键盘用户进得来）；文件夹在落下那一刻拒绝；多拖几个只算前 N 个并在屏幕上说出来 |

### 动作

| 节点 | 宿主实现 | tokens | 规则 |
| --- | --- | --- | --- |
| `button` | 文字按钮 | `bar` 26 高 / `inline` 22 高；`primary` accent 底 12% + accent 1pt 实边 / 圆角 6（时间转换器那颗「转换」）；`secondary` 白 5% / 10%；`link` 无底、12pt semibold accent；`danger` `danger` 14% 底 / 1pt 边 | **一块面板上只该有一颗实心 accent 按钮**——它是这一段唯一的主动作；`confirm` 走就地两步确认（第一次按变文案、4 秒或视图消失复原），不弹 modal；`disabled` 失效不隐藏、不亮悬停光 |
| `iconButton` | 图标按钮 | `bar`: header 那排的玻璃圆片 26pt、白 6% 底 / 白 8% 边；`inline`: 22pt 命中区里 12pt glyph | `label` 必填（tooltip + VoiceOver）；`active` 整片点亮成青色（开关语义）。`image`（SDK 2.12）：宿主颁的图（菜单栏截图、应用图标）按比例放进按钮、上下各留 3，按钮随图变宽成胶囊、至少是圆；句柄失效时画 `symbol` |
| `copy` | 复制钮 | `chip`: `HashGenerator` 复制 chip 15 高 / 圆角 4 / 青 10% 底 + 青 28% 边，「已复制」青 22% + 青 70%；`icon`: 22pt 行内 `doc.on.clipboard` → 一秒对勾 | 宿主写剪贴板，不需要能力；同一屏多颗复制钮的「已复制」由宿主用一个可选值表达，同时亮两颗在类型上不可能 |
| `ActionSpec`（段与行上的小动作） | 22pt 行内 | 同 `iconButton inline` / `button inline` | 有 `symbol` 时 `help` 必填 |

### 反馈

| 节点 | 宿主实现 | tokens | 规则 |
| --- | --- | --- | --- |
| `result` | 输出框 | `TimeConverter.Result`：黑 20% 底 / 白 8% 边 / 圆角 8 / p8；`mono` 12pt 等宽 | 底色比输入控件更沉，读成"输出"；`empty` 那句用被动语态（「结果会实时出现在这里」）；`error` 时描边转红、文字用报错色 |
| `progress` | `ProgressView(.linear)` | 3pt、`tint` | 读完就撤（留一条满格的进度条用户会以为它还在动）；`value` 省略 = 不确定，Reduce Motion 下不确定态换成文字 |

## 全局规则（宿主替每个节点做的事）

| 规则 | 实现 |
| --- | --- |
| 可点的东西自己会亮 | `onPress` / `onChange` 存在且未 `disabled` 的节点挂 `controlFocusHighlight(shape:)`，轮廓与节点自己的底一致 |
| 选中不是失效 | `selected` 走 `selectionChroma`；`disabled` 走 `.disabled` + 45% 不透明度，**不隐藏** |
| 输入框有焦点就 hold | `field` / `editor` / `search` 聚焦期间 `isHeldOpen`，与快传输入框同一条（只对工具箱面板与弹窗有意义：窗口不会自己收回） |
| 输入框的文本由宿主持有 | 用户每敲一个字，宿主先更新文本框，再把 `onChange` 送 JS；下一次 `render()` 的 `value` 只在与宿主此刻的文本不同时才覆写。打字不经 JS 往返，中文输入法的组合态不会被异步回写打断；扩展要改掉用户输入（清空、粘贴）照常改 `value` |
| 三档辅助功能 | Reduce Motion：光停转、转圈换文字、翻转换直切；Reduce Transparency：材质换实底；Increase Contrast：边 1 → 1.5pt、光晕拉满 |
| VoiceOver | 每个可交互节点必须有 `label`（图标类必填，文字类从标题推）；`row` 合并成一个元素；装饰层 `accessibilityHidden` |
| 键盘 | `field` / `editor` / `search` 可 Tab 到；`button` 可空格触发；`Esc` 收面板 / 撤弹窗（`search` 有内容时例外）；窗口标签里 `Esc` 不关标签 |
| 动画 | 节点增删走 `Motion.feedback`（0.16s 淡入淡出）；Reduce Motion 下 `reducedPanel` |
| 限制 | 节点 ≤ 500、`qrcode` ≤ 1、`logView` ≤ 1、`scroll` 只在根、`list` 子节点必须有 `key` |

## 一屏工具的推荐骨架

内置工具的共同解剖是"段 → 段 → 段"，每段一个标题行（标题 + 读数 + 动作）：

```ts
ui.scroll({
  children: [
    ui.section({ title: "模式 · MODE", children: [ui.segmented({ … })] }),
    ui.section({ title: "输入 · INPUT", trailing: `${n} 字符`, actions: [paste, clear], children: [ui.editor({ … })] }),
    ui.section({ title: "输出 · OUTPUT", actions: [copy], children: [ui.result({ … })] }),
  ],
});
```

判据（`design-system.md`「面板内容模式」）：段间 14、段内 10；一屏放得完就不滚；
装不下的正解是滚动或分阶段，不是放大面板。

## 菜单栏（SDK 2.9）：不是第四面

入驻了菜单栏域（`contributes.menuBar`）的扩展在系统菜单栏上有自己的一枚图标。它**不吃节点树**：
`render()` 不画到这里，扩展经 `jarvis.menuBar.update(model)` 推一份菜单模型，宿主用 AppKit 原生的 `NSStatusItem` + `NSMenu` 画——
键盘、VoiceOver、深浅色、点开的样子都是系统的，与别的应用的菜单栏图标一模一样。为什么不让节点树画进菜单：
系统菜单是一列条目，不是一块画布；在里面放一块自绘的面板，会得到一个既不像菜单、也不像 Jarvis 面板的东西。

| 模型 | 宿主画成 | 规则 |
| --- | --- | --- |
| `symbol` | 状态栏图标（SF Symbol，跟系统深浅色走） | 省略或画不出时退回 manifest `contributes.menuBar.symbol` |
| `title` | 图标右侧的短字 | ≤ 16 字（速率这类读数）；省略 = 只有图标。别放长句：菜单栏是所有应用共用的一条窄带。SDK 2.10 起可以**两行**（一个 `\n`、每行 ≤ 10 字），宿主画成 9pt 等宽数字的上下两行——上下行速率那种 |
| `tooltip` | 悬停提示 | ≤ 80 字 |
| `hidden`（jarvis-mac `specs/20261028-191224-git-push-error-proxy-dashboard-issue-links` P-1） | 不画这枚图标 | `true` 时宿主不画（「代理没开就不显示」）。显示 = 用户的「在菜单栏显示」**且**这里不为真：用户关掉的扩展打不开。藏着时后台会话照旧常驻、模型照旧缓存；变回 `false` 时立即画出最新一份。宿主记住上一次的值，下次启动、第一份模型到之前的占位照它，图标不先闪一下 |
| `{ kind: "item", id, title, subtitle?, symbol?, checked?, enabled?, tone? }` | 一行 `NSMenuItem` | `checked` 画系统的勾；`enabled: false` 灰掉、点不了；`subtitle` 是标题下的灰字；`tone`（SDK 2.10）：`critical` 画系统红（失败的请求）、`secondary` 画次要色。点了发 `select`，带回 `id` |
| `{ kind: "separator" }` | 分隔线 | 不带任何别的字段 |
| `{ kind: "header", title }` | 灰色段标题 | 不可点 |
| `{ kind: "submenu", title, symbol?, enabled?, items }` | 子菜单 | 至多三层（SDK 2.10 起；2.9 是两层）——「当前页面 › 域名 › 走代理 / 直连 / 拒绝」要三层；再深的画成灰的空项 |
| `{ kind: "chart", series, caption? }`（SDK 2.10） | 菜单顶部一块流量曲线（原生视图，约 240×48，不可点） | `series` 1–2 条 `{ tone: "upload" \| "download", values: [≥ 0]（≤ 120 个，旧的在前） }`，颜色宿主定、两条按最大值统一缩放；`caption` ≤ 80 字画在曲线下面。没有 `id` |
| （宿主追加） | 分隔线、「打开「名」」「「名」的设置」 | 扩展改不掉：用户必须总能从这枚图标回到 Jarvis 管它的地方 |

整份 ≤ 300 项（含子菜单里的）、文字 ≤ 80 字；超出的部分宿主丢掉并记警告。图标位置由用户 ⌘ 拖动排，系统记住。
颜色同样不由扩展定：状态用符号换（开着 `network`、增强模式开着 `network.badge.shield.half.filled`、关着 `network.slash`、出错 `exclamationmark.triangle`），不用色；
唯一的例外是 `item.tone`——失败的那一行要一眼认出来。

## 悬浮球那一层（SDK 2.10）：不是一面，只有读数

声明了 `contributes.orb` 的扩展可以经 `jarvis.orb.update(model)` 在**收起态**的悬浮球上画一层读数（本期只有 `traffic`）。同样不吃节点树、不画像素：

| 读数 | 宿主画成 |
| --- | --- |
| `succeeded` / `failed` | 外圈一道环贴着球缘内侧，从 12 点钟顺时针：青色段 = 成功占比、红色段 = 其余；两者都是 0 时一道淡淡的空环（「开着但没有流量」） |
| `download` / `upload` | 球心本来要画产品标识时改画两行速率（下行在上，至多 4 个字符：`0`、`512`、`34K`、`1.2M`）；未读、番茄钟、清理闪示照旧压过它 |
| `caption` | 悬停提示与 VoiceOver 补一句 |

停靠成细条时不画；Reduce Motion 下环的长度直接跳；Increase Contrast 下环加粗、颜色不透明度拉满。5 秒没有更新自动撤掉。

## Gotchas

- `image` 只画宿主颁发的句柄（截图、剪贴板里的图、拖进来的图），给用户核对"截到的是哪一块"，不是相册；
  图标一律 SF Symbols。
- `row.image`（SDK 2.4）同样**只认宿主颁发的句柄**（例如 `android.appDetails` 交回的应用图标）：扩展手里没有像素，
  也就画不出一枚冒充别的应用的图标。它只替换行首那口井，不改行的尺寸；一列里有图的行与没图（回落 `symbol`）的行照样对齐。
  句柄只在本次会话内有效：别把它存进 `storage` 留到下一次。
- 没有 `markdown` / `chart` / `dataTable`（SDK 2 删掉了）：要排一段说明用 `section` + `text`，要列数据用 `list` + `row`。
- 没有 `modal` / `sheet`：面板 15 秒会自动收回、弹窗点外面就撤，modal 会被截断；确认走 `button.confirm`。
- 没有 `spacing: number`：四档是全部。想要"再密一点"多半是想少画一段。
- `key` 不是可选的礼貌：列表里没有 `key` 的行在增删时会被整块重建，正在输入的框会丢焦点。
- 要画一条刷得很快的日志，用 `layout.logView`，别用 `table` / `list` 自己攒行：它们至多 300 行、每次重画整棵树，一秒上千行时只会卡；`logView` 的行在宿主里、不经过扩展。

## Related Links

- [08 · 设计体系](08-design-system.md)
- [09 · 鼠标感知系统](09-pointer-awareness.md)
- [`sdk/src/ui.ts`](../sdk/src/ui.ts)
- `jarvis-mac/Sources/Jarvis/UI/DesignTokens.swift`、`ControlFocusHighlight.swift`
