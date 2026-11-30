import type { FenceRenderer } from "../../markdown/fence";

export interface MermaidSettings {
	/** 内置(或 bierner)mermaid 扩展可用且仍处理 `mermaid` 语言。 */
	readonly builtinAvailable: boolean;
}

/**
 * 内置 Mermaid 可用时直接交还原有 fence。其余围栏统一走 Kroki 语言映射。
 */
export function createMermaidRenderer(
	settings: () => MermaidSettings,
	fallback?: FenceRenderer
): FenceRenderer {
	return block => {
		if (block.lang === "mermaid" && settings().builtinAvailable) return undefined;
		return fallback?.(block);
	};
}
