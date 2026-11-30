import type { FenceRenderer } from "../../markdown/fence";
import { containerAttrs, escapeHtml, renderErrorBlock } from "../../markdown/html";
import type { DiagramTools } from "../../markdown/tools";
import type { KrokiFailure } from "./client";
import type { KrokiCache } from "./resultCache";

export interface KrokiSettings {
	readonly enabled: boolean;
	readonly server: string | undefined;
	readonly timeoutMs: number | undefined;
	readonly languages: ReadonlyMap<string, string>;
	readonly darkMode: boolean;
}

export interface KrokiMessages {
	pending(): string;
	invalidServer(): string;
	invalidTimeout(): string;
	failure(failure: KrokiFailure, server: string): string;
	alt(type: string): string;
}

export function createKrokiRenderer(
	settings: (env: unknown) => KrokiSettings,
	cache: KrokiCache,
	messages: KrokiMessages,
	tools?: DiagramTools
): FenceRenderer {
	return block => {
		const current = settings(block.env);
		const type = current.languages.get(block.lang);
		if (!current.enabled || !type) return undefined;
		if (current.server === undefined || current.timeoutMs === undefined) {
			const message =
				current.server === undefined ? messages.invalidServer() : messages.invalidTimeout();
			return renderErrorBlock(block.token, message, block.source);
		}
		const result = cache.lookup(current.server, type, block.source);
		if (result === undefined) {
			return `<div${containerAttrs(block.token, "mtk-kroki mtk-kroki-pending")}>${escapeHtml(messages.pending())}</div>\n`;
		}
		if (result.kind === "error") {
			return renderErrorBlock(
				block.token,
				messages.failure(result.failure, current.server),
				block.source
			);
		}
		const menu = tools?.(result.diagram) ?? "";
		const kind = current.darkMode ? "mtk-kroki mtk-kroki-dark" : "mtk-kroki";
		const { src, width } = result.image;
		const size = width ? ` width="${width}"` : "";
		return `<div${containerAttrs(block.token, kind)} data-mtk-type="${escapeHtml(type)}">${menu}<img src="${src}" alt="${escapeHtml(messages.alt(type))}"${size}></div>\n`;
	};
}
