import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { prepareKrokiSvg } from "../src/features/kroki/svg";

function decode(src: string): string {
	return Buffer.from(src.slice(src.indexOf(",") + 1), "base64").toString("utf8");
}

describe("Kroki 隔离 SVG 图片", () => {
	it.each(["graphviz", "plantuml", "d2", "svgbob"])("保留 %s 的合法 SVG 和字体处理", type => {
		const svg = readFileSync(new URL(`./fixtures/kroki/${type}.svg`, import.meta.url), "utf8");
		const image = prepareKrokiSvg(svg, { text: "'Preview Font'", mono: "'Editor Mono'" })!;
		expect(image.src).toMatch(/^data:image\/svg\+xml;base64,/);
		const display = decode(image.src);
		expect(display).toContain('font-family:"Preview Font", sans-serif!important');
		expect(display).toContain('font-family:"Editor Mono", monospace!important');
		expect(image.width).toBeGreaterThan(0);
		if (type === "plantuml") expect(display).toContain("textLength=");
		if (type === "svgbob") expect(display).toContain(".svgbob text");
	});

	it("保留使用单双引号和 url 引号的内部引用", () => {
		const svg = `<svg width='20' height="10"><defs><linearGradient id='grad'/></defs><rect fill="url('#grad')"/><use href='#grad'/></svg>`;
		const image = prepareKrokiSvg(svg)!;
		expect(image.width).toBe(20);
		expect(decode(image.src)).toContain(
			`viewBox="0 0 20 10"><defs><linearGradient id='grad'/></defs><rect fill="url('#grad')"/><use href='#grad'/>`
		);
	});

	it("支持自闭合 SVG", () => {
		const image = prepareKrokiSvg('<svg xmlns="http://www.w3.org/2000/svg"/>')!;
		expect(decode(image.src)).toMatch(/<svg[^>]*><style[^>]*>.+<\/style><\/svg>/);
	});

	it.each([
		"plain text",
		"<document><svg/></document>",
		"<svg/><svg/>",
		"<svg><g></svg>",
		'<svg xmlns="urn:example"/>',
	])("拒绝非 SVG 根节点或不完整的 XML %j", source => {
		expect(prepareKrokiSvg(source)).toBeUndefined();
	});
});
