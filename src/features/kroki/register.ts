import type { MarkdownIt } from "markdown-it";
import * as vscode from "vscode";
import type { FenceRenderer } from "../../markdown/fence";
import type { DiagramSource, DiagramTools } from "../../markdown/tools";
import { refreshPreview } from "../../shared/preview";
import { type KrokiFailure, requestKroki, validTimeout } from "./client";
import { DIAGRAM_OPTIONS, resolveKrokiLanguages, resolveServer } from "./languages";
import { type KrokiMessages, type KrokiSettings, createKrokiRenderer } from "./render";
import { KrokiCache } from "./resultCache";
import { prepareKrokiSvg } from "./svg";

const SECTION = "markdownToolkit.kroki";

function describeFailure(failure: KrokiFailure, server: string): string {
	switch (failure.reason) {
		case "http":
			return vscode.l10n.t("Kroki returned HTTP {0}: {1}", failure.status, failure.detail);
		case "timeout":
			return vscode.l10n.t("Kroki did not respond within {0} ms.", failure.timeoutMs);
		case "network":
			return vscode.l10n.t("Could not reach the Kroki server at {0}.", server);
		case "redirect":
			return vscode.l10n.t(
				"Kroki redirected the request. Set markdownToolkit.kroki.server to the final endpoint."
			);
		case "not-svg":
			return vscode.l10n.t("Kroki returned a response that is not an SVG image.");
		case "too-large":
			return vscode.l10n.t("The diagram source or Kroki response exceeds the size limit.");
		case "capacity":
			return vscode.l10n.t(
				"The diagram cache is full. Close another preview or reduce the number or size of diagrams."
			);
	}
}

const messages: KrokiMessages = {
	pending: () => vscode.l10n.t("Rendering diagram…"),
	invalidServer: () =>
		vscode.l10n.t(
			"Invalid Kroki server URL. Set markdownToolkit.kroki.server in your user settings to an HTTP or HTTPS URL."
		),
	invalidTimeout: () =>
		vscode.l10n.t(
			"Invalid Kroki timeout. Set markdownToolkit.kroki.timeout to a whole number of milliseconds in the allowed range."
		),
	failure: describeFailure,
	alt: type => vscode.l10n.t("{0} diagram", type),
};

export interface KrokiFeature {
	readonly render: FenceRenderer;
	install(md: MarkdownIt): void;
	source(id: string): DiagramSource | undefined;
	clear(): void;
}

function previewOwner(env: unknown): object | undefined {
	const provider = (env as { resourceProvider?: unknown } | undefined)?.resourceProvider;
	return provider && typeof provider === "object" ? provider : undefined;
}

export function registerKroki(context: vscode.ExtensionContext, tools: DiagramTools): KrokiFeature {
	let settings: Omit<KrokiSettings, "server"> | undefined;
	let perRender = new WeakMap<object, KrokiSettings>();
	const readCommonSettings = (): Omit<KrokiSettings, "server"> => {
		if (!settings) {
			const config = vscode.workspace.getConfiguration(SECTION);
			const enabled = config.inspect<boolean>("enabled");
			const timeout = config.get("timeout");
			settings = {
				enabled: enabled?.globalValue !== false && config.get<boolean>("enabled") === true,
				timeoutMs: validTimeout(timeout) ? timeout : undefined,
				languages: resolveKrokiLanguages(config.get("languages")),
				darkMode: config.get<boolean>("darkMode") === true,
			};
		}
		return settings;
	};
	const readSettings = (env: unknown): KrokiSettings => {
		const scope = typeof env === "object" && env !== null ? env : undefined;
		const saved = scope && perRender.get(scope);
		if (saved) return saved;
		const document =
			(scope as { currentDocument?: vscode.Uri } | undefined)?.currentDocument ??
			(previewOwner(scope) as { resource?: vscode.Uri } | undefined)?.resource;
		const config = vscode.workspace.getConfiguration(SECTION, document);
		const current = {
			...readCommonSettings(),
			server: resolveServer(config.inspect("server")),
		};
		if (scope) perRender.set(scope, current);
		return current;
	};

	const cache = new KrokiCache({
		async request(server, type, source, signal, id) {
			const { timeoutMs } = readCommonSettings();
			if (timeoutMs === undefined) return { kind: "error", failure: { reason: "network" } };
			const opts = Object.hasOwn(DIAGRAM_OPTIONS, type) ? DIAGRAM_OPTIONS[type] : undefined;
			const result = await requestKroki(fetch, server, type, source, timeoutMs, opts, signal);
			if (result.kind === "error") return result;
			const image = prepareKrokiSvg(result.svg, {
				text: vscode.workspace.getConfiguration("markdown.preview").get("fontFamily", ""),
				mono: vscode.workspace.getConfiguration("editor").get("fontFamily", ""),
			});
			return image
				? { kind: "svg", image, diagram: { id, type, svg: result.svg } }
				: { kind: "error", failure: { reason: "not-svg" } };
		},
		onUpdate: refreshPreview,
	});

	context.subscriptions.push(
		{ dispose: () => cache.dispose() },
		vscode.window.tabGroups.onDidChangeTabs(event => {
			const isPreview = ({ input }: vscode.Tab) =>
				input instanceof vscode.TabInputWebview &&
				input.viewType.endsWith("markdown.preview");
			if (
				event.closed.some(isPreview) &&
				!vscode.window.tabGroups.all.some(group => group.tabs.some(isPreview))
			)
				cache.releasePreviews();
		}),
		vscode.workspace.onDidChangeConfiguration(event => {
			if (
				!event.affectsConfiguration(SECTION) &&
				!event.affectsConfiguration("markdown.preview.fontFamily") &&
				!event.affectsConfiguration("editor.fontFamily")
			)
				return;
			settings = undefined;
			perRender = new WeakMap();
			cache.clear();
			refreshPreview();
		})
	);

	return {
		render: createKrokiRenderer(readSettings, cache, messages, tools),
		install(md) {
			const render = md.renderer.render.bind(md.renderer);
			md.renderer.render = (tokens, options, env) =>
				cache.withPreview(previewOwner(env), () => render(tokens, options, env));
		},
		source: id => cache.source(id),
		clear: () => cache.clear(),
	};
}
