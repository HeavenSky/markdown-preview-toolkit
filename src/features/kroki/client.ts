import { normalizeServer } from "./languages";

export const MIN_TIMEOUT_MS = 1_000;
export const MAX_TIMEOUT_MS = 2_147_483_647;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_ERROR_BYTES = 4 * 1024;
const MAX_REDIRECTS = 3;
export const MAX_SOURCE_BYTES = 256 * 1024;

export type FetchLike = (
	url: string,
	init: {
		method: string;
		headers: Record<string, string>;
		body: string;
		signal: AbortSignal;
		redirect: "manual";
	}
) => Promise<Pick<Response, "ok" | "status" | "headers" | "body">>;

export type KrokiFailure =
	| { readonly reason: "http"; readonly status: number; readonly detail: string }
	| { readonly reason: "timeout"; readonly timeoutMs: number }
	| { readonly reason: "network" | "not-svg" | "redirect" | "too-large" | "capacity" };

export type KrokiResult =
	| { readonly kind: "svg"; readonly svg: string }
	| { readonly kind: "error"; readonly failure: KrokiFailure };

export function validTimeout(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= MIN_TIMEOUT_MS &&
		value <= MAX_TIMEOUT_MS
	);
}

export function isTransient(failure: KrokiFailure): boolean {
	if (failure.reason === "timeout" || failure.reason === "network") return true;
	return failure.reason === "http" && (failure.status === 429 || failure.status >= 500);
}

async function readBody(body: Response["body"], limit: number): Promise<string | undefined> {
	if (!body) return "";
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let bytes = 0;
	const parts: string[] = [];
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) return parts.join("") + decoder.decode();
			bytes += value.byteLength;
			if (bytes > limit) {
				await reader.cancel();
				return undefined;
			}
			parts.push(decoder.decode(value, { stream: true }));
		}
	} finally {
		reader.releaseLock();
	}
}

export async function requestKroki(
	fetchImpl: FetchLike,
	server: string,
	type: string,
	source: string,
	timeoutMs: number,
	options: Readonly<Record<string, string>> = {},
	cancellation?: AbortSignal
): Promise<KrokiResult> {
	const approved = normalizeServer(server);
	if (!approved || !/^[a-z0-9][a-z0-9_-]*$/.test(type) || !validTimeout(timeoutMs))
		return { kind: "error", failure: { reason: "network" } };
	if (Buffer.byteLength(source) > MAX_SOURCE_BYTES)
		return { kind: "error", failure: { reason: "too-large" } };

	const endpoint = new URL(approved);
	endpoint.pathname = `${endpoint.pathname.replace(/\/+$/, "")}/${type}/svg`;
	const timeout = AbortSignal.timeout(timeoutMs);
	const signal = cancellation ? AbortSignal.any([timeout, cancellation]) : timeout;
	const send = (url: URL) =>
		fetchImpl(url.href, {
			method: "POST",
			headers: {
				"Content-Type": "text/plain; charset=utf-8",
				Accept: "image/svg+xml",
				...Object.fromEntries(
					Object.entries(options).map(([name, value]) => [
						`Kroki-Diagram-Options-${name}`,
						value,
					])
				),
			},
			body: source,
			redirect: "manual",
			signal,
		});
	try {
		let url = endpoint;
		let response = await send(url);
		for (let redirects = 0; response.status >= 300 && response.status < 400; redirects++) {
			await response.body?.cancel();
			const location = response.headers.get("location");
			const target =
				location && URL.canParse(location, url) ? new URL(location, url) : undefined;
			if (
				redirects === MAX_REDIRECTS ||
				(response.status !== 307 && response.status !== 308) ||
				!target ||
				target.protocol !== endpoint.protocol ||
				target.origin !== endpoint.origin ||
				target.username ||
				target.password
			)
				return { kind: "error", failure: { reason: "redirect" } };
			url = target;
			response = await send(url);
		}
		const body = await readBody(
			response.body,
			response.ok ? MAX_RESPONSE_BYTES : MAX_ERROR_BYTES
		);
		if (!response.ok) {
			return {
				kind: "error",
				failure: { reason: "http", status: response.status, detail: body?.trim() ?? "" },
			};
		}
		if (body === undefined) return { kind: "error", failure: { reason: "too-large" } };
		return { kind: "svg", svg: body };
	} catch (error) {
		if (timeout.aborted || (error instanceof Error && error.name === "TimeoutError"))
			return { kind: "error", failure: { reason: "timeout", timeoutMs } };
		return { kind: "error", failure: { reason: "network" } };
	}
}
