import type { MarkdownIt, StateCore, Token } from "markdown-it";
import { escapeHtml } from "../../markdown/html";

export const TASK_TOKEN = "markdown_toolkit_task";
const MARKER = /^\[([ xX])\](?=[ \t\n]|$)/;

export type TaskMeta = {
	readonly checked: boolean;
	readonly marker: string;
	readonly line: number;
	/** 标记中待替换字符的 UTF-16 列号, 无法确认时为 -1。 */
	readonly column: number;
};

function isTaskMeta(value: unknown): value is TaskMeta {
	const meta = value as Partial<TaskMeta> | null;
	return (
		typeof meta?.checked === "boolean" &&
		typeof meta.marker === "string" &&
		typeof meta.line === "number" &&
		typeof meta.column === "number"
	);
}

export interface TaskRenderOptions {
	readonly enabled: boolean;
	link(env: unknown, meta: TaskMeta): string | undefined;
}

export function taskListRule(state: StateCore): void {
	let lines: string[] | undefined;
	const tokens = state.tokens;
	const lists: Token[] = [];
	const markedLists = new Set<Token>();
	for (let index = 0; index < tokens.length; index++) {
		const inline = tokens[index];
		if (inline?.type === "bullet_list_open" || inline?.type === "ordered_list_open") {
			lists.push(inline);
		} else if (inline?.type === "bullet_list_close" || inline?.type === "ordered_list_close") {
			lists.pop();
		}
		const item = tokens[index - 2];
		if (
			inline?.type !== "inline" ||
			tokens[index - 1]?.type !== "paragraph_open" ||
			item?.type !== "list_item_open"
		)
			continue;
		const match = MARKER.exec(inline.content);
		if (!match) continue;

		const line = inline.map?.[0] ?? -1;
		const text = (lines ??= state.src.split("\n"))[line]?.trimEnd() ?? "";
		const firstLine = inline.content.split("\n", 1)[0]?.trimEnd() ?? "";
		const meta: TaskMeta = {
			checked: match[1] !== " ",
			marker: match[0],
			line,
			column: text.endsWith(firstLine) ? text.length - firstLine.length + 1 : -1,
		};
		inline.content = inline.content.slice(match[0].length).replace(/^[ \t]/, "");
		inline.meta = { ...inline.meta, [TASK_TOKEN]: meta };
		item.attrJoin("class", "task-list-item");
		const list = lists.at(-1);
		if (list && !markedLists.has(list)) {
			list.attrJoin("class", "contains-task-list");
			markedLists.add(list);
		}
	}
}

export function taskAt(
	tokens: readonly Token[],
	line: number,
	column: number
): TaskMeta | undefined {
	for (const token of tokens) {
		const task: unknown = token.meta?.[TASK_TOKEN];
		if (isTaskMeta(task) && task.line === line && task.column === column) return task;
	}
}

export function renderTask(meta: TaskMeta, env: unknown, options: TaskRenderOptions): string {
	if (!options.enabled) return `${escapeHtml(meta.marker)} `;
	const checked = meta.checked ? " checked" : "";
	const href = options.link(env, meta);
	if (href === undefined) {
		return `<input type="checkbox" class="task-list-item-checkbox" disabled${checked}> `;
	}
	return (
		`<a class="mtk-task-toggle" href="${escapeHtml(href)}">` +
		`<input type="checkbox" class="task-list-item-checkbox" tabindex="-1"${checked}></a> `
	);
}

export function installTaskList(md: MarkdownIt, options: () => TaskRenderOptions): void {
	md.core.ruler.before("inline", TASK_TOKEN, taskListRule);
	md.core.ruler.after("inline", TASK_TOKEN + "_render", state => {
		for (const token of state.tokens) {
			const meta: unknown = token.meta?.[TASK_TOKEN];
			if (!isTaskMeta(meta)) continue;
			const task = new state.Token(TASK_TOKEN, "input", 0);
			task.meta = meta;
			token.children?.unshift(task);
		}
	});
	md.renderer.rules[TASK_TOKEN] = (tokens, idx, _options, env) => {
		const meta: unknown = tokens[idx]?.meta;
		return isTaskMeta(meta) ? renderTask(meta, env, options()) : "";
	};
}
