import { describe, expect, it } from "vitest";
import { parseToggleQuery, toggleToken } from "../src/features/taskList/line";
import { type TaskRenderOptions, installTaskList, taskAt } from "../src/features/taskList/rule";
import { createPreviewMd } from "./markdown-helpers";

const linking: TaskRenderOptions = {
	enabled: true,
	link: (env, meta) =>
		(env as { doc?: string }).doc
			? `vscode://ext/toggle-task?line=${meta.line}&checked=${meta.checked ? 1 : 0}`
			: undefined,
};

function render(
	markdown: string,
	options: TaskRenderOptions = linking,
	env: Record<string, unknown> = { doc: "file:///a.md" }
): string {
	const { md, finish } = createPreviewMd();
	installTaskList(md, () => options);
	return finish().render(markdown, env);
}

describe("任务列表渲染", () => {
	it("识别各种列表符号与勾选状态", () => {
		const html = render("- [ ] todo\n* [x] done\n1. [X] upper\n");
		expect(html.match(/class="task-list-item-checkbox"/g)).toHaveLength(3);
		expect(html).toContain('href="vscode://ext/toggle-task?line=0&amp;checked=0"');
		expect(html).toContain('href="vscode://ext/toggle-task?line=1&amp;checked=1"');
		expect(html).toContain('href="vscode://ext/toggle-task?line=2&amp;checked=1"');
		expect(html).not.toMatch(/\[[ xX]\]/);
	});

	it("li 与所在列表带 GitHub 的 class, 列表 class 不重复", () => {
		const html = render("- [ ] a\n- [ ] b\n");
		expect(html).toMatch(/<ul class="contains-task-list code-line" data-line="0">/);
		expect(html.match(/contains-task-list/g)).toHaveLength(1);
		expect(html.match(/<li class="task-list-item code-line"/g)).toHaveLength(2);
	});

	it("嵌套列表与引用内的列表同样识别", () => {
		const html = render("- [ ] a\n  - [x] nested\n\n> 1. [ ] quoted\n");
		expect(html).toContain("line=1&amp;checked=1");
		expect(html).toContain("line=3&amp;checked=0");
	});

	it.each([
		"- [ ]a",
		"- [x]**bold**",
		"- text [ ] later",
		"- [] empty",
		"[ ] not a list",
		"- [y] other",
	])("不识别: %s", source => {
		expect(render(`${source}\n`)).not.toContain("task-list-item-checkbox");
	});

	it("关闭功能时原样输出标记", () => {
		const html = render("- [X] done\n", { enabled: false, link: () => undefined });
		expect(html).toMatch(/<li class="task-list-item code-line" data-line="0">\[X\] done<\/li>/);
	});

	it("无法回写时输出 disabled 勾选框", () => {
		const html = render("- [x] done\n", linking, {});
		expect(html).toContain(
			'<input type="checkbox" class="task-list-item-checkbox" disabled checked> done'
		);
		expect(html).not.toContain("<a ");
	});

	it("重复渲染同一批 token 输出一致", () => {
		const { md, finish } = createPreviewMd();
		installTaskList(md, () => linking);
		finish();
		const tokens = md.parse("- [ ] a\n- [x] b\n", {});
		const env = { doc: "file:///a.md" };
		expect(md.renderer.render(tokens, md.options, env)).toBe(
			md.renderer.render(tokens, md.options, env)
		);
	});
});

describe("源码回写", () => {
	it("续行和引用定位到任务标记里的实际字符", () => {
		const { md, finish } = createPreviewMd();
		installTaskList(md, () => linking);
		finish();
		const source = "> 3) task parent\n\n>    -\n>      [X] nested \n";
		const tokens = md.parse(source, {});
		expect(taskAt(tokens, 3, 8)).toMatchObject({ line: 3, column: 8, checked: true });
		expect(taskAt(tokens, 2, 8)).toBeUndefined();
		expect(md.renderer.render(tokens, md.options, { doc: "file:///a.md" })).toContain(
			"line=3&amp;checked=1"
		);
		expect(taskAt(md.parse("```\n- [ ] example\n```", {}), 1, 3)).toBeUndefined();
	});

	it("结构化查询保留文档 URI 内的百分号与 Unicode 编码", () => {
		const target = {
			doc: "file:///a%20b/%E4%B8%AD%25%23.md",
			version: 1,
			line: 4,
			column: 3,
			checked: true,
		};
		const request = { ...target, token: toggleToken("secret-1", target) };
		const transportedQuery = decodeURIComponent(encodeURIComponent(JSON.stringify(request)));
		expect(parseToggleQuery(transportedQuery)).toEqual(request);
		expect(parseToggleQuery(JSON.stringify({ ...request, column: -1 }))).toBeUndefined();
		expect(parseToggleQuery(JSON.stringify({ ...request, version: 1.5 }))).toBeUndefined();
		expect(parseToggleQuery(JSON.stringify({ ...request, token: "bad" }))).toBeUndefined();
	});

	it("勾选凭据绑定文档版本、标记位置、状态和当前文档实例", () => {
		const target = { doc: "file:///a.md", version: 1, line: 3, column: 4, checked: false };
		const token = toggleToken("secret-1", target);
		expect(token).toBe(toggleToken("secret-1", target));
		expect(token).not.toBe(toggleToken("secret-1", { ...target, version: 2 }));
		expect(token).not.toBe(toggleToken("secret-1", { ...target, column: 5 }));
		expect(token).not.toBe(toggleToken("secret-1", { ...target, checked: true }));
		expect(token).not.toBe(toggleToken("secret-2", target));
	});
});
