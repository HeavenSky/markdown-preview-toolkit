import { createHash, randomUUID } from "node:crypto";
import * as vscode from "vscode";
import { type DiagramSource, type DiagramTools, renderToolsMenu } from "../../markdown/tools";
import type { UriRouter } from "../../shared/uri";

const PATH = "/diagram-source";
const VIEWER = "imagePreview.previewEditor";
const OPEN_FILE_LIMIT = 32;
const OPEN_BYTES_LIMIT = 16 * 1024 * 1024;
const GENERATED_FILE = /^[\w-]+-(?:[a-f0-9]{64}|mtk-k[a-f0-9]{8})\.svg$/;
const SESSION_DIRECTORY = /^(\d+)-[a-f0-9-]{36}$/;
const ACTIONS = ["copy", "save", "open"] as const;
type Action = (typeof ACTIONS)[number];

function openDiagrams(): Set<string> {
	return new Set(
		vscode.window.tabGroups.all.flatMap(group =>
			group.tabs.flatMap(({ input }) =>
				input instanceof vscode.TabInputCustom && input.viewType === VIEWER
					? [input.uri.toString()]
					: []
			)
		)
	);
}

async function reserveOpenCopy(
	directory: vscode.Uri,
	target?: vscode.Uri,
	size = 0
): Promise<boolean> {
	let files: [string, vscode.FileType][];
	try {
		files = await vscode.workspace.fs.readDirectory(directory);
	} catch (error) {
		if (error instanceof vscode.FileSystemError && error.code === "FileNotFound") return true;
		throw error;
	}
	const open = openDiagrams();
	const records = [];
	for (const [name, type] of files) {
		if (type !== vscode.FileType.File || !GENERATED_FILE.test(name)) continue;
		const uri = vscode.Uri.joinPath(directory, name);
		if (uri.toString() === target?.toString()) return true;
		const stat = await vscode.workspace.fs.stat(uri);
		records.push({ uri, ...stat });
	}
	let remaining = records.length;
	let bytes = records.reduce((sum, file) => sum + file.size, 0);
	for (const file of records.sort((a, b) => a.mtime - b.mtime)) {
		if (target && remaining + 1 <= OPEN_FILE_LIMIT && bytes + size <= OPEN_BYTES_LIMIT)
			return true;
		if (open.has(file.uri.toString())) continue;
		await vscode.workspace.fs.delete(file.uri, { useTrash: false, recursive: false });
		remaining--;
		bytes -= file.size;
	}
	return !target || (remaining + 1 <= OPEN_FILE_LIMIT && bytes + size <= OPEN_BYTES_LIMIT);
}

async function cleanAbandonedCopies(root: vscode.Uri): Promise<void> {
	const open = openDiagrams();
	const directories = await vscode.workspace.fs.readDirectory(root);
	for (const [name, type] of directories) {
		const match = SESSION_DIRECTORY.exec(name);
		if (type !== vscode.FileType.Directory || !match) continue;
		try {
			process.kill(Number(match[1]), 0);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ESRCH") continue;
			const uri = vscode.Uri.joinPath(root, name);
			if ([...open].some(file => file.startsWith(uri.toString() + "/"))) continue;
			await vscode.workspace.fs.delete(uri, { recursive: true, useTrash: false });
		}
	}
}

export function registerDiagramTools(
	context: vscode.ExtensionContext,
	router: UriRouter,
	findSource: (id: string) => DiagramSource | undefined
): DiagramTools {
	const tickets = new WeakMap<DiagramSource, Record<Action, string>>();
	const root = vscode.Uri.joinPath(context.globalStorageUri, "diagrams");
	const directory = vscode.Uri.joinPath(root, `${process.pid}-${randomUUID()}`);
	let queue: Promise<unknown> = Promise.resolve();
	function serial<T>(work: () => Promise<T>): Promise<T> {
		const result = queue.then(work);
		queue = result.catch(() => undefined);
		return result;
	}
	const handle = async (uri: vscode.Uri) => {
		const params = new URLSearchParams(uri.query);
		const action = params.get("action") as Action | null;
		const id = params.get("id") ?? "";
		if (!action || !ACTIONS.includes(action) || !/^[a-f0-9]{64}$/.test(id)) return;
		const source = findSource(id);
		const expected = source && tickets.get(source)?.[action];
		if (!source || !expected || expected !== params.get("token")) {
			void vscode.window.showWarningMessage(
				vscode.l10n.t(
					"This diagram is no longer available. Refresh the preview and try again."
				)
			);
			return;
		}
		try {
			if (action === "copy") {
				await vscode.env.clipboard.writeText(source.svg);
				void vscode.window.showInformationMessage(
					vscode.l10n.t("SVG copied to the clipboard.")
				);
			} else if (action === "save") {
				const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
				const target = await vscode.window.showSaveDialog({
					defaultUri: folder
						? vscode.Uri.joinPath(
								folder,
								`${source.type}-${source.id.slice(0, 12)}.svg`
							)
						: undefined,
					filters: { SVG: ["svg"] },
					saveLabel: vscode.l10n.t("Save SVG"),
				});
				if (target) await vscode.workspace.fs.writeFile(target, Buffer.from(source.svg));
			} else {
				await serial(async () => {
					await cleanAbandonedCopies(root).catch(() => undefined);
					const bytes = Buffer.from(source.svg);
					const digest = createHash("sha256").update(bytes).digest("hex");
					const target = vscode.Uri.joinPath(directory, `${source.type}-${digest}.svg`);
					if (!(await reserveOpenCopy(directory, target, bytes.length))) {
						void vscode.window.showWarningMessage(
							vscode.l10n.t("Close a diagram viewer before opening another diagram.")
						);
						return;
					}
					await vscode.workspace.fs.createDirectory(directory);
					await vscode.workspace.fs.writeFile(target, bytes);
					await vscode.commands.executeCommand("vscode.openWith", target, VIEWER);
				});
			}
		} catch {
			void vscode.window.showWarningMessage(
				vscode.l10n.t("Could not complete the diagram action. Please try again.")
			);
		}
	};

	const base = router.route(PATH, handle);
	context.subscriptions.push(
		vscode.window.tabGroups.onDidChangeTabs(event => {
			if (
				event.closed.some(
					({ input }) =>
						input instanceof vscode.TabInputCustom &&
						input.viewType === VIEWER &&
						input.uri.toString().startsWith(root.toString() + "/")
				)
			)
				void serial(async () => {
					await reserveOpenCopy(directory);
					await cleanAbandonedCopies(root).catch(() => undefined);
				}).catch(() => undefined);
		})
	);

	return source => {
		let credentials = tickets.get(source);
		if (!credentials) {
			credentials = { copy: randomUUID(), save: randomUUID(), open: randomUUID() };
			tickets.set(source, credentials);
		}
		const link = (action: Action) =>
			`${base}?${new URLSearchParams({ action, id: source.id, token: credentials[action] })}`;
		return renderToolsMenu(
			{ copy: link("copy"), save: link("save"), open: link("open") },
			{
				title: vscode.l10n.t("Diagram source"),
				copy: vscode.l10n.t("Copy SVG"),
				save: vscode.l10n.t("Save SVG…"),
				open: vscode.l10n.t("Open SVG"),
			}
		);
	};
}
