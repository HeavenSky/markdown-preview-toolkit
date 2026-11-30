import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type FetchLike,
	MAX_TIMEOUT_MS,
	requestKroki,
	validTimeout,
} from "../src/features/kroki/client";
import {
	normalizeServer,
	resolveKrokiLanguages,
	resolveServer,
} from "../src/features/kroki/languages";
import { type KrokiSettings, createKrokiRenderer } from "../src/features/kroki/render";
import { type CachedResult, KrokiCache, cacheKey } from "../src/features/kroki/resultCache";
import { prepareKrokiSvg } from "../src/features/kroki/svg";
import { createMermaidRenderer } from "../src/features/mermaid/render";
import { installFenceRouter } from "../src/markdown/fence";
import { createPreviewMd } from "./markdown-helpers";

const SERVER = "https://diagram.example";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 42 10"><text>ok</text></svg>';
const IMG = prepareKrokiSvg(SVG)!;
const resultFor = (id: string, type = "d2"): CachedResult => ({
	kind: "svg",
	image: IMG,
	diagram: { id, type, svg: SVG },
});

describe("Kroki 设置", () => {
	it("映射别名与 Mermaid 默认回退，保留显式禁用", () => {
		const defaults = resolveKrokiLanguages(undefined);
		expect(defaults.get("puml")).toBe("plantuml");
		expect(defaults.get("dot")).toBe("graphviz");
		expect(defaults.get("mermaid")).toBe("mermaid");
		expect(defaults.has("math")).toBe(false);
		const languages = resolveKrokiLanguages({
			UML: " PlantUML ",
			mermaid: "",
			d2: 42,
			dot: "",
		});
		expect(languages.get("uml")).toBe("plantuml");
		expect(languages.has("dot")).toBe(false);
		expect(languages.has("mermaid")).toBe(false);
		expect(languages.get("d2")).toBe("d2");
	});

	it("只读取用户批准的端点和扩展默认端点", () => {
		const settings = {
			globalValue: "http://localhost:8000/proxy/",
			defaultValue: SERVER,
			workspaceValue: "https://workspace.example",
		};
		expect(resolveServer(settings)).toBe("http://localhost:8000/proxy");
		expect(resolveServer({ defaultValue: SERVER })).toBe(SERVER);
		expect(resolveServer({ ...settings, globalValue: undefined })).toBeUndefined();
		expect(resolveServer({ defaultValue: SERVER, workspaceFolderValue: SERVER + "/" })).toBe(
			SERVER
		);
		expect(resolveServer({ ...settings, globalValue: "invalid" })).toBeUndefined();
	});

	it.each([
		"ftp://diagram.example",
		"diagram.example",
		SERVER + "/?",
		SERVER + "/#",
		SERVER + "/?x=1",
	])("拒绝不支持的地址 %s", value => {
		expect(normalizeServer(value)).toBeUndefined();
	});

	it("接受清单支持范围内的整数毫秒数", () => {
		expect(validTimeout(1_000)).toBe(true);
		expect(validTimeout(MAX_TIMEOUT_MS)).toBe(true);
		expect(validTimeout(1_000.5)).toBe(false);
		expect(validTimeout(999)).toBe(false);
		expect(validTimeout(MAX_TIMEOUT_MS + 1)).toBe(false);
	});
});

describe("Kroki 请求", () => {
	it("POST 到结构化端点并传递图类型设置", async () => {
		const fetchImpl = vi.fn<FetchLike>(async () => new Response(SVG));
		expect(
			await requestKroki(fetchImpl, SERVER + "/proxy", "d2", "a -> b", 5_000, { pad: "20" })
		).toEqual({ kind: "svg", svg: SVG });
		expect(fetchImpl).toHaveBeenCalledWith(
			SERVER + "/proxy/d2/svg",
			expect.objectContaining({
				method: "POST",
				body: "a -> b",
				redirect: "manual",
				headers: expect.objectContaining({ "Kroki-Diagram-Options-pad": "20" }),
			})
		);
	});

	it("拒绝跨源重定向并且只调用一次请求入口", async () => {
		const fetchImpl = vi.fn<FetchLike>(
			async () =>
				new Response(null, {
					status: 307,
					headers: { location: "https://other.example/render" },
				})
		);
		expect(await requestKroki(fetchImpl, SERVER, "d2", "a", 5_000)).toEqual({
			kind: "error",
			failure: { reason: "redirect" },
		});
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it("支持同源保留方法的重定向，限制循环次数", async () => {
		const redirect = () =>
			new Response(null, { status: 308, headers: { location: "/render" } });
		const fetchImpl = vi
			.fn<FetchLike>(async () => new Response(SVG))
			.mockImplementationOnce(async () => redirect());
		expect(await requestKroki(fetchImpl, SERVER, "d2", "a", 5_000)).toEqual({
			kind: "svg",
			svg: SVG,
		});
		expect(fetchImpl).toHaveBeenLastCalledWith(
			SERVER + "/render",
			expect.objectContaining({ method: "POST", body: "a" })
		);
		const loop = vi.fn<FetchLike>(async () => redirect());
		expect(await requestKroki(loop, SERVER, "d2", "a", 5_000)).toEqual({
			kind: "error",
			failure: { reason: "redirect" },
		});
		expect(loop).toHaveBeenCalledTimes(4);
	});

	it("按流式字节数限制读取并取消超限响应", async () => {
		const cancel = vi.fn();
		const chunk = new Uint8Array(1024 * 1024);
		const stream = new ReadableStream({
			pull: controller => controller.enqueue(chunk),
			cancel,
		});
		const fetchImpl: FetchLike = async () => new Response(stream);
		expect(await requestKroki(fetchImpl, SERVER, "d2", "a", 5_000)).toEqual({
			kind: "error",
			failure: { reason: "too-large" },
		});
		expect(cancel).toHaveBeenCalledOnce();
	});

	it("分别报告 HTTP、超时和网络错误", async () => {
		const http: FetchLike = async () => new Response(" Syntax error \n", { status: 400 });
		expect(await requestKroki(http, SERVER, "d2", "a", 5_000)).toEqual({
			kind: "error",
			failure: { reason: "http", status: 400, detail: "Syntax error" },
		});
		const timeout: FetchLike = async () => {
			throw new DOMException("timeout", "TimeoutError");
		};
		expect(await requestKroki(timeout, SERVER, "d2", "a", 1_000)).toEqual({
			kind: "error",
			failure: { reason: "timeout", timeoutMs: 1_000 },
		});
		const network: FetchLike = async () => {
			throw new TypeError("fetch failed");
		};
		expect(await requestKroki(network, SERVER, "d2", "a", 1_000)).toEqual({
			kind: "error",
			failure: { reason: "network" },
		});
	});
});

describe("Kroki 缓存", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it("完整键包含服务器、图类型和原文", () => {
		expect(cacheKey(SERVER, "d2", "a")).toMatch(/^[a-f0-9]{64}$/);
		expect(cacheKey(SERVER, "d2", "a")).not.toBe(cacheKey(SERVER, "mermaid", "a"));
		expect(cacheKey(SERVER, "d2", "a")).not.toBe(cacheKey("other", "d2", "a"));
	});

	it("限制并发、合并重复请求，清空时取消在途和队列", async () => {
		const signals: AbortSignal[] = [];
		const request = vi.fn(
			(_server: string, _type: string, _source: string, signal: AbortSignal) =>
				new Promise<CachedResult>(resolve => {
					signals.push(signal);
					signal.addEventListener(
						"abort",
						() => resolve({ kind: "error", failure: { reason: "network" } }),
						{ once: true }
					);
				})
		);
		const onUpdate = vi.fn();
		const cache = new KrokiCache({ request, onUpdate });
		for (let n = 0; n < 10; n++) cache.lookup(SERVER, "d2", String(n));
		cache.lookup(SERVER, "d2", "0");
		expect(request).toHaveBeenCalledTimes(4);
		cache.clear();
		expect(signals.every(signal => signal.aborted)).toBe(true);
		await vi.advanceTimersByTimeAsync(1000);
		expect(request).toHaveBeenCalledTimes(4);
		expect(onUpdate).not.toHaveBeenCalled();
	});

	it("释放预览当前帧移除的请求，保留其他预览仍使用的请求", async () => {
		const signals = new Map<string, AbortSignal>();
		const request = (_server: string, _type: string, source: string, signal: AbortSignal) =>
			new Promise<CachedResult>(resolve => {
				signals.set(source, signal);
				signal.addEventListener(
					"abort",
					() => resolve({ kind: "error", failure: { reason: "network" } }),
					{ once: true }
				);
			});
		const cache = new KrokiCache({ request, onUpdate: vi.fn() });
		const first = {};
		const second = {};
		cache.withPreview(first, () => {
			cache.lookup(SERVER, "d2", "shared");
			cache.lookup(SERVER, "d2", "removed");
		});
		cache.withPreview(second, () => cache.lookup(SERVER, "d2", "shared"));
		cache.withPreview(first, () => "");
		expect(signals.get("removed")?.aborted).toBe(true);
		expect(signals.get("shared")?.aborted).toBe(false);
		cache.withPreview(second, () => "");
		expect(signals.get("shared")?.aborted).toBe(true);
	});

	it("单个预览的 320 张图跨刷新可取回菜单，移除后释放访问", async () => {
		const request = vi.fn(async (_server, _type, _source, _signal, id) => resultFor(id));
		const onUpdate = vi.fn();
		const cache = new KrokiCache({ request, onUpdate });
		const owner = {};
		const keys = Array.from({ length: 320 }, (_, i) => String(i));
		cache.withPreview(owner, () => keys.forEach(key => cache.lookup(SERVER, "d2", key)));
		await vi.advanceTimersByTimeAsync(300);
		expect(onUpdate).toHaveBeenCalledOnce();
		cache.withPreview(owner, () =>
			keys.forEach(key => {
				expect(cache.lookup(SERVER, "d2", key)?.kind).toBe("svg");
				expect(cache.source(cacheKey(SERVER, "d2", key))?.svg).toBe(SVG);
			})
		);
		expect(request).toHaveBeenCalledTimes(320);
		cache.withPreview(owner, () => "");
		expect(cache.source(cacheKey(SERVER, "d2", "0"))).toBeUndefined();
	});

	it("超出活跃条目上限会稳定报错，释放后可恢复", async () => {
		const owner = {};
		const request = vi.fn(async (_server, _type, _source, _signal, id) => resultFor(id));
		const cache = new KrokiCache({ request, onUpdate: vi.fn() });
		cache.withPreview(owner, () => {
			for (let n = 0; n < 1024; n++) cache.lookup(SERVER, "d2", String(n));
			expect(cache.lookup(SERVER, "d2", "full")).toEqual({
				kind: "error",
				failure: { reason: "capacity" },
			});
		});
		cache.withPreview(owner, () => "");
		expect(cache.withPreview(owner, () => cache.lookup(SERVER, "d2", "full"))).toBeUndefined();
		await vi.advanceTimersByTimeAsync(0);
		expect(cache.withPreview(owner, () => cache.lookup(SERVER, "d2", "full"))?.kind).toBe(
			"svg"
		);
	});

	it("限流、网络故障等暂时错误到期后重试，拒绝的图源保留失败结果", async () => {
		let now = 0;
		const request = vi.fn(async (_server, _type, source, _signal, id): Promise<CachedResult> =>
			source === "syntax" || now === 0
				? {
						kind: "error",
						failure: {
							reason: "http",
							status: source === "syntax" ? 400 : 503,
							detail: "",
						},
					}
				: resultFor(id)
		);
		const cache = new KrokiCache({ request, onUpdate: vi.fn(), now: () => now });
		cache.lookup(SERVER, "d2", "retry");
		cache.lookup(SERVER, "d2", "syntax");
		await vi.advanceTimersByTimeAsync(0);
		expect(cache.lookup(SERVER, "d2", "retry")?.kind).toBe("error");
		now = 30_001;
		expect(cache.lookup(SERVER, "d2", "retry")).toBeUndefined();
		expect(cache.lookup(SERVER, "d2", "syntax")?.kind).toBe("error");
		await vi.advanceTimersByTimeAsync(0);
		expect(cache.lookup(SERVER, "d2", "retry")?.kind).toBe("svg");
		expect(request).toHaveBeenCalledTimes(3);
	});

	it("活跃结果占满字节预算时保留已显示的图，释放后可加载另一张图", async () => {
		const request = vi.fn(
			async (_server, type, _source, _signal, id): Promise<CachedResult> => ({
				kind: "svg",
				image: { src: "a".repeat(17 * 1024 * 1024) },
				diagram: { id, type, svg: SVG },
			})
		);
		const cache = new KrokiCache({ request, onUpdate: vi.fn() });
		const first = {};
		const second = {};
		cache.withPreview(first, () => cache.lookup(SERVER, "d2", "first"));
		cache.withPreview(second, () => cache.lookup(SERVER, "d2", "second"));
		await vi.advanceTimersByTimeAsync(0);
		expect(cache.source(cacheKey(SERVER, "d2", "first"))?.svg).toBe(SVG);
		expect(cache.withPreview(second, () => cache.lookup(SERVER, "d2", "second"))).toEqual({
			kind: "error",
			failure: { reason: "capacity" },
		});
		cache.withPreview(first, () => "");
		expect(
			cache.withPreview(second, () => cache.lookup(SERVER, "d2", "second"))
		).toBeUndefined();
		await vi.advanceTimersByTimeAsync(0);
		expect(cache.source(cacheKey(SERVER, "d2", "second"))?.svg).toBe(SVG);
	});
});

describe("Kroki 渲染入口", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	function setup(settings: Partial<KrokiSettings> = {}, builtinAvailable = false) {
		const request = vi.fn(async (_server, type, _source, _signal, id) => resultFor(id, type));
		const cache = new KrokiCache({ request, onUpdate: vi.fn() });
		const current: KrokiSettings = {
			enabled: true,
			server: SERVER,
			timeoutMs: 15_000,
			darkMode: false,
			languages: resolveKrokiLanguages({ mm: "mermaid" }),
			...settings,
		};
		const tools = vi.fn(() => '<details class="menu"></details>');
		const { md, finish } = createPreviewMd();
		installFenceRouter(md, [
			createMermaidRenderer(
				() => ({ builtinAvailable }),
				createKrokiRenderer(
					() => current,
					cache,
					{
						pending: () => "Rendering…",
						invalidServer: () => "Invalid server",
						invalidTimeout: () => "Invalid timeout",
						failure: () => "Failed <test>",
						alt: type => `${type} diagram`,
					},
					tools
				)
			),
		]);
		return { md: finish(), request, tools };
	}

	const fence = (lang: string) => ["```" + lang, "pie", "```", ""].join("\n");

	it("内置可用时跳过 Mermaid 映射，显式禁用时跳过回退", () => {
		const builtin = setup({ languages: resolveKrokiLanguages({ mermaid: "d2" }) }, true);
		expect(builtin.md.render(fence("mermaid"))).toContain("language-mermaid");
		expect(builtin.request).not.toHaveBeenCalled();
		const disabled = setup({ languages: resolveKrokiLanguages({ mermaid: "" }) });
		expect(disabled.md.render(fence("mermaid"))).toContain("language-mermaid");
		expect(disabled.request).not.toHaveBeenCalled();
	});

	it("别名和 Mermaid 回退走同一缓存，显示隔离图片并导出原始 SVG", async () => {
		const { md, request, tools } = setup({ darkMode: true });
		const source = fence("mermaid") + "\n" + fence("mm");
		expect(md.render(source)).toContain("mtk-kroki-pending");
		await vi.advanceTimersByTimeAsync(0);
		const html = md.render(source);
		expect(html.match(/<img src="data:image\/svg\+xml;base64,/g)).toHaveLength(2);
		expect(html).toContain('alt="mermaid diagram" width="42"');
		expect(html).toContain("mtk-kroki-dark");
		expect(html).not.toContain("<svg");
		expect(tools).toHaveBeenCalledWith({
			id: cacheKey(SERVER, "mermaid", "pie\n"),
			type: "mermaid",
			svg: SVG,
		});
		expect(request).toHaveBeenCalledOnce();
	});

	it("配置非法时明确提示并禁止发请求", () => {
		const server = setup({ server: undefined });
		const timeout = setup({ timeoutMs: undefined });
		expect(server.md.render(fence("d2"))).toContain("Invalid server");
		expect(timeout.md.render(fence("d2"))).toContain("Invalid timeout");
		expect(server.request).not.toHaveBeenCalled();
		expect(timeout.request).not.toHaveBeenCalled();
	});
});
