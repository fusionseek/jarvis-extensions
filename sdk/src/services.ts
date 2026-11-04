/**
 * 服务域：宿主开放的扩展点。
 *
 * 扩展点是**宿主定义的契约**，不是扩展发明的：点名、方法、参数与返回值的形状、它的设置画在哪，
 * 全部在这里与宿主的 `contracts/schemas/extensions/bridge.v2.schema.json` 里写死。扩展只能插到这些点上。
 *
 * 服务跑在宿主为每个扩展单独起的**后台会话**里：没有界面、不弹授权、空闲一分钟收掉。
 * 宿主经 `service` 事件调用，扩展经 `service.resolve` / `service.progress` 回话——这些都由 SDK 代劳，
 * 扩展只需要在 `defineExtension({ services: { <id>: 实现 } })` 里交出一个对象。
 *
 * 现有七个扩展点：`junkClean.engine`（清理引擎）、`project.engine`（项目引擎）、`launcher.apps`（全局搜索的应用目录，SDK 2.5）、
 * `code.format`（Git 的代码格式化，SDK 2.7）、`code.highlight`（Git 的代码高亮，SDK 2.8）、`files.actions`（文件管理器的文件动作，SDK 2.13）
 * 与 `files.details`（文件管理器详情面板的属性扩展，SDK 2.13）。
 */

/** 宿主每次调服务时带来的东西。 */
export interface ServiceContext {
  /** 此刻的偏好：manifest 默认叠上用户在设置里改过的（含这个服务自己的 `preferences`）。 */
  preferences: Record<string, unknown>;
  /** 此刻已授予的能力。 */
  granted: string[];
}

/** 一次可取消的调用的取消信号。 */
export interface CancelSignal {
  /** 宿主是否已经要求取消。 */
  readonly cancelled: boolean;
  /** 取消时回调（已经取消时立即回调）。 */
  onCancel(listener: () => void): void;
}

// ---------------------------------------------------------------------------
// junkClean.engine：清理引擎
// ---------------------------------------------------------------------------

/** 引擎此刻能不能用。设置「清理」与清理工具的引擎卡画的就是它。 */
export interface JunkCleanStatus {
  /** 能跑。为 false 时宿主这一次用 Jarvis 清理，并在报告里写明 `problem`。 */
  ready: boolean;
  /** 一句话：能用时写「在哪、什么版本」，不能用时写原因。 */
  summary: string;
  /** 不能用的原因（≤ 200 字）。 */
  problem?: string;
  /** 用户此刻可以做的事（≤ 3 个），宿主画成按钮；按下调 `action(id)`。 */
  actions: { id: string; title: string; prominent?: boolean }[];
}

/** 清理进行中的读数。宿主把 `currentItem` 的主目录写成 `~`。 */
export interface JunkCleanProgress {
  sectionTitle?: string;
  freedBytes: number;
  itemCount: number;
  completedSections: number;
  totalSections?: number;
  /** 0…1；不知道时省略。界面不画百分比，留给估算。 */
  fraction?: number;
  /** 正在删的那一项（绝对路径）。 */
  currentItem?: string;
}

/** 某一类没有清的原因。 */
export interface JunkCleanSkip {
  reason: "requiresAdmin" | "appRunning" | "whitelisted" | "notPresent" | "other";
  /** `appRunning` 时是应用名；`other` 时是原文。 */
  detail?: string;
}

/** 一类清理目标的结果。 */
export interface JunkCleanSection {
  id: string;
  title: string;
  freedBytes: number;
  itemCount: number;
  skipped?: JunkCleanSkip;
  /** 删除失败的条目（路径 · 原因），≤ 8 条。 */
  failures?: string[];
  notes?: string[];
}

/** 一次清理的报告。开始 / 结束时刻由宿主记。 */
export interface JunkCleanReport {
  sections: JunkCleanSection[];
  /** 整次运行层面的说明（≤ 12 条）。 */
  notes: string[];
  /** 整次失败的原因；部分成功不算失败。 */
  failure?: string;
}

/** 一个动作的结果。 */
export interface JunkCleanActionResult {
  message?: string;
  /** 为 true 时宿主每 2 秒重查一次 `status`，最多 10 分钟，`ready` 即停（「在终端中安装」之后用）。 */
  watchStatus?: boolean;
}

/**
 * 清理引擎（`junkClean.engine`）。开着时晃球、`/clean` 与工具箱清理都走它；悬浮球照旧读 Jarvis 的通用清理状态。
 *
 * **永久删除由你负责**：宿主的路径校验、运行中应用保护只覆盖 Jarvis 自己的清理，管不到你调用的外部工具。
 */
export interface JunkCleanEngine {
  /** 此刻能不能用。要快（宿主在打开设置、工具页时都会问）。 */
  status(context: ServiceContext): JunkCleanStatus | Promise<JunkCleanStatus>;
  /** 跑一次清理。不要抛错：失败写进 `failure`，部分成功照常报告。 */
  run(context: ServiceContext, progress: (progress: JunkCleanProgress) => void, signal: CancelSignal): Promise<JunkCleanReport>;
  /** 用户按了 `status.actions` 里的某一颗。 */
  action?(id: string, context: ServiceContext): JunkCleanActionResult | Promise<JunkCleanActionResult>;
}

// ---------------------------------------------------------------------------
// project.engine：项目引擎
// ---------------------------------------------------------------------------
//
// 形状真源是 jarvis-mac `contracts/schemas/extensions/bridge.v2.schema.json` 的 `$defs.projectEngine*` /
// `projectItem*` / `projectField*` / `projectSummary`，这里是它的投影。宿主只认「原始字段值」：
// 翻译成通用字段、工作流校验、漂移守卫全在宿主——所有引擎同一套规则，引擎只管读写托管服务。
//
// 宿主那边**宽进严出**：字符串过长、条目过多一律截到上限之内；一个条目读不出必填项就丢掉这一个（不丢整页）。
// 引擎仍应自己守住上限——被截掉的东西用户看不见原因。

/** 契约版本：宿主认得的最高版本。引擎在 `describe` 里报自己实现的版本，宿主按它降级。 */
export const projectEngineContractVersion = 1 as const;

/**
 * 引擎声明的可选能力。宿主按它降级：没声明的那一项，对应入口置灰并说明。
 *
 * - `nativeHierarchy`：原生父子（子 Issue）；
 * - `nativeDependencies`：原生依赖（blocked by）；
 * - `issueTypes`：组织级 Issue Type；
 * - `createFields`：能在 Project 里建字段与选项（`createField` / `createOption`）；
 * - `draftIssues`：草稿条目；
 * - `createIterations`：能在迭代字段末尾加一个迭代（`createIteration`）。没声明时宿主迭代页的「新增迭代」置灰、提示更新扩展；
 * - `createItems`（SDK 2.3）：能在仓库里建一条 Issue 并加进 Project（`createItem`）。没声明时宿主的「新建」置灰、提示更新扩展；
 * - `readItemsById`（SDK 2.6）：`readItems` 认 `itemIds`，只读回这几条。没声明时宿主「刷新本视图」不发 `itemIds`，只做一次增量读。
 * - `addItems`（jarvis-mac `specs/20261028-191224-git-push-error-proxy-dashboard-issue-links` I-1）：能把仓库里已有的一条 Issue 加进 Project（`addItem`）。没声明时宿主的「加入 Project」置灰、提示更新扩展。
 * - `removeItems`（jarvis-mac `specs/20261104-225545-project-delete-derive-repos-ai-crash` P-6）：能把一条移出 Project（`removeItem`），Issue 留在仓库里、草稿移除即删除。没声明时宿主的「从 Project 移除」置灰、提示更新扩展。
 * - `deleteIssues`（jarvis-mac `specs/20261104-225545-project-delete-derive-repos-ai-crash` P-6）：能在托管服务上永久删除一条 Issue（`deleteIssue`）。没声明时宿主的「删除 Issue」置灰、提示更新扩展。
 */
export type ProjectEngineFeature =
  | "nativeHierarchy"
  | "nativeDependencies"
  | "issueTypes"
  | "createFields"
  | "draftIssues"
  | "createIterations"
  | "createItems"
  | "readItemsById"
  | "addItems"
  | "removeItems"
  | "deleteIssues";

/** `describe` 的返回：契约版本、此刻能不能用、托管服务、可选能力。要快（宿主给 15 秒）。 */
export interface ProjectEngineDescription {
  /** 引擎实现的契约版本（≥ 1）。 */
  contractVersion: number;
  ready: boolean;
  /** ≤ 200 字。能用时写「接上了谁」，不能用时写原因。 */
  summary: string;
  /** ≤ 200 字。不能用的原因，或「能用但受限」的那一句。 */
  problem?: string;
  /** 托管服务标识（`github`），与 Jarvis Git 服务的服务标识、manifest `contributes.git.hosting` 一致。 */
  hosting: string;
  features: ProjectEngineFeature[];
}

/** 一条 Issue 的身份（跨仓库唯一）：父子、依赖都用它。 */
export interface ProjectItemRef {
  /** `owner/name`。 */
  repository: string;
  /** ≥ 1。 */
  number: number;
}

/**
 * 一个字段在一个条目上的原始值：六种形状**恰好一种**。日期是 UTC 日历日 `YYYY-MM-DD`。
 * `text` ≤ 2000 字；`optionIds` ≤ 50 个。
 */
export type ProjectFieldValue =
  | { text: string }
  | { number: number }
  | { date: string }
  | { optionId: string }
  | { optionIds: string[] }
  | { iterationId: string };

/**
 * `applyEdit` 的一步。**宿主已经按工作流、必填与漂移守卫校验过**，引擎只执行、不再判断该不该改。
 *
 * - `setLabels` 的 `add` / `remove` 是标签名（各 ≤ 20 个）；
 * - `setMilestone` 的 `title` 为 `null` = 清掉里程碑；
 * - `setAssignees` 是**整组替换**后的登录名（≤ 20 个）；
 * - `setParent` 的 `parent` 为 `null` = 脱离当前父 Issue。
 */
export type ProjectEngineChange =
  | { op: "setFieldValue"; fieldId: string; value: ProjectFieldValue }
  | { op: "clearFieldValue"; fieldId: string }
  | { op: "setIssueState"; open: boolean; reason?: "completed" | "notPlanned" }
  | { op: "setIssueType"; name: string }
  | { op: "setLabels"; add: string[]; remove: string[] }
  | { op: "setMilestone"; title: string | null }
  | { op: "setAssignees"; logins: string[] }
  | { op: "setParent"; parent: ProjectItemRef | null }
  | { op: "addBlockedBy"; ref: ProjectItemRef }
  | { op: "removeBlockedBy"; ref: ProjectItemRef };

/** 能在 Project 里建的字段类型（`createField`）。 */
export type ProjectCreatableFieldType = "text" | "number" | "date" | "singleSelect" | "multiSelect" | "iteration";

/**
 * 字段类型。前六种是可建的，其余是托管服务的内置字段；认不出的写 `other`——宿主按 `other` 处理、不丢字段。
 */
export type ProjectFieldDataType =
  | ProjectCreatableFieldType
  | "title"
  | "assignees"
  | "labels"
  | "milestone"
  | "repository"
  | "issueType"
  | "parentIssue"
  | "subIssuesProgress"
  | "linkedPullRequests"
  | "reviewers"
  | "other";

/** 一个 Project（`listProjects` 的一项、`readSchema` 的 `project`）。 */
export interface ProjectSummary {
  /** ≤ 200 字，非空。 */
  id: string;
  number: number;
  /** ≤ 200 字，非空。 */
  title: string;
  /** 所有者登录名，≤ 100 字。 */
  owner: string;
  /** ≤ 500 字。 */
  url: string;
  itemCount?: number;
  /** ISO 8601 时间戳。 */
  updatedAt?: string;
  closed?: boolean;
}

/** 单选 / 多选 / Issue Type 的一个选项。宿主的映射**按 id 认**，不按名字。 */
export interface ProjectFieldOption {
  /** ≤ 200 字，非空。 */
  id: string;
  /** ≤ 100 字，非空。 */
  name: string;
  /** 颜色名或六位十六进制，≤ 20 字。 */
  color?: string;
}

/** 迭代字段的一个迭代。 */
export interface ProjectIteration {
  id: string;
  /** ≤ 100 字，非空。 */
  title: string;
  /** `YYYY-MM-DD`（UTC）。 */
  startDate: string;
  /** 1–365。 */
  durationDays: number;
  /** 已经结束的迭代。 */
  completed?: boolean;
}

/** 一个 Project 字段。 */
export interface ProjectField {
  id: string;
  /** ≤ 100 字，非空。 */
  name: string;
  dataType: ProjectFieldDataType;
  /** ≤ 200 个。 */
  options?: ProjectFieldOption[];
  /** ≤ 200 个。 */
  iterations?: ProjectIteration[];
  /** 迭代字段的默认周期（天，1–365）。 */
  iterationDurationDays?: number;
}

/** 条目装的内容。Issue / PR 必须带 `repository` 与 `number`；草稿没有。 */
export interface ProjectItemContent {
  /** ≤ 500 字。 */
  title: string;
  /** `owner/name`。 */
  repository?: string;
  number?: number;
  url?: string;
  isOpen?: boolean;
  author?: string;
  /** ≤ 20 个登录名。 */
  assignees?: string[];
  /** ≤ 50 个标签名。 */
  labels?: string[];
  milestone?: string;
  /** `YYYY-MM-DD`（UTC）。 */
  milestoneDueOn?: string;
  issueType?: string;
  /** ISO 8601 时间戳。 */
  createdAt?: string;
  closedAt?: string;
}

/** 条目的原生关系（只有 Issue 有）。 */
export interface ProjectItemRelations {
  parent?: ProjectItemRef;
  /** ≤ 50 个。 */
  blockedBy?: ProjectItemRef[];
  subIssueTotal?: number;
  subIssueDone?: number;
}

/** 一个 Project 条目的原始形状。 */
export interface ProjectItem {
  id: string;
  contentType: "issue" | "draftIssue" | "pullRequest";
  /** ISO 8601 时间戳。 */
  updatedAt: string;
  archived?: boolean;
  content: ProjectItemContent;
  /** 键是字段 id（≤ 100 个）。 */
  values?: Record<string, ProjectFieldValue>;
  relations?: ProjectItemRelations;
}

/** `listProjects` 的入参：带 `repository` = 这个仓库关联的；带 `owner` = 这个账号或组织的；都不带 = token 自己的。 */
export interface ProjectListRequest {
  owner?: string;
  /** `owner/name`。 */
  repository?: string;
}

/** `readSchema` 的入参。 */
export interface ProjectSchemaRequest {
  projectId: string;
}

/** `readItems` 的入参。 */
export interface ProjectItemsRequest {
  projectId: string;
  /** 上一页交回的 `nextCursor`，原样带回。 */
  cursor?: string;
  /** ISO 8601 时间戳：只要这之后改过的（增量同步）。引擎可以多给，不能少给。 */
  since?: string;
  /**
   * SDK 2.6（声明了 `readItemsById` 才会收到）：只读回这几条（1–100 个条目 id，宿主「刷新本视图」时发），与 `cursor` / `since` 不同时出现。
   * 交回这几条此刻的样子、不带 `nextCursor`；**已移出 Project 的不交回**——宿主据「请求了却没交回」把它从列表与镜像里去掉，
   * 所以读失败（权限、限流、超时）必须抛错，不能当成「没有」交回一个空页。
   */
  itemIds?: string[];
}

/** `applyEdit` 的入参。 */
export interface ProjectEditRequest {
  projectId: string;
  itemId: string;
  /** 条目装的 Issue / PR 的身份；草稿没有。 */
  contentRef?: ProjectItemRef;
  /** 1–16 步，按顺序执行。 */
  changes: ProjectEngineChange[];
}

/** `createField` 的入参。 */
export interface ProjectCreateFieldRequest {
  projectId: string;
  /** ≤ 100 字。 */
  name: string;
  dataType: ProjectCreatableFieldType;
  /** 单选 / 多选的选项名（≤ 50 个）。 */
  options?: string[];
  /** 迭代字段的周期（天，1–365）。 */
  iterationDurationDays?: number;
}

/** `createOption` 的入参：给单选 / 多选字段加一个选项。 */
export interface ProjectCreateOptionRequest {
  projectId: string;
  fieldId: string;
  /** ≤ 100 字。 */
  name: string;
}

/** `createIteration` 的入参：在迭代字段末尾加一个迭代。已有迭代（含已结束的）必须原样保留——宿主按迭代 id 认。 */
export interface ProjectCreateIterationRequest {
  projectId: string;
  fieldId: string;
  /** 迭代名，≤ 100 字。 */
  name: string;
  /** 开始那一天，UTC 日历日 `YYYY-MM-DD`。 */
  startDate: string;
  /** 周期（天，1–365）。 */
  iterationDurationDays: number;
}

/**
 * `createItem` 的入参（SDK 2.3）：在 `repository` 里建一条 Issue，再把它加进 `projectId` 这个 Project。
 *
 * 标题宿主已经校验过（非空、≤ 256 字）——引擎照写（顶多去掉首尾空白），不改写、不补前缀。
 * 返回时这一条**必须已经在 Project 里**：
 * 宿主拿返回的条目并进镜像，随后经 `applyEdit` 写预填的字段，条目不在 Project 里那几步就无处可写。
 */
export interface ProjectCreateItemRequest {
  projectId: string;
  /** 建 Issue 的仓库，`owner/name`。 */
  repository: string;
  /** Issue 标题，1–256 字（GitHub 的上限）。 */
  title: string;
  /** Issue 正文（Markdown，≤ 65,536 字）；省略 = 空正文。 */
  body?: string;
}

/**
 * `addItem` 的入参（jarvis-mac `specs/20261028-191224-git-push-error-proxy-dashboard-issue-links` I-1）：把 `repository` 里已有的第 `number` 号 Issue 加进 `projectId` 这个 Project。
 * 已经在里面时 GitHub 交回原条目（幂等）——引擎照常交回那一条，不当成错误。
 */
export interface ProjectAddItemRequest {
  projectId: string;
  /** `owner/name`。 */
  repository: string;
  /** Issue 编号（≥ 1）。 */
  number: number;
}

/**
 * `removeItem` 的入参（jarvis-mac `specs/20261104-225545-project-delete-derive-repos-ai-crash` P-6）：把 `itemId` 这一条移出 `projectId` 这个 Project。
 * Issue / PR 留在它的仓库里；草稿只存在于 Project 里，移除即删除。已经不在 Project 里时按成功交回（幂等，同 `addItem`）。
 */
export interface ProjectRemoveItemRequest {
  projectId: string;
  /** Project 条目 id。 */
  itemId: string;
}

/**
 * `deleteIssue` 的入参（jarvis-mac `specs/20261104-225545-project-delete-derive-repos-ai-crash` P-6）：在托管服务上**永久删除** `contentRef` 指的那条 Issue，`itemId` 那一行随之从 Project 里消失。
 * 宿主只在用户确认之后发。`contentRef` 指向 PR 时引擎拒绝（PR 不能删除）；Issue 已经不存在时按成功交回（幂等）。
 * 权限不足时把托管服务的原话放进抛出的错误——宿主把它改写成一句人话，原话附在后面。
 */
export interface ProjectDeleteIssueRequest {
  projectId: string;
  /** Project 条目 id（交回时原样带回）。 */
  itemId: string;
  /** 要删的那条 Issue。 */
  contentRef: ProjectItemRef;
}

/**
 * 线缆上 `params.request` 的全集（`$defs.projectEngineRequest`）：每个方法只用到其中几项。
 * SDK 不替你检查哪几项该在——宿主按 schema 发，引擎按自己方法的入参读。
 */
export type ProjectEngineRequest = ProjectListRequest &
  Partial<
    ProjectSchemaRequest &
      ProjectItemsRequest &
      ProjectEditRequest &
      ProjectCreateFieldRequest &
      ProjectCreateOptionRequest &
      ProjectCreateIterationRequest &
      ProjectCreateItemRequest &
      ProjectAddItemRequest &
      ProjectRemoveItemRequest &
      ProjectDeleteIssueRequest
  >;

/** `listProjects` 的返回（≤ 200 个）。 */
export interface ProjectList {
  projects: ProjectSummary[];
}

/** `readSchema` 的返回（字段 ≤ 100 个）。 */
export interface ProjectSchema {
  project: ProjectSummary;
  fields: ProjectField[];
}

/** `readItems` 的返回：一页至多 100 条；`nextCursor` 为空或省略 = 最后一页。 */
export interface ProjectItemsPage {
  items: ProjectItem[];
  /** ≤ 500 字，对宿主不透明。 */
  nextCursor?: string;
  totalCount?: number;
}

/** `applyEdit` 的返回：可选地带回读回的那一条；失败就抛错（宿主收到结构化错误）。 */
export interface ProjectEditResult {
  /** 读回的条目；省略时宿主保留乐观更新的值，下次同步校正。 */
  item?: ProjectItem;
}

/** `createField` / `createOption` / `createIteration` 的返回：建好（或改好）的字段。 */
export interface ProjectFieldResult {
  field: ProjectField;
}

/** `createItem` 的返回（SDK 2.3）：建好、已经加进 Project 的那一条（与 `readItems` 同一个形状），必填。 */
export interface ProjectCreatedItem {
  item: ProjectItem;
}

/**
 * `removeItem` / `deleteIssue` 的返回（jarvis-mac `specs/20261104-225545-project-delete-derive-repos-ai-crash` P-6，`$defs.projectEngineRemovedItem`）：移走 / 删掉的那一条的条目 id，
 * 与请求的 `itemId` 相同。宿主据此把它从列表与镜像里去掉；没成就抛错，不交回这个。
 */
export interface ProjectRemovedItem {
  /** 条目 id（1–200 字）。 */
  itemId: string;
}

/**
 * 项目引擎（`project.engine`）：Jarvis「项目」（需求 / 迭代 / 缺陷的表格与甘特）的数据来源。
 * 界面、映射配置、工作流、漂移守卫都在宿主；引擎只读写托管服务，通常经 `jarvis.git.hosting.*`。
 *
 * 跑在后台会话里，宿主给每个方法定了超时：`describe` 15 秒、`readItems` 60 秒、其余 45 秒；
 * 超时或用户离开时宿主发取消（`signal`）。**失败就抛错**：抛 `JarvisError` 原样交回，抛别的变成 `host.failure`，
 * `message` 是宿主显示给用户的那一句——写人话。
 */
export interface ProjectEngine {
  /** 此刻能不能用、支持哪些可选能力。要快：不读条目。不要抛错——用不了写进 `ready: false` 与 `problem`。 */
  describe(context: ServiceContext): ProjectEngineDescription | Promise<ProjectEngineDescription>;
  /** 列出可选的 Project（≤ 200 个）。 */
  listProjects(request: ProjectListRequest, context: ServiceContext, signal: CancelSignal): Promise<ProjectList>;
  /** 一个 Project 的字段结构（≤ 100 个字段）。 */
  readSchema(request: ProjectSchemaRequest, context: ServiceContext, signal: CancelSignal): Promise<ProjectSchema>;
  /** 一页条目（≤ 100 条）。 */
  readItems(request: ProjectItemsRequest, context: ServiceContext, signal: CancelSignal): Promise<ProjectItemsPage>;
  /** 按顺序执行宿主校验过的编辑步骤；做完最好读回那一条交回去。 */
  applyEdit(request: ProjectEditRequest, context: ServiceContext, signal: CancelSignal): Promise<ProjectEditResult>;
  /** 建一个字段（声明了 `createFields` 才会被调）。没实现时宿主收到 `capability.unknown`。 */
  createField?(request: ProjectCreateFieldRequest, context: ServiceContext, signal: CancelSignal): Promise<ProjectFieldResult>;
  /** 给单选 / 多选字段加一个选项，**已有选项的 id 必须保持不变**（宿主的映射按 id 认）。 */
  createOption?(request: ProjectCreateOptionRequest, context: ServiceContext, signal: CancelSignal): Promise<ProjectFieldResult>;
  /** 在迭代字段末尾加一个迭代（声明了 `createIterations` 才会被调），**已有迭代的 id 必须保持不变**。 */
  createIteration?(request: ProjectCreateIterationRequest, context: ServiceContext, signal: CancelSignal): Promise<ProjectFieldResult>;
  /**
   * 在仓库里建一条 Issue 并加进 Project（SDK 2.3；声明了 `createItems` 才会被调）。交回的条目必须已经在 Project 里；
   * 字段值不在这里写——宿主随后经 `applyEdit` 写预填的字段。
   */
  createItem?(request: ProjectCreateItemRequest, context: ServiceContext, signal: CancelSignal): Promise<ProjectCreatedItem>;
  /**
   * 把仓库里已有的一条 Issue 加进 Project（jarvis-mac `specs/20261028-191224-git-push-error-proxy-dashboard-issue-links` I-1；声明了 `addItems` 才会被调）。
   * 交回的条目与 `createItem` 同一个形状、必须已经在 Project 里；不写字段。
   */
  addItem?(request: ProjectAddItemRequest, context: ServiceContext, signal: CancelSignal): Promise<ProjectCreatedItem>;
  /**
   * 把一条移出 Project（jarvis-mac `specs/20261104-225545-project-delete-derive-repos-ai-crash` P-6；声明了 `removeItems` 才会被调）。Issue 留在仓库里，草稿移除即删除；
   * 已经不在时照常交回（幂等）。宿主只在用户确认之后发。
   */
  removeItem?(request: ProjectRemoveItemRequest, context: ServiceContext, signal: CancelSignal): Promise<ProjectRemovedItem>;
  /**
   * 在托管服务上永久删除一条 Issue（jarvis-mac `specs/20261104-225545-project-delete-derive-repos-ai-crash` P-6；声明了 `deleteIssues` 才会被调）。PR 拒绝；已经不存在时照常交回（幂等）；
   * 权限不足时抛错并带上托管服务的原话。宿主只在用户确认之后发。
   */
  deleteIssue?(request: ProjectDeleteIssueRequest, context: ServiceContext, signal: CancelSignal): Promise<ProjectRemovedItem>;
}

/** 项目引擎的方法名（线缆上 `service` 事件的 `method`）。 */
export type ProjectEngineMethod = "describe" | "listProjects" | "readSchema" | "readItems" | "applyEdit" | "createField" | "createOption" | "createIteration" | "createItem" | "addItem" | "removeItem" | "deleteIssue";

/** 清理引擎的方法名（线缆上 `service` 事件的 `method`）。 */
export type JunkCleanMethod = "status" | "run" | "action";

// ---------------------------------------------------------------------------
// launcher.apps：全局搜索的应用目录（SDK 2.5）
// ---------------------------------------------------------------------------

/** 应用视图里的一组。 */
export interface LauncherAppsGroup {
  /** 组 id（1–80 字），同一份目录里不重。 */
  id: string;
  /** 组标题（1–40 字），例如「开发工具」「A」「应用程序」。 */
  title: string;
  /** 组里的应用 id（`MacApp.id`），按显示的先后；宿主不认得的 id 丢掉，筛空的组不画。 */
  apps: string[];
}

/** `catalog` 的返回：全局搜索里应用怎么显示。 */
export interface LauncherAppsCatalog {
  /** 普通搜索时结果里出不出应用。 */
  showInSearch: boolean;
  /** 搜索结果里至多几条（1–8）。 */
  searchLimit: number;
  /** 输入 `app ` 之后那张网格的分组（至多 64 组）。 */
  groups: LauncherAppsGroup[];
}

/** 全局搜索的应用目录的方法名（线缆上 `service` 事件的 `method`）。 */
export type LauncherAppsMethod = "catalog";

/**
 * 全局搜索的应用目录（`launcher.apps`）。宿主每次唤出全局搜索问一次 `catalog`（15 秒时限）：
 * 应用从 `jarvis.apps.list()` 读（要声明 `apps.read`），怎么分组、怎么排、搜索里出几条由你按自己的设置定。
 * 网格、搜索结果、打开 / 在访达中显示 / 移到废纸篓都由 Jarvis 画、由用户点——你交出的只有这份目录。
 * 没有授权时 `jarvis.apps.list()` 以 `permission.denied` 拒绝：原样抛出去，宿主会请用户打开你的页面授权。
 */
export interface LauncherAppsEngine {
  catalog(context: ServiceContext): LauncherAppsCatalog | Promise<LauncherAppsCatalog>;
}

// ---------------------------------------------------------------------------
// code.format：Git 的代码格式化（SDK 2.7）
// ---------------------------------------------------------------------------
//
// 形状真源是 jarvis-mac `contracts/schemas/extensions/bridge.v2.schema.json` 的 `$defs.codeFormat*`，这里是它的投影。
// 宿主按文件名认语言（下面这张表）、把整份文本交过来；格式化之后的全文交回去，宿主给用户看对比、用户点了才写回文件。

/** 宿主认得的语言（`$defs.codeLanguage`），格式化与高亮共用。宿主只发这些；`describe` 里报别的 id 会被丢掉。 */
export type CodeLanguageID =
  | "java" | "kotlin" | "swift" | "c" | "cpp" | "objc" | "csharp" | "python" | "shell" | "markdown"
  | "javascript" | "typescript" | "json" | "yaml" | "css" | "html" | "go" | "rust" | "xml" | "sql";

/** 2.7 的名字，留着给已经写好的格式化扩展用；新代码写 `CodeLanguageID`。 */
export type CodeFormatLanguageID = CodeLanguageID;

/** `describe` 里的一种语言。 */
export interface CodeFormatLanguageStatus {
  id: CodeFormatLanguageID;
  /** 此刻能用（工具装了、找得到）。为 false 时宿主照样出「格式化」，点了把 `message` 告诉用户。 */
  available: boolean;
  /** 用的是哪个工具（1–60 字），例如 `clang-format`、`xcrun swift-format`。 */
  tool?: string;
  /** 不能用时的一句话（≤ 300 字）：「没找到 ktfmt 或 ktlint：brew install ktfmt」。 */
  message?: string;
}

/** `describe` 的返回（≤ 64 种语言）。要快（15 秒）：只判断工具在不在，不跑格式化。 */
export interface CodeFormatDescription {
  languages: CodeFormatLanguageStatus[];
}

/** `format` 的入参。 */
export interface CodeFormatRequest {
  language: CodeFormatLanguageID;
  /** 文件名（不含目录），挑工具、给工具认语言用。 */
  fileName: string;
  /** 整份原文（UTF-8，≤ 1 MiB）。 */
  text: string;
  /**
   * 宿主颁发的目录句柄（`dir-` + 32 位十六进制），只在这一次调用里有效：交给 `jarvis.process.run({ directory })`，
   * 格式化工具就在文件所在的目录里跑、找得到那里的配置。看不到本机路径。
   */
  directory: string;
}

/** `format` 的返回：格式化之后的全文（≤ 4 MiB）。格式化不了（工具没装、源码有语法错误）就抛错，`message` 写给用户看。 */
export interface CodeFormatResult {
  text: string;
  /** 用的是哪个工具。 */
  tool?: string;
}

/** 代码格式化的方法名（线缆上 `service` 事件的 `method`）。 */
export type CodeFormatMethod = "describe" | "format";

/**
 * Git 的代码格式化（`code.format`）。宿主在设置 · Git 出现、切回应用时问 `describe`（15 秒），
 * 用户在文件 diff 页点「格式化」时调 `format`（60 秒，可取消）。通常经 `jarvis.process.run` 跑用户装好的格式化工具：
 * `stdin` 交原文、`directory` 用入参里的句柄、`output: "text"` 收整份结果。
 */
export interface CodeFormatEngine {
  describe(context: ServiceContext): CodeFormatDescription | Promise<CodeFormatDescription>;
  format(request: CodeFormatRequest, context: ServiceContext, signal: CancelSignal): Promise<CodeFormatResult>;
}

// ---------------------------------------------------------------------------
// code.highlight：Git 的代码高亮（SDK 2.8）
// ---------------------------------------------------------------------------
//
// 形状真源是 jarvis-mac `contracts/schemas/extensions/bridge.v2.schema.json` 的 `$defs.codeHighlight*` / `codeSyntaxKind`，这里是它的投影。
// 宿主按文件名认语言、把整份文本交过来；交回的是记号（哪一段是什么），**不是颜色**——颜色由宿主按种类定（扩展不许自定义颜色值）。

/** 记号种类（`$defs.codeSyntaxKind`）。宿主不认识的种类丢掉。 */
export type CodeSyntaxKind =
  | "keyword" | "type" | "string" | "number" | "comment" | "function" | "constant" | "attribute" | "preprocessor"
  | "variable" | "property" | "tag" | "heading" | "emphasis" | "link" | "code" | "quote" | "marker";

/** `describe` 的返回：认得哪几种语言（≤ 64 个）。要快（15 秒）。 */
export interface CodeHighlightDescription {
  languages: CodeLanguageID[];
}

/** `highlight` 的入参：语言与 1–2 份整份文本（文件 diff 页的左右两侧；行以 `\n` 分隔，各 ≤ 1 MiB）。 */
export interface CodeHighlightRequest {
  language: CodeLanguageID;
  documents: string[];
}

/**
 * `highlight` 的返回。`kinds` 是这一次用到的记号种类；`documents` 与入参一一对应，每份是扁平的整数三元组
 * `[起点, 长度, 种类下标, …]`：起点是整份文本里的 UTF-16 下标（就是 JavaScript 字符串的下标），长度 ≥ 1，按起点递增、互不重叠；
 * 全部合起来至多 300,000 个记号。跨行的记号（块注释、多行字符串）照原样给，宿主按行拆。
 */
export interface CodeHighlightResult {
  kinds: CodeSyntaxKind[];
  documents: number[][];
}

/** 代码高亮的方法名（线缆上 `service` 事件的 `method`）。 */
export type CodeHighlightMethod = "describe" | "highlight";

/**
 * Git 的代码高亮（`code.highlight`）。宿主在已装清单变化时问 `describe`，Git 打开一个认得出语言的源文件时调 `highlight`（30 秒，可取消）。
 * 纯计算：不需要任何能力；着色只是锦上添花，出错时宿主照原样白字画，不报错。
 */
export interface CodeHighlightEngine {
  describe(context: ServiceContext): CodeHighlightDescription | Promise<CodeHighlightDescription>;
  highlight(request: CodeHighlightRequest, context: ServiceContext, signal: CancelSignal): CodeHighlightResult | Promise<CodeHighlightResult>;
}

// ---------------------------------------------------------------------------
// files.actions：文件管理器的文件动作（SDK 2.13，jarvis-mac specs/20261031-080031-file-manager-p2-actions-ring）
// ---------------------------------------------------------------------------
//
// 形状真源是 jarvis-mac `contracts/schemas/extensions/bridge.v2.schema.json` 的 `$defs.fileActions*`，这里是它的投影。
// 你只声明动作、执行一次；「选中 → 执行 → 产物放进当前文件夹 → 选中产物 → ⌘Z 撤销」由 Jarvis 拼。
// 文件经句柄交过来，你看不到路径：把句柄交给 `jarvis.process.run` 的 `{ file }`，产物写进入参里的暂存目录（`directory` + `{ output }`）。
// SDK 2.15：交给网络服务处理的，把句柄交给 `jarvis.net.fetch` 的 `bodyFile`（文件当请求体传上去），
// 取回来的结果用 `saveTo: { directory, output }` 直接存成暂存目录里的产物。

/** 宿主的文件类别（与文件管理器图标颜色同一套）。 */
export type FileCategory =
  | "folder" | "image" | "video" | "audio" | "pdf" | "archive" | "code" | "text" | "table" | "application" | "installer" | "other";

/** `describe` 里的一个动作。 */
export interface FileActionDescription {
  /** 服务内唯一：小写字母、数字与连字符（≤ 40 字）。 */
  id: string;
  /** 1–24 字。转盘扇面放不下时截尾，中心读数写全名。 */
  title: string;
  /** SF Symbol 名；Jarvis 认不出时换成 `puzzlepiece.extension`。 */
  symbol: string;
  /** 认哪些类别；与 `extensions` 是「或」。两样都不写 = 什么都认。 */
  categories?: FileCategory[];
  /** 认哪些扩展名（小写不带点，≤ 64 个）。 */
  extensions?: string[];
  /** 选中里能不能有文件（默认 true）/ 文件夹（默认 false）。 */
  files?: boolean;
  folders?: boolean;
  /** 至少 / 至多几项（默认 1 / 不限，≤ 200）。 */
  minimum?: number;
  maximum?: number;
  /** 进不进长按转盘（默认 true）；右键菜单与「更多」里总是有。 */
  ring?: boolean;
  /**
   * SDK 2.14：属于哪一组（`groups` 里声明过的组 id）。同组的动作在长按转盘上合成一片，指着它时向外展开一圈
   * （各自的过滤照算，对此刻选中用不了的不出；只剩一个时这一片就是那个动作本身）；右键菜单里是子菜单，功能区里是一枚下拉。
   */
  group?: string;
  /** SDK 2.14：这个动作产出的文件扩展名（小写不带点）。Jarvis 拿它在条目上画「目标格式」的图标，不改产物处理。 */
  produces?: string;
}

/** SDK 2.14：`describe` 里的一组（≤ 8 组）。 */
export interface FileActionGroupDescription {
  /** 小写字母、数字与连字符（≤ 40 字），动作的 `group` 写它。 */
  id: string;
  /** 1–24 字：转盘上那一片的名字（「格式转换」）。 */
  title: string;
  /** SF Symbol 名。 */
  symbol: string;
}

/**
 * `describe` 的返回（≤ 64 个动作，SDK 2.14 起；之前是 16）。要快（15 秒）：可以看看工具在不在，按结果少报几个，但别跑转换。
 * 动作多时分组（`groups` + 动作的 `group`）：一组在转盘上只占一片。
 */
export interface FileActionsDescription {
  actions: FileActionDescription[];
  /** SDK 2.14：组（≤ 8）。 */
  groups?: FileActionGroupDescription[];
}

/** `run` 的一个入参文件。 */
export interface FileActionFile {
  /**
   * 文件句柄（`file-` + 32 位十六进制），只在这一次调用里有效：交给 `jarvis.process.run` 的 `{ file }`，
   * 或（SDK 2.15）`jarvis.net.fetch` 的 `bodyFile`。
   */
  file: string;
  /** 文件名（不含目录）。 */
  name: string;
  /** 小写扩展名，没有为空串。 */
  extension: string;
  category: FileCategory;
  /** 字节数；文件夹没有。 */
  size?: number;
  folder: boolean;
}

/** `run` 的入参。 */
export interface FileActionsRequest {
  /** 用户点的是哪个动作（`describe` 里的 id）。 */
  action: string;
  /** 选中的文件（1–200 个），按用户看到的顺序。 */
  files: FileActionFile[];
  /**
   * 一个空的暂存目录的句柄（`dir-` + 32 位十六进制）：交给 `jarvis.process.run({ directory })`，产物名用 `{ output: "名字" }` 写进去；
   * 或（SDK 2.15）交给 `jarvis.net.fetch` 的 `saveTo: { directory, output }`，把 2xx 的响应直接存成产物。
   * 调用结束后 Jarvis 把你交回的产物移进当前文件夹，暂存目录随即删掉。
   */
  directory: string;
}

/** `run` 的返回。 */
export interface FileActionsResult {
  /** 暂存目录里的产物名（直接子项、不带路径、不以点开头、不重复，≤ 200 个）。 */
  outputs: string[];
  /** 一句话（≤ 200 字）；一个产物都没有时 Jarvis 把它写给用户。 */
  message?: string;
}

/** `run` 期间的进度（`progress` 回调）：比例与 / 或一句说明（≤ 80 字）。 */
export interface FileActionsProgress {
  fraction?: number;
  message?: string;
  /**
   * SDK 2.14：逐个文件的进度——`index` 是 `request.files` 里的下标，`fraction` 0…1，到 1 = 这一项做完；同一次可以报几项。
   * Jarvis 把它画在那一项上（列表里那一行的百分比、图标下面的百分比）；只报整体 `fraction` 时每一项都画整体比例。
   */
  files?: { index: number; fraction: number }[];
}

/** 文件动作的方法名（线缆上 `service` 事件的 `method`）。 */
export type FileActionsMethod = "describe" | "run";

/**
 * 文件管理器的文件动作（`files.actions`）。Jarvis 在已装清单变化、打开文件、切回应用时问 `describe`（15 秒，**不需要授权**）；
 * 用户在长按转盘 / 右键菜单里点了你的动作时调 `run`（不限时、可取消：用户点队列上的 ✕ 时 `signal` 触发，收尾后照常交回）。
 * 第一次 `run` 之前 Jarvis 会请用户授权你声明的能力。失败就抛错，`message` 写给用户看。
 */
export interface FileActionsEngine {
  describe(context: ServiceContext): FileActionsDescription | Promise<FileActionsDescription>;
  run(request: FileActionsRequest, context: ServiceContext, progress: (progress: FileActionsProgress) => void, signal: CancelSignal): Promise<FileActionsResult>;
}

// ---------------------------------------------------------------------------
// files.details：文件管理器详情面板的属性扩展（SDK 2.13，jarvis-mac specs/20261031-192049-files-details-media-info-type-select M-1）
// ---------------------------------------------------------------------------
//
// 形状真源是 jarvis-mac `contracts/schemas/extensions/bridge.v2.schema.json` 的 `$defs.fileDetails*`，这里是它的投影。
// 你只认领一类文件、读一个文件的事实交回文本；画在哪、缓存、授权、选中一换就取消，都是 Jarvis 的事。
// 这是一个通用点：名字与字段里没有任何媒体概念——照片 EXIF、字体信息、APK 信息、代码行数、文件哈希都插在这里。
// 文件经句柄交过来，你看不到路径：把句柄交给 `jarvis.process.run` 的 `{ file }`。详情不产出文件，所以没有暂存目录、不能用 `{ output }`。

/**
 * `files.details · describe` 的返回：这个服务认领哪些文件。`categories` 与 `extensions` 是「或」——命中任何一个就算；
 * 两样都不写 = 一切文件。要快（15 秒），不需要授权：只报认领范围，别跑工具。
 */
export interface FileDetailsDescription {
  /** 认哪些类别（1–12 个、不重复）。 */
  categories?: FileCategory[];
  /**
   * 认哪些扩展名（1–128 个、不重复；小写、不带点，`^[a-z0-9][a-z0-9+_-]{0,15}$`）。
   * 写系统 UTType 认不出类别的那些（`mkv`、`flac`……）：它们在宿主那里多半落在 `other`，只报类别就永远轮不到你。
   */
  extensions?: string[];
  /** 文件夹交不交给你（默认 `false`）。 */
  folders?: boolean;
}

/** `files.details · inspect` 的入参文件：与 `files.actions · run` 的一项同形（句柄、名字、扩展名、类别、大小、是否文件夹）。 */
export type FileDetailsFile = FileActionFile;

/** `files.details · inspect` 的入参。 */
export interface FileDetailsRequest {
  /**
   * 详情面板此刻显示的那一个文件——**恰好一项**。句柄（`file-` + 32 位十六进制）只在这一次调用里有效：交给 `jarvis.process.run` 的 `{ file }`。
   * 写成数组是为了与 `files.actions` 同形，宿主以后放开多选时不换形状。
   */
  files: [FileDetailsFile];
}

/** 一行「标签 · 值」。纯文本：不带颜色、不带控件。 */
export interface FileDetailsRow {
  /** 1–40 字。宿主右对齐、次要色画在左列。 */
  label: string;
  /** 1–500 字。宿主可选中、至多画 3 行，超出截断。 */
  value: string;
}

/** 一段：一张小卡（标题 + 行）。 */
export interface FileDetailsSection {
  /** 1–32 字。 */
  title: string;
  /** 1–80 行。一行都没有的段不要交——宿主按契约整份拒收。 */
  rows: FileDetailsRow[];
}

/** `files.details · inspect` 的返回。超出任何一条上限，宿主整份拒收、那一块写「读不出来」。 */
export interface FileDetailsResult {
  /** 至多 16 段，按你给的顺序画在详情面板里这个扩展那一组下面。 */
  sections: FileDetailsSection[];
  /** 一句补充（≤ 200 字），画在那一组末尾，例如「装上某某能读出更多」。 */
  notice?: string;
}

/**
 * `files.details · inspect` 返回的上限（与 bridge schema 的 `$defs.fileDetailsResult` 同一份），外加 `describe` 里扩展名的个数。
 * 宿主对越界的结果整份拒收，而不是替你截断——截在哪里只有你知道；照这几个数自己截好再交。
 */
export const fileDetailsLimits = {
  /** 段数。 */
  sections: 16,
  /** 每段的行数。 */
  rows: 80,
  /** 段标题的字数。 */
  title: 32,
  /** 标签的字数。 */
  label: 40,
  /** 值的字数。 */
  value: 500,
  /** `notice` 的字数。 */
  notice: 200,
  /** `describe` 里扩展名的个数。 */
  extensions: 128,
} as const;

/** 文件详情的方法名（线缆上 `service` 事件的 `method`）。 */
export type FileDetailsMethod = "describe" | "inspect";

/**
 * 文件管理器详情面板的属性扩展（`files.details`）。
 *
 * - `describe`：Jarvis 在已装清单变化、换了偏好、打开「文件」时问（15 秒，**不需要授权**，30 秒内不重复问）。
 * - `inspect`：详情面板显示一个落在你认领范围里的文件时调（20 秒）。**第一次之前要用户在详情面板里点「允许」**——
 *   宿主不在选中时自动弹授权屏（选中一个文件就弹一张授权屏不合理），没授权就不调。用户换了选中，宿主发 `serviceCancel`：
 *   `signal` 触发，把进行中的进程 `cancel()` 掉、收尾即可（这一次交回什么宿主都不再看）。
 * - 结果宿主按（扩展、路径、修改时刻、大小）在内存里缓存 64 份：同一个文件没变就不再问你。
 * - 读不出来就抛错，`message` 写给用户看（宿主在那一块写这一句，不挡别的段）。
 */
export interface FileDetailsEngine {
  describe(context: ServiceContext): FileDetailsDescription | Promise<FileDetailsDescription>;
  inspect(request: FileDetailsRequest, context: ServiceContext, signal: CancelSignal): FileDetailsResult | Promise<FileDetailsResult>;
}

/** 某个扩展点的实现。按 manifest `contributes.services[].point` 对上。 */
export interface ServiceImplementations {
  "junkClean.engine": JunkCleanEngine;
  "project.engine": ProjectEngine;
  "launcher.apps": LauncherAppsEngine;
  "code.format": CodeFormatEngine;
  "code.highlight": CodeHighlightEngine;
  "files.actions": FileActionsEngine;
  "files.details": FileDetailsEngine;
}

/** 任一扩展点的实现。 */
export type ServiceImplementation = ServiceImplementations[keyof ServiceImplementations];
