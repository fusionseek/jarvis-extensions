/**
 * `removeItem` 与 `deleteIssue`：把一条移出 Project、在 GitHub 上永久删除一条 Issue
 * （jarvis-mac `specs/20261104-225545-project-delete-derive-repos-ai-crash` P-6）。
 *
 * 宿主那边：「项目」的右键菜单、批量条、详情抽屉；**都先弹页内确认卡片**，用户点了才发到这里——引擎不再确认，也不做权限预检
 * （谁能删由 GitHub 判，没删成的宿主逐条写原因）。
 *
 * - `removeItem` = `deleteProjectV2Item`：Issue / PR 留在仓库里；草稿只存在于 Project 里，移出即删除。
 * - `deleteIssue` = 按仓库与编号认出节点 → `deleteIssue`。是 PR 时拒绝（GitHub 不许删 PR）；Project 里那一行随 Issue 一起消失。
 *
 * 两者都幂等（同 `addItem`）：条目早被移走、Issue 早被删，按成功交回——对用户这与「删成了」是同一个结果，报错只会让批量删除卡在重试上。
 * 「早就不在」必须是 GitHub 亲口说的 NOT_FOUND，并且再读一次确认；权限、限流这类错误照常抛出，GitHub 的原话留在 `message` 里，
 * 宿主把它改写成一句人话、原话附在后面。
 */
import type { CancelSignal, GitGraphQLError, ProjectDeleteIssueRequest, ProjectRemovedItem, ProjectRemoveItemRequest } from "@fusionseek/jarvis-extension-sdk";
import { jarvis } from "@fusionseek/jarvis-extension-sdk";
import { issueToDelete, mutations, projectItemPresence } from "./documents.js";
import { GitHubError, messageOf, mutate, query, throwIfCancelled } from "./graphql.js";
import { clamp, maxLength } from "./limits.js";
import type { Raw } from "./mapping.js";
import { splitRepository } from "./projects.js";

/** 校验过的 `removeItem` 入参。 */
export interface RemoveItemPlan {
  projectId: string;
  itemId: string;
}

/** 校验过的 `deleteIssue` 入参。 */
export interface DeleteIssuePlan {
  projectId: string;
  itemId: string;
  repository: string;
  owner: string;
  name: string;
  number: number;
}

/**
 * 在发任何请求之前把 `removeItem` 的入参校验一遍。
 * @param request 入参。
 * @returns 校验过的入参。
 * @throws 缺 Project 或条目 id 时一句人话。
 */
export function planRemoveItem(request: ProjectRemoveItemRequest): RemoveItemPlan {
  if (!request.projectId) throw new Error("缺少 projectId");
  if (!request.itemId) throw new Error("缺少要移出的条目 id");
  return { projectId: request.projectId, itemId: request.itemId };
}

/**
 * 在发任何请求之前把 `deleteIssue` 的入参校验一遍。
 * @param request 入参。
 * @returns 校验过的入参。
 * @throws 缺 Project / 条目 id / 要删的 Issue、仓库不是 `owner/name`、编号不是正整数时，一句人话。
 */
export function planDeleteIssue(request: ProjectDeleteIssueRequest): DeleteIssuePlan {
  if (!request.projectId) throw new Error("缺少 projectId");
  if (!request.itemId) throw new Error("缺少要删除的条目 id");
  const ref = request.contentRef;
  if (!ref || !ref.repository) throw new Error("缺少要删除的 Issue（contentRef）");
  const { owner, name } = splitRepository(ref.repository);
  const number = ref.number;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1) throw new Error("Issue 编号要是一个正整数");
  return { projectId: request.projectId, itemId: request.itemId, repository: ref.repository, owner, name, number };
}

/**
 * GitHub 是不是在说「这个东西不存在」：错误类型 `NOT_FOUND`，或没有类型、原话是「Could not resolve to …」。
 * 一条别的错误（权限、限流）混在里面就不算——那不是「早就不在」。
 * @param errors GraphQL 错误。
 * @returns 全是「不存在」时为真；没有错误时为假。
 */
export function onlyNotFound(errors: readonly GitGraphQLError[]): boolean {
  if (!errors.length) return false;
  return errors.every((error) => error.type === "NOT_FOUND" || (!error.type && /could not resolve to/i.test(error.message ?? "")));
}

/**
 * 把一条移出 Project。
 * @param request 入参：Project 与条目 id。
 * @param signal 取消信号：发出变更之前检查。
 * @returns 移出的那一条的条目 id（与请求相同）。
 * @throws 入参不对、GitHub 拒绝（权限、限流、Project 认不出）时一句人话，GitHub 的原话在里面；宿主的拒绝保留错误码。
 */
export async function removeItem(request: ProjectRemoveItemRequest, signal?: CancelSignal): Promise<ProjectRemovedItem> {
  const plan = planRemoveItem(request);
  throwIfCancelled(signal);
  const remove = mutations.deleteProjectV2Item;
  try {
    await mutate<{ deleteProjectV2Item: { deletedItemId?: string | null } | null }>(
      remove.document,
      { input: { projectId: plan.projectId, itemId: plan.itemId } },
      remove.title,
    );
  } catch (error) {
    if (!(error instanceof GitHubError) || !onlyNotFound(error.errors) || !(await itemAlreadyGone(plan))) throw error;
    jarvis.log.info("要移出的条目已经不在这个 Project 里，按成功交回", plan.itemId);
  }
  return { itemId: plan.itemId };
}

/**
 * `deleteProjectV2Item` 说 NOT_FOUND 之后再读一次：Project 认得出、条目认不出（或已经不在这个 Project）才算早被移走了。
 * 读失败、Project 都认不出时为假——调用方照常抛出 GitHub 原来那句。
 * @param plan 入参。
 * @returns 条目确实已经不在这个 Project 里时为真。
 */
async function itemAlreadyGone(plan: RemoveItemPlan): Promise<boolean> {
  try {
    const { data } = await query<{ project: Raw; item: Raw }>(projectItemPresence, { projectId: plan.projectId, itemId: plan.itemId }, "确认条目还在不在");
    if (data.project?.["id"] !== plan.projectId) return false;
    const item = data.item;
    if (!item) return true;
    const owner = (item["project"] ?? null) as Raw;
    return item["__typename"] === "ProjectV2Item" && typeof owner?.["id"] === "string" && owner["id"] !== plan.projectId;
  } catch (error) {
    jarvis.log.warn("确认条目还在不在时失败，照常报 GitHub 原来那句", messageOf(error));
    return false;
  }
}

/** 认出的那一条：Issue（带节点 id）、PR，或早就不在了。 */
type DeleteTarget = { kind: "issue"; id: string } | { kind: "pullRequest" } | { kind: "gone" };

/**
 * 按仓库与编号认出要删的那一条。
 * @param plan 入参。
 * @returns Issue / PR / 早就不在。
 * @throws 仓库认不出（不存在，或 token 看不到它）、GitHub 报的不是 NOT_FOUND 时一句人话。
 */
async function resolveTarget(plan: DeleteIssuePlan): Promise<DeleteTarget> {
  const { data, errors } = await query<{ repository: Raw }>(issueToDelete, { owner: plan.owner, name: plan.name, number: plan.number }, "读要删除的 Issue");
  const repository = data.repository;
  // 仓库认不出时不当作「早被删了」：看不到的私有仓库与删掉的仓库长得一样，而前者里的 Issue 还在。
  if (!repository) throw new GitHubError(`找不到仓库 ${plan.repository}（不存在，或 token 看不到它）`, errors);
  const node = (repository["issueOrPullRequest"] ?? null) as Raw;
  if (!node) {
    if (errors.length && !onlyNotFound(errors)) {
      const first = errors[0]!;
      throw new GitHubError(`读要删除的 Issue 失败：${clamp(first.message || first.type || "GitHub 返回了错误", maxLength.summary)}`, errors);
    }
    return { kind: "gone" };
  }
  if (node["__typename"] === "PullRequest") return { kind: "pullRequest" };
  const id = node["id"];
  if (node["__typename"] !== "Issue" || typeof id !== "string" || !id) {
    throw new GitHubError(`${plan.repository}#${plan.number} 认不出是 Issue 还是 PR，没有删除`, errors);
  }
  return { kind: "issue", id };
}

/**
 * 在 GitHub 上永久删除一条 Issue。
 * @param request 入参：Project、条目 id、要删的 Issue（`owner/name` + 编号）。
 * @param signal 取消信号：发出删除之前检查。
 * @returns 那一条的条目 id（与请求相同）。
 * @throws 入参不对、是 PR（「PR 不能删除」）、仓库认不出、GitHub 拒绝（例如不是仓库管理员）时一句人话，GitHub 的原话在里面；宿主的拒绝保留错误码。
 */
export async function deleteIssue(request: ProjectDeleteIssueRequest, signal?: CancelSignal): Promise<ProjectRemovedItem> {
  const plan = planDeleteIssue(request);
  throwIfCancelled(signal);

  const target = await resolveTarget(plan);
  if (target.kind === "pullRequest") {
    throw new GitHubError(`${plan.repository}#${plan.number} 是 Pull Request：PR 不能删除，只能关闭`, []);
  }
  if (target.kind === "gone") {
    jarvis.log.info("要删除的 Issue 已经不存在，按成功交回", `${plan.repository}#${plan.number}`);
    return { itemId: plan.itemId };
  }
  throwIfCancelled(signal);

  const remove = mutations.deleteIssue;
  try {
    await mutate<{ deleteIssue: { clientMutationId?: string | null } | null }>(remove.document, { input: { issueId: target.id } }, remove.title);
  } catch (error) {
    if (!(error instanceof GitHubError)) throw error;
    // 认出来到删之间被别人删了：再认一次，确实不在才按成功。
    if (onlyNotFound(error.errors) && (await resolveTarget(plan).catch(() => null))?.kind === "gone") {
      jarvis.log.info("要删除的 Issue 刚被删掉，按成功交回", `${plan.repository}#${plan.number}`);
      return { itemId: plan.itemId };
    }
    throw withOriginalWords(error, remove.title);
  }
  return { itemId: plan.itemId };
}

/**
 * 删除被拒时保住 GitHub 的原话：通用的 `describeErrors` 把 `INSUFFICIENT_SCOPES` 说成「缺 Projects 权限」，
 * 而删 Issue 要的是仓库权限——这里换回原话，让宿主自己改写。其余错误原样交回（原话本来就在里面）。
 * @param error `mutate` 抛出的错误。
 * @param title 这一步叫什么。
 * @returns 要抛出的错误。
 */
function withOriginalWords(error: GitHubError, title: string): GitHubError {
  const scopes = error.errors.find((entry) => entry.type === "INSUFFICIENT_SCOPES");
  if (!scopes) return error;
  return new GitHubError(`GitHub 拒绝了「${title}」：${clamp(scopes.message || scopes.type || "INSUFFICIENT_SCOPES", maxLength.summary)}`, error.errors);
}
