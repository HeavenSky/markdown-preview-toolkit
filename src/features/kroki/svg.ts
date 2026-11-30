import { SaxesParser } from "saxes";

const SVG_NS = "http://www.w3.org/2000/svg";
const MONO = /mono|courier|consol|fixed|code/i;
const GENERIC_FONT =
	/^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|-apple-system)$/i;

export interface PreparedKrokiSvg {
	readonly src: string;
	readonly width?: number;
}

export interface SvgFonts {
	readonly text: string;
	readonly mono: string;
}

function fontList(value: string, fallback: string): string {
	if (typeof value !== "string") return fallback;
	const family = value.split(",").map(part => part.trim().replace(/^(['"])(.*)\1$/, "$2"));
	const valid = family.filter(name => /^[\p{L}\p{N}_ -]+$/u.test(name));
	return [...valid.map(name => (GENERIC_FONT.test(name) ? name : `"${name}"`)), fallback].join(
		", "
	);
}

function positiveLength(value?: string): number | undefined {
	if (value === undefined || !/^(?:\d+\.?\d*|\.\d+)(?:px)?$/.test(value)) return undefined;
	const length = Number.parseFloat(value);
	return Number.isFinite(length) && length > 0 ? length : undefined;
}

/** Saxes 校验 XML 边界，Chromium 把结果加载到隔离的图片文档中。 */
export function prepareKrokiSvg(
	source: string,
	fonts: SvgFonts = { text: "", mono: "" }
): PreparedKrokiSvg | undefined {
	let root: { end: number; tag: string; extra: string; width?: number } | undefined;
	let depth = 0;
	let rootClose = 0;
	let styleDepth = 0;
	let styleText = "";
	const monospaceSelectors = new Set<string>();
	const parser = new SaxesParser({ xmlns: true });
	parser.on("error", error => {
		throw error;
	});
	parser.on("opentag", tag => {
		depth++;
		if (depth === 1) {
			if (tag.local !== "svg" || ((tag.uri || tag.attributes.xmlns) && tag.uri !== SVG_NS))
				throw new Error("Expected an SVG document");
			const width = positiveLength(tag.attributes.width?.value);
			const height = positiveLength(tag.attributes.height?.value);
			const viewBox = tag.attributes.viewBox?.value;
			const size = viewBox
				?.trim()
				.split(/[\s,]+/)
				.map(Number);
			const intrinsicWidth = size?.length === 4 ? positiveLength(String(size[2])) : undefined;
			const namespace = tag.uri ? "" : ` xmlns="${SVG_NS}"`;
			const viewport = !viewBox && width && height ? ` viewBox="0 0 ${width} ${height}"` : "";
			root = {
				end: parser.position - (tag.isSelfClosing ? 2 : 1),
				tag: tag.name,
				extra: namespace + viewport,
				width: width ?? intrinsicWidth,
			};
			if (tag.isSelfClosing) rootClose = parser.position;
		}
		if (tag.local === "style") {
			styleDepth = depth;
			styleText = "";
		}
	});
	const captureStyle = (text: string) => {
		if (styleDepth && styleDepth === depth) styleText += text;
	};
	parser.on("text", captureStyle);
	parser.on("cdata", captureStyle);
	parser.on("closetag", tag => {
		if (depth === styleDepth) {
			for (const [, selector, declarations] of styleText.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
				const family = declarations?.match(/font-family\s*:\s*([^;}]+)/i)?.[1];
				if (family && MONO.test(family) && selector?.trim())
					monospaceSelectors.add(selector.trim());
			}
			styleDepth = 0;
		}
		if (depth === 1 && !tag.isSelfClosing)
			rootClose = source.lastIndexOf("</", parser.position);
		depth--;
	});
	try {
		parser.write(source).close();
	} catch {
		return undefined;
	}
	if (!root || !rootClose) return undefined;

	const text = fontList(fonts.text, "sans-serif");
	const mono = fontList(fonts.mono, "monospace");
	const byAttribute = ["mono", "courier", "consol", "fixed", "code"].flatMap(hint => [
		`[font-family*="${hint}" i]`,
		`[font-family*="${hint}" i] text`,
		`[style*="${hint}" i]`,
		`[style*="${hint}" i] text`,
	]);
	const selectors = [...monospaceSelectors, ...byAttribute].join(", ");
	const css = `text,tspan{font-family:${text}!important}${selectors}{font-family:${mono}!important}rect.backdrop{display:none}`;
	const style = `<style xmlns="${SVG_NS}">${css.replace(/[<&>]/g, char => ({ "<": "&lt;", "&": "&amp;", ">": "&gt;" })[char]!)}</style>`;
	const empty = source.slice(root.end, root.end + 2) === "/>";
	const display =
		source.slice(0, root.end) +
		root.extra +
		">" +
		(empty
			? style + `</${root.tag}>` + source.slice(rootClose)
			: source.slice(root.end + 1, rootClose) + style + source.slice(rootClose));
	return {
		src: `data:image/svg+xml;base64,${Buffer.from(display).toString("base64")}`,
		width: root.width,
	};
}
