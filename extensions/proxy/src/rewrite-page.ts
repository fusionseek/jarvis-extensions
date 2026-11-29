/**
 * 窗口「改写」页（jarvis-mac `specs/20261129-232136-proxy-mitm-rewrite-scripts` M-16）：MITM 开关与证书、MITM 名单、改写规则表、脚本、拦截日志。
 *
 * 版式与其余几页同一套（页头 + 带框的面板）：规则表的行是 props、不算节点，几百条导入的改写也不撑爆一次 render 的 500 个节点上限；
 * 名单是一列行（每行一颗「删掉」），所以截到 {@link maximumHostRows} 行。
 */
import { layout, ui, type ActionSpec, type Tint, type UINode } from "@fusionseek/jarvis-extension-sdk";
import { interceptCapability, type Snapshot } from "./core.js";
import { isEntryEnabled, rewriteKindTitles, type RewriteEntry, type RewriteKind } from "./rewrite.js";
import type { Session } from "./session.js";
import { formatAge } from "./store.js";

/** 名单至多画几行（每行一个节点）。 */
export const maximumHostRows = 80;
/** 规则表至多几行（宿主表格的行上限 300）。 */
const maximumRuleRows = 300;
/** 日志面板至多几行（最新的在上）。 */
const maximumLogRows = 120;
/** 页头状态行的上限（宿主 `headerNodeProps.subtitle` ≤ 120 字）。 */
const subtitleLimit = 120;

/** 「添加一条」能选的几段：先 MITM 域名，再照 Surge 配置里的顺序。 */
export const addKinds: readonly { value: RewriteKind | "host"; title: string; placeholder: string }[] = [
  { value: "host", title: "MITM 域名", placeholder: "*.example.com 或 api.example.com:8443" },
  { value: "url", title: "URL 改写", placeholder: "^https?://ad\\.example\\.com - reject" },
  { value: "header", title: "Header", placeholder: "http-request ^https://api\\.example\\.com header-add DNT 1" },
  { value: "body", title: "Body", placeholder: "http-response ^https://api\\.example\\.com/feed \"ad\":true \"ad\":false" },
  { value: "mapLocal", title: "Map Local", placeholder: "^https://api\\.example\\.com/config data-type=text data=\"{}\"" },
  { value: "script", title: "脚本", placeholder: "名字 = type=http-response,pattern=^https://…,requires-body=1,script-path=https://…" },
];

/** 截到 `limit` 字。 */
function clip(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

/** 页头那一行与它的颜色。 */
function headerStatus(session: Session, snapshot: Snapshot): { text: string; tint: Tint } {
  const message = session.headerMessage(Date.now());
  if (message) return { text: message.message, tint: message.ok ? "live" : "alert" };
  const view = snapshot.rewrite;
  if (!snapshot.granted.includes(interceptCapability)) return { text: "还没授权解开 HTTPS 与改写：打开开关时会问一次", tint: "neutral" };
  if (!snapshot.preferences.mitm) return { text: `MITM 与改写关着 · 名单 ${view.hosts.length} 个域名 · 规则 ${view.ruleCount} 条`, tint: "neutral" };
  if (snapshot.interceptFailure) return { text: `拦截器没能起来：${snapshot.interceptFailure.message}`, tint: "alert" };
  const status = snapshot.intercept;
  if (snapshot.phase !== "running" || !status?.running) return { text: `代理开启后生效 · 名单 ${view.hosts.length} 个域名 · 规则 ${view.ruleCount} 条`, tint: "neutral" };
  const trust = status.ca.state === "trusted" ? "" : " · 证书未信任，HTTPS 不解密";
  return {
    text: `名单 ${view.hosts.length} 个域名 · 规则 ${view.ruleCount} 条 · 本次解密 ${status.counters.decrypted} 条连接、改写 ${status.counters.rewritten} 次${trust}`,
    tint: status.ca.state === "trusted" ? "live" : "amber",
  };
}

/**
 * 整页。
 * @param session 状态。
 * @param snapshot 快照。
 * @returns 节点。
 */
export function rewritePage(session: Session, snapshot: Snapshot): UINode[] {
  const busy = session.core.busy !== null;
  const granted = snapshot.granted.includes(interceptCapability);
  const status = headerStatus(session, snapshot);
  const controls: UINode[] = [
    ui.toggle({ key: "mitm-toggle", title: "MITM 与改写", subtitle: "名单里的 HTTPS 交给 Jarvis 解密，规则与脚本改请求和响应", value: snapshot.preferences.mitm, disabled: busy, onChange: (on) => void session.setMitm(on) }),
  ];
  if (granted && snapshot.intercept && snapshot.intercept.ca.state !== "trusted") {
    controls.push(ui.button({ key: "mitm-trust", title: "信任证书", symbol: "checkmark.shield", variant: "primary", size: "bar", disabled: busy, onPress: () => void session.trustCertificate() }));
  }
  const children: UINode[] = [layout.header({ key: "rewrite-header", title: "改写", subtitle: clip(status.text, subtitleLimit), tint: status.tint, children: controls })];
  const notices = rewriteNotices(session, snapshot);
  if (notices.length > 0) children.push(...notices);
  children.push(
    layout.grid({ key: "rewrite-top", minimum: 360, spacing: "regular", children: [certificatePanel(session, snapshot), hostsPanel(session, snapshot)] }),
    rulesPanel(session, snapshot),
    addPanel(session),
    scriptsPanel(session, snapshot),
    logPanel(session),
  );
  return children;
}

/** 页头下面的提示：导入早于这一版、开着却没信任证书、有条目没交给拦截器。 */
function rewriteNotices(session: Session, snapshot: Snapshot): UINode[] {
  const view = snapshot.rewrite;
  const notes: UINode[] = [];
  if (view.legacyImport) {
    notes.push(
      ui.note({
        key: "rewrite-legacy",
        tint: "amber",
        title: "导入的配置早于这一版",
        body: "当时 MITM、URL Rewrite、Script 这几段只数不转。重新导入一次同一份配置就带上了；停用过的条目照旧。",
        actions: [{ id: "reimport", title: "重新导入", symbol: "square.and.arrow.down", disabled: session.core.busy !== null, onPress: () => void session.importSurge() }],
      }),
    );
  }
  const status = snapshot.intercept;
  if (snapshot.preferences.mitm && status && status.ca.state !== "trusted") {
    notes.push(
      ui.note({
        key: "rewrite-untrusted",
        tint: "amber",
        title: "HTTPS 还不会解密",
        body: "这台 Mac 还没信任 Jarvis 的本机证书：现在只改明文 HTTP。点「信任证书」，系统会要你输一次登录密码；私钥只在你的钥匙串与 Jarvis 里，不经过任何扩展。",
      }),
    );
  }
  if (status && status.rejectedHosts.length > 0) {
    notes.push(
      ui.note({
        key: "rewrite-rejected",
        tint: "neutral",
        title: `${status.rejectedHosts.length} 个域名拒绝了本机证书`,
        body: `这些应用固定了证书（pinning），这次会话改为原样透传：${clip(status.rejectedHosts.slice(0, 8).join("、"), 300)}。从名单里删掉它们就不再尝试。`,
      }),
    );
  }
  return notes;
}

/** 证书那一块。 */
function certificatePanel(session: Session, snapshot: Snapshot): UINode {
  const busy = session.core.busy !== null;
  const ca = snapshot.intercept?.ca;
  const actions: ActionSpec[] = [];
  const children: UINode[] = [];
  if (!snapshot.granted.includes(interceptCapability)) {
    children.push(ui.text({ key: "ca-grant", style: "footnote", text: "打开「MITM 与改写」时会先问一次授权；Jarvis 第一次用时生成一张只属于这台 Mac 的根证书。" }));
  } else if (!ca || ca.state === "missing") {
    children.push(ui.text({ key: "ca-missing", style: "footnote", text: "还没生成：第一次打开 MITM 或点「信任证书」时生成，私钥只存在登录钥匙串里。" }));
    actions.push({ id: "trust", title: "信任证书", symbol: "checkmark.shield", disabled: busy, onPress: () => void session.trustCertificate() });
  } else {
    children.push(
      ui.readout({ key: "ca-state", label: "状态", value: ca.state === "trusted" ? "这台 Mac 已信任" : "还没被信任：HTTPS 不解密", tint: ca.state === "trusted" ? "live" : "amber" }),
      ui.readout({ key: "ca-name", label: "名字", value: ca.commonName ?? "—" }),
    );
    if (ca.sha256) children.push(ui.readout({ key: "ca-sha", label: "SHA-256", value: ca.sha256.replace(/(.{8})/g, "$1 ").trim(), copy: true }));
    if (ca.notAfter) children.push(ui.readout({ key: "ca-expiry", label: "有效期至", value: new Date(ca.notAfter).toISOString().slice(0, 10) }));
    if (ca.state === "trusted") actions.push({ id: "untrust", title: "撤销信任", symbol: "xmark.shield", tint: "danger", disabled: busy, onPress: () => void session.untrustCertificate() });
    else actions.push({ id: "trust", title: "信任证书", symbol: "checkmark.shield", disabled: busy, onPress: () => void session.trustCertificate() });
  }
  const mitm = snapshot.rewrite.mitm;
  if (mitm?.skipCertVerify) children.push(ui.text({ key: "ca-skip", style: "footnote", tint: "amber", text: "导入的配置写了 skip-server-cert-verify：拦截器连源站时不校验源站的证书（与 Surge 相同）。" }));
  return ui.section({ key: "rewrite-ca", title: "本机证书", actions, children });
}

/** MITM 名单那一块。 */
function hostsPanel(session: Session, snapshot: Snapshot): UINode {
  const view = snapshot.rewrite;
  const manual = new Set(view.manualHosts.map((host) => host.toLowerCase()));
  const shown = view.hosts.slice(0, maximumHostRows);
  const children: UINode[] = [];
  if (view.hosts.length === 0) {
    children.push(ui.text({ key: "hosts-empty", style: "footnote", text: "名单是空的：导入 Surge 配置的 [MITM]，或在下面「添加一条」里选「MITM 域名」。名单外的 HTTPS 原样透传。" }));
  } else {
    children.push(
      ui.list({
        key: "hosts-list",
        children: shown.map((host) =>
          ui.row({
            key: `host:${host}`,
            symbol: host.startsWith("-") ? "minus.circle" : "lock.open",
            title: host,
            subtitle: `${manual.has(host.toLowerCase()) ? "手动加的" : "导入的"}${host.startsWith("-") ? " · 排除" : ""}`,
            actions: [{ id: "remove", title: "删掉", symbol: "trash", help: `从名单里删掉 ${host}`, onPress: () => void session.removeMitmHost(host) }],
          }),
        ),
      }),
    );
    if (view.hosts.length > shown.length) children.push(ui.text({ key: "hosts-more", style: "footnote", text: `另有 ${view.hosts.length - shown.length} 个没列出来` }));
  }
  if (view.state.removedHosts.length > 0) children.push(ui.text({ key: "hosts-removed", style: "footnote", text: `删掉了 ${view.state.removedHosts.length} 个导入的域名：重新导入后回来。` }));
  return ui.section({ key: "rewrite-hosts", title: "MITM 名单", trailing: `${view.hosts.length} 个`, children });
}

/** 一条的状态（表里最后一格与详情）。 */
function entryState(entry: RewriteEntry, snapshot: Snapshot): string {
  if (!isEntryEnabled(entry, snapshot.rewrite.state)) return "停用";
  const omitted = snapshot.rewrite.omitted.find((item) => item.id === entry.id);
  if (omitted) return omitted.reason;
  return "在用";
}

/** 规则表与选中那一条的详情。 */
function rulesPanel(session: Session, snapshot: Snapshot): UINode {
  const view = snapshot.rewrite;
  const hits = new Map((snapshot.intercept?.rules ?? []).map((rule) => [rule.id, rule]));
  const rows = view.entries.slice(0, maximumRuleRows);
  const children: UINode[] = [
    layout.table({
      key: "rewrite-table",
      label: "改写规则",
      columns: [
        { title: "类型" },
        { title: "匹配", width: "fill", mono: true },
        { title: "动作", width: "wide" },
        { title: "来源" },
        { title: "命中", width: "narrow", alignment: "trailing" },
        { title: "状态" },
      ],
      rows: rows.map((entry) => {
        const stats = hits.get(entry.id);
        const state = entryState(entry, snapshot);
        return {
          id: entry.id,
          cells: [rewriteKindTitles[entry.kind], clip(entry.match, 200), clip(entry.action, 120), entry.origin === "manual" ? "手动" : "导入", String(stats?.hits ?? 0), clip(state, 40)],
          ...(state === "在用" ? {} : { tint: (state === "停用" ? "neutral" : "amber") as Tint }),
        };
      }),
      emptyText: "还没有改写规则：导入 Surge 配置，或在下面添加一条",
      ...(session.rewriteSelection ? { selection: session.rewriteSelection } : {}),
      onSelect: (id) => session.selectRewrite(id),
    }),
  ];
  if (view.entries.length > rows.length) children.push(ui.text({ key: "rewrite-table-more", style: "footnote", text: `另有 ${view.entries.length - rows.length} 条没列出来（表里至多 ${maximumRuleRows} 行）` }));
  const selected = view.entries.find((entry) => entry.id === session.rewriteSelection);
  if (selected) children.push(detail(session, snapshot, selected));
  else if (view.entries.length > 0) children.push(ui.text({ key: "rewrite-table-help", style: "footnote", text: "点一行看原文、停用或删掉它。执行顺序照 Surge：请求阶段 Header → URL（第一条命中）→ Map Local → Body → 脚本；响应阶段 Header → Body → 脚本。" }));
  return ui.section({ key: "rewrite-rules", title: "改写规则", trailing: `${view.ruleCount} / ${view.entries.length} 条在用`, children });
}

/** 选中那一条。 */
function detail(session: Session, snapshot: Snapshot, entry: RewriteEntry): UINode {
  const busy = session.core.busy !== null;
  const enabled = isEntryEnabled(entry, snapshot.rewrite.state);
  const stats = snapshot.intercept?.rules.find((rule) => rule.id === entry.id);
  const scriptStats = entry.script ? snapshot.intercept?.scripts.find((script) => script.id === entry.script!.id) : undefined;
  const actions: ActionSpec[] = [
    enabled
      ? { id: "disable", title: "停用", symbol: "pause.circle", disabled: busy, onPress: () => void session.setRewriteEnabled(entry.id, false) }
      : { id: "enable", title: "启用", symbol: "play.circle", disabled: busy, onPress: () => void session.setRewriteEnabled(entry.id, true) },
  ];
  if (entry.origin === "manual") actions.push({ id: "delete", title: "删掉", symbol: "trash", tint: "danger", disabled: busy, onPress: () => void session.removeRewrite(entry.id) });
  // 脚本行里的 `argument` 可能带 token：详情只给地址与名字，不把原文整行摆出来。
  const original = entry.kind === "script" && entry.script ? `${entry.rule.phase === "response" ? "http-response" : "http-request"} ${entry.match} · ${entry.script.url}` : entry.line;
  const children: UINode[] = [
    ui.text({ key: "detail-line", style: "mono", text: original, selectable: true }),
    ui.readout({ key: "detail-state", label: "状态", value: entryState(entry, snapshot) }),
    ui.readout({ key: "detail-hits", label: "命中", value: stats ? `${stats.hits} 次${stats.lastHitAt ? ` · 最近 ${formatAge(stats.lastHitAt, Date.now())}` : ""}${stats.failures > 0 ? ` · ${stats.failures} 次没改成` : ""}` : "本次还没命中" }),
  ];
  if (stats?.lastError) children.push(ui.text({ key: "detail-error", style: "footnote", tint: "alert", text: stats.lastError }));
  if (scriptStats) {
    children.push(ui.readout({ key: "detail-script", label: "脚本", value: `跑了 ${scriptStats.runs} 次 · ${scriptStats.failures} 次失败 · ${scriptStats.timeouts} 次超时${scriptStats.stuck ? " · 卡住了（拦截器重启前直接放行）" : ""}` }));
    if (scriptStats.lastError) children.push(ui.text({ key: "detail-script-error", style: "footnote", tint: "alert", text: scriptStats.lastError }));
  }
  return ui.section({ key: "rewrite-detail", title: `${rewriteKindTitles[entry.kind]} · ${entry.origin === "manual" ? "手动" : "导入"}`, actions, children });
}

/** 「按 Surge 写法添加一条」。 */
function addPanel(session: Session): UINode {
  const busy = session.core.busy !== null;
  const current = addKinds.find((kind) => kind.value === session.rewriteKind) ?? addKinds[0]!;
  return ui.section({
    key: "rewrite-add",
    title: "按 Surge 写法添加一条",
    actions: [{ id: "add", title: "添加", symbol: "plus", disabled: busy, onPress: () => void session.addRewrite() }],
    children: [
      ui.segmented({
        key: "rewrite-kind",
        label: "加到哪一段",
        value: current.value,
        options: addKinds.map((kind) => ({ value: kind.value, title: kind.title })),
        onChange: (value) => session.setRewriteKind(value as RewriteKind | "host"),
      }),
      ui.field({
        key: "rewrite-input",
        label: `${current.title}：一行 Surge 写法`,
        value: session.rewriteInput,
        placeholder: current.placeholder,
        mono: true,
        disabled: busy,
        onChange: (value) => session.setRewriteInput(value),
        onSubmit: () => void session.addRewrite(),
      }),
      ui.text({
        key: "rewrite-add-help",
        style: "footnote",
        text:
          current.value === "script"
            ? "脚本地址也要贴进 设置 ›「规则集与脚本地址」：贴进去的才会下载、才会在 Jarvis 的沙箱里跑。"
            : current.value === "host"
              ? "* 与 ? 是通配，- 开头是排除，不带端口只管 443。手动加的排在导入的前面。"
              : "与导入用的是同一个解析器；HTTPS 的网址要它的域名在 MITM 名单里才改得到。",
      }),
    ],
  });
}

/** 脚本那一块。 */
function scriptsPanel(session: Session, snapshot: Snapshot): UINode {
  const view = snapshot.rewrite;
  const busy = session.core.busy !== null;
  const allowed = new Set(view.scriptURLs);
  const stats = new Map((snapshot.intercept?.scripts ?? []).map((script) => [script.id, script]));
  if (view.scripts.length === 0) {
    return ui.section({
      key: "rewrite-scripts",
      title: "脚本",
      children: [ui.text({ key: "scripts-empty", style: "footnote", text: "没有脚本。脚本在 Jarvis 自己的沙箱里跑：只有 $request、$response、$done、$httpClient 这一套，碰不到文件与别的扩展。" })],
    });
  }
  const missing = view.scripts.filter((script) => !allowed.has(script.url)).map((script) => script.url);
  const children: UINode[] = [
    ui.list({
      key: "scripts-list",
      children: view.scripts.map((script) => {
        const record = view.scriptRecords[script.id];
        const run = stats.get(script.id);
        const parts: string[] = [];
        if (!allowed.has(script.url)) parts.push("没贴进「规则集与脚本地址」：不下载、不跑");
        else if (record?.error) parts.push(`没下载到：${record.error}`);
        else if (record?.fetchedAt) parts.push(`${Math.max(1, Math.round(record.bytes / 1024))} KB · 下载于${formatAge(record.fetchedAt, Date.now())}`);
        else parts.push("还没下载");
        if (run) parts.push(`跑了 ${run.runs} 次${run.failures > 0 ? ` · ${run.failures} 次失败` : ""}${run.timeouts > 0 ? ` · ${run.timeouts} 次超时` : ""}${run.stuck ? " · 卡住了" : ""}`);
        const ok = allowed.has(script.url) && record?.fetchedAt && !run?.stuck;
        return ui.row({
          key: `script:${script.id}`,
          symbol: ok ? "curlybraces" : "exclamationmark.triangle",
          title: script.name,
          subtitle: clip(`${parts.join(" · ")} · ${script.url}`, 240),
          ...(ok ? {} : { tint: "amber" as Tint }),
        });
      }),
    }),
  ];
  if (missing.length > 0) {
    children.push(
      ui.text({ key: "scripts-help", style: "footnote", text: `${missing.length} 个脚本的地址来自你导入的配置：Jarvis 只下载、只运行你亲手贴进设置的那些。复制下面这些，贴进 设置 · 扩展 ·「代理」·「规则集与脚本地址」。` }),
      ui.copy({ key: "scripts-copy", text: missing.join("\n"), label: "复制这些地址", variant: "chip" }),
    );
  }
  return ui.section({
    key: "rewrite-scripts",
    title: "脚本",
    trailing: `${view.scripts.length} 个`,
    actions: [{ id: "update-scripts", title: "重新下载", symbol: "arrow.clockwise", disabled: busy || missing.length === view.scripts.length, onPress: () => void session.updateScripts() }],
    children,
  });
}

/** 拦截日志（最新的在上）。 */
function logPanel(session: Session): UINode {
  const entries = session.interceptLog.slice(-maximumLogRows).reverse();
  const time = (at: number) => new Date(at).toTimeString().slice(0, 8);
  const lines = entries.map((entry) => {
    const who = entry.scriptID ?? entry.ruleID ?? entry.host ?? entry.source;
    return `${time(entry.at)} ${entry.level === "error" ? "✕" : entry.level === "warn" ? "!" : "·"} ${who} ${entry.message}`;
  });
  return ui.section({
    key: "rewrite-log",
    title: "拦截日志",
    trailing: session.interceptLogDropped > 0 ? `丢了 ${session.interceptLogDropped} 条` : `${session.interceptLog.length} 条`,
    actions: [{ id: "clear-log", title: "清空", symbol: "trash", disabled: session.interceptLog.length === 0, onPress: () => session.clearInterceptLog() }],
    children: [
      lines.length > 0
        ? ui.text({ key: "rewrite-log-lines", style: "mono", text: lines.join("\n"), selectable: true })
        : ui.text({ key: "rewrite-log-empty", style: "footnote", text: "脚本的 console.log、规则没改成、客户端不信任证书，都记在这里（只在窗口开着时收）。" }),
    ],
  });
}
