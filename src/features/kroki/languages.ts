/**
 * 围栏代码块语言名到 Kroki 图类型的映射。
 *
 * Mermaid 仅在宿主渲染器不可用时使用这个默认映射。
 */
export const DEFAULT_KROKI_LANGUAGES: Readonly<Record<string, string>> = {
	mermaid: "mermaid",
	plantuml: "plantuml",
	puml: "plantuml",
	c4plantuml: "c4plantuml",
	ditaa: "ditaa",
	blockdiag: "blockdiag",
	seqdiag: "seqdiag",
	actdiag: "actdiag",
	nwdiag: "nwdiag",
	packetdiag: "packetdiag",
	rackdiag: "rackdiag",
	umlet: "umlet",
	graphviz: "graphviz",
	dot: "graphviz",
	erd: "erd",
	svgbob: "svgbob",
	symbolator: "symbolator",
	nomnoml: "nomnoml",
	vega: "vega",
	vegalite: "vegalite",
	wavedrom: "wavedrom",
	bpmn: "bpmn",
	bytefield: "bytefield",
	excalidraw: "excalidraw",
	pikchr: "pikchr",
	structurizr: "structurizr",
	diagramsnet: "diagramsnet",
	d2: "d2",
	tikz: "tikz",
	dbml: "dbml",
	wireviz: "wireviz",
	goat: "goat",
};

/**
 * 按图类型随请求发送的 Kroki 图表选项(以 `Kroki-Diagram-Options-<名字>` 请求头传递)。
 * d2 默认在图四周留约 100px 空白, 放在预览里卡片大半是空的, 收窄到 20。
 */
export const DIAGRAM_OPTIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
	d2: { pad: "20" },
};

/**
 * 在默认表上叠加用户覆盖: 键按小写匹配语言名, 值为 Kroki 图类型, 空字符串表示取消该语言;
 * 非字符串的值忽略, 免得一处手误让整张表失效。
 */
export function resolveKrokiLanguages(overrides: unknown): ReadonlyMap<string, string> {
	const languages = new Map(Object.entries(DEFAULT_KROKI_LANGUAGES));
	if (typeof overrides !== "object" || overrides === null || Array.isArray(overrides)) {
		return languages;
	}
	for (const [lang, type] of Object.entries(overrides)) {
		if (typeof type !== "string") continue;
		const key = lang.trim().toLowerCase();
		const value = type.trim().toLowerCase();
		if (!key) continue;
		if (!value) languages.delete(key);
		else if (/^[a-z0-9][a-z0-9_-]*$/.test(value)) languages.set(key, value);
	}
	return languages;
}

/** 只接受 http 与 https 的绝对地址, 去掉末尾斜杠; 非法时返回 `undefined`。 */
export function normalizeServer(raw: unknown): string | undefined {
	if (typeof raw !== "string") return undefined;
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		return undefined;
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
	if (url.username || url.password || /[?#]/.test(url.href)) return undefined;
	return url.href.replace(/\/+$/, "");
}

interface ServerSetting {
	readonly globalValue?: unknown;
	readonly defaultValue?: unknown;
	readonly workspaceValue?: unknown;
	readonly workspaceFolderValue?: unknown;
}

export function resolveServer(setting: ServerSetting | undefined): string | undefined {
	if (setting?.globalValue !== undefined) return normalizeServer(setting.globalValue);
	const fallback = normalizeServer(setting?.defaultValue);
	const workspace =
		setting?.workspaceFolderValue === undefined
			? setting?.workspaceValue
			: setting.workspaceFolderValue;
	// 只有工作区配置了自有服务器时，不能静默切到公开默认服务。
	return workspace === undefined || normalizeServer(workspace) === fallback
		? fallback
		: undefined;
}
