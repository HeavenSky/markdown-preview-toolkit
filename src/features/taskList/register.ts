import { randomUUID } from "node:crypto";
import type { MarkdownIt } from "markdown-it";
import * as vscode from "vscode";
import { refreshPreview } from "../../shared/preview";
import type { UriRouter } from "../../shared/uri";
import { parseToggleQuery, toggleToken } from "./line";
import { type TaskMeta, type TaskRenderOptions, installTaskList, taskAt } from "./rule";

const SECTION = "markdownToolkit.taskList";
const TOGGLE_PATH = "/toggle-task";

export interface TaskListFeature {
	install(md: MarkdownIt): void;
}

export function registerTaskList(
	context: vscode.ExtensionContext,
	router: UriRouter
): TaskListFeature {
	const secrets = new WeakMap<vscode.TextDocument, string>();
	let parser: MarkdownIt | undefined;
	const base = vscode.Uri.parse(
		router.route(TOGGLE_PATH, uri => handleToggle(uri, parser, secrets))
	);
	const options = (): TaskRenderOptions => {
		const config = vscode.workspace.getConfiguration(SECTION);
		const clickToToggle = config.get<boolean>("clickToToggle") === true;
		return {
			enabled: config.get<boolean>("enabled") === true,
			link: (env, meta) => {
				if (!clickToToggle || meta.column < 0) return undefined;
				const doc = currentDocument(env);
				const document = vscode.workspace.textDocuments.find(
					candidate => candidate.uri.toString() === doc
				);
				if (!doc || !document) return undefined;
				let secret = secrets.get(document);
				if (!secret) {
					secret = randomUUID();
					secrets.set(document, secret);
				}
				const { line, column, checked } = meta;
				const target = { doc, version: document.version, line, column, checked };
				const token = toggleToken(secret, target);
				return base.with({ query: JSON.stringify({ ...target, token }) }).toString();
			},
		};
	};

	context.subscriptions.push(
		vscode.workspace.onDidChangeConfiguration(event => {
			if (event.affectsConfiguration(SECTION)) refreshPreview();
		})
	);
	return {
		install(md) {
			parser = md;
			installTaskList(md, options);
		},
	};
}

/** 核心渲染时在 env 里放了当前文档的 URI。 */
function currentDocument(env: unknown): string | undefined {
	if (typeof env !== "object" || env === null) return undefined;
	const value = (env as { currentDocument?: { scheme?: unknown; toString(): string } })
		.currentDocument;
	return value && typeof value.scheme === "string" ? value.toString() : undefined;
}

async function handleToggle(
	uri: vscode.Uri,
	parser: MarkdownIt | undefined,
	secrets: WeakMap<vscode.TextDocument, string>
): Promise<void> {
	const request = parseToggleQuery(uri.query);
	if (!request) return;
	const config = vscode.workspace.getConfiguration(SECTION);
	if (config.get<boolean>("enabled") !== true || config.get<boolean>("clickToToggle") !== true)
		return;
	const outdated = () =>
		void vscode.window.showWarningMessage(
			vscode.l10n.t("The preview is out of date. Refresh and try again.")
		);
	const document = vscode.workspace.textDocuments.find(
		candidate => candidate.uri.toString() === request.doc
	);
	const secret = document && secrets.get(document);
	if (
		!parser ||
		!document ||
		!secret ||
		document.languageId !== "markdown" ||
		document.version !== request.version ||
		request.line >= document.lineCount ||
		toggleToken(secret, request) !== request.token
	) {
		outdated();
		return;
	}
	let task: TaskMeta | undefined;
	try {
		task = taskAt(parser.parse(document.getText(), {}), request.line, request.column);
	} catch {
		outdated();
		return;
	}
	const character = document.lineAt(request.line).text[request.column];
	if (!task || task.checked !== request.checked || character !== task.marker[1]) {
		outdated();
		return;
	}
	const edit = new vscode.WorkspaceEdit();
	const start = new vscode.Position(request.line, request.column);
	edit.replace(
		document.uri,
		new vscode.Range(start, start.translate(0, 1)),
		task.checked ? " " : "x"
	);
	const applied = await vscode.workspace.applyEdit(edit).then(
		result => result,
		() => false
	);
	if (!applied) {
		void vscode.window.showWarningMessage(
			vscode.l10n.t("Could not update the task. Refresh the preview and try again.")
		);
	}
}
