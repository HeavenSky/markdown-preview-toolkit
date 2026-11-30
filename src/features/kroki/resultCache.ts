import { createHash } from "node:crypto";
import type { DiagramSource } from "../../markdown/tools";
import { type KrokiFailure, MAX_SOURCE_BYTES, isTransient } from "./client";
import type { PreparedKrokiSvg } from "./svg";

const MAX_ENTRIES = 1024;
const MAX_CACHED_BYTES = 64 * 1024 * 1024;
const MAX_CONCURRENT = 4;
const TRANSIENT_TTL_MS = 30_000;
const REFRESH_INTERVAL_MS = 300;

export type CachedResult =
	| { readonly kind: "svg"; readonly image: PreparedKrokiSvg; readonly diagram: DiagramSource }
	| { readonly kind: "error"; readonly failure: KrokiFailure };

export interface KrokiCacheOptions {
	readonly request: (
		server: string,
		type: string,
		source: string,
		signal: AbortSignal,
		key: string
	) => Promise<CachedResult>;
	readonly onUpdate: () => void;
	readonly now?: () => number;
}

interface Entry {
	readonly key: string;
	size: number;
	users: number;
	expiresAt: number;
	requiredBytes?: number;
	result?: CachedResult;
	request?: AbortController;
}

interface Job {
	readonly server: string;
	readonly type: string;
	readonly source: string;
}

interface RenderFrame {
	readonly previous: Set<Entry>;
	readonly current: Set<Entry>;
	rejected: boolean;
}

const errorResult = (reason: "capacity" | "network" | "too-large"): CachedResult => ({
	kind: "error",
	failure: { reason },
});

export function cacheKey(server: string, type: string, source: string): string {
	return createHash("sha256")
		.update(JSON.stringify([server, type, source]))
		.digest("hex");
}

export class KrokiCache {
	readonly #entries = new Map<string, Entry>();
	readonly #idle = new Set<Entry>();
	readonly #queued = new Map<Entry, Job>();
	readonly #owners = new WeakMap<object, Set<Entry>>();
	readonly #scopes = new Set<Set<Entry>>();
	readonly #closed = new FinalizationRegistry<Set<Entry>>(scope => {
		this.#scopes.delete(scope);
		for (const entry of scope) this.#release(entry);
		if (this.#limited > 0) this.#scheduleUpdate();
	});
	readonly #options: KrokiCacheOptions;
	readonly #now: () => number;
	#frame: RenderFrame | undefined;
	#running = 0;
	#size = 0;
	#limited = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;

	constructor(options: KrokiCacheOptions) {
		this.#options = options;
		this.#now = options.now ?? Date.now;
	}

	withPreview<T>(owner: object | undefined, render: () => T): T {
		if (!owner) return render();
		let previous = this.#owners.get(owner);
		if (!previous) {
			previous = new Set<Entry>();
			this.#owners.set(owner, previous);
			this.#scopes.add(previous);
			this.#closed.register(owner, previous);
		}
		const parent = this.#frame;
		const frame: RenderFrame = { previous, current: new Set(), rejected: false };
		this.#frame = frame;
		try {
			return render();
		} finally {
			this.#frame = parent;
			let released = false;
			for (const entry of previous) {
				if (frame.current.has(entry)) continue;
				this.#release(entry);
				released = true;
			}
			previous.clear();
			for (const entry of frame.current) previous.add(entry);
			if (released && (frame.rejected || this.#limited > 0)) this.#scheduleUpdate();
		}
	}

	lookup(server: string, type: string, source: string): CachedResult | undefined {
		const size = Buffer.byteLength(source);
		if (size > MAX_SOURCE_BYTES) return errorResult("too-large");
		const key = cacheKey(server, type, source);
		let entry = this.#entries.get(key);
		if (!entry) {
			if (!this.#makeRoom(size * 2)) {
				if (this.#frame) this.#frame.rejected = true;
				return errorResult("capacity");
			}
			entry = { key, size: size * 2, users: 0, expiresAt: Infinity };
			this.#entries.set(key, entry);
			this.#size += entry.size;
		}
		this.#retain(entry);
		if (entry.requiredBytes !== undefined) {
			if (!this.#resize(entry, entry.requiredBytes)) return entry.result;
			entry.requiredBytes = undefined;
			entry.result = undefined;
			this.#limited--;
		}
		if (entry.result && entry.expiresAt > this.#now()) return entry.result;
		if (!entry.request && !this.#queued.has(entry)) {
			this.#queued.set(entry, { server, type, source });
			this.#pump();
		}
	}

	source(id: string): DiagramSource | undefined {
		const entry = this.#entries.get(id);
		return entry?.users && entry.result?.kind === "svg" ? entry.result.diagram : undefined;
	}

	releasePreviews(): void {
		for (const scope of this.#scopes) {
			for (const entry of scope) this.#release(entry);
			scope.clear();
		}
	}

	clear(): void {
		for (const entry of this.#entries.values()) entry.request?.abort();
		this.#queued.clear();
		for (const scope of this.#scopes) scope.clear();
		this.#entries.clear();
		this.#idle.clear();
		this.#size = 0;
		this.#limited = 0;
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = undefined;
	}

	dispose(): void {
		this.clear();
	}

	#retain(entry: Entry): void {
		const frame = this.#frame;
		if (frame && !frame.current.has(entry)) {
			frame.current.add(entry);
			if (!frame.previous.has(entry)) entry.users++;
		}
		this.#idle.delete(entry);
		if (!entry.users) this.#idle.add(entry);
	}

	#release(entry: Entry): void {
		if (this.#entries.get(entry.key) !== entry || --entry.users > 0) return;
		if (entry.request || this.#queued.has(entry)) this.#remove(entry);
		else this.#idle.add(entry);
	}

	#remove(entry: Entry): void {
		entry.request?.abort();
		this.#queued.delete(entry);
		this.#idle.delete(entry);
		this.#entries.delete(entry.key);
		this.#size -= entry.size;
		if (entry.requiredBytes !== undefined) this.#limited--;
	}

	#makeRoom(bytes: number, current?: Entry): boolean {
		while (
			this.#entries.size + (current ? 0 : 1) > MAX_ENTRIES ||
			this.#size + bytes > MAX_CACHED_BYTES
		) {
			const oldest = this.#idle.values().next().value;
			if (!oldest) return false;
			this.#remove(oldest);
		}
		return true;
	}

	#resize(entry: Entry, size: number): boolean {
		const idle = this.#idle.delete(entry);
		const fits = this.#makeRoom(size - entry.size, entry);
		if (fits) {
			this.#size += size - entry.size;
			entry.size = size;
		}
		if (idle) this.#idle.add(entry);
		return fits;
	}

	#pump(): void {
		while (this.#running < MAX_CONCURRENT) {
			const next = this.#queued.entries().next().value;
			if (!next) return;
			const [entry, job] = next;
			this.#queued.delete(entry);
			void this.#load(entry, job);
		}
	}

	async #load(entry: Entry, job: Job): Promise<void> {
		const controller = new AbortController();
		entry.request = controller;
		this.#running++;
		let result: CachedResult;
		try {
			result = await this.#options.request(
				job.server,
				job.type,
				job.source,
				controller.signal,
				entry.key
			);
		} catch {
			result = errorResult("network");
		} finally {
			entry.request = undefined;
			this.#running--;
		}
		if (this.#entries.get(entry.key) === entry) {
			const size =
				result.kind === "svg"
					? (result.image.src.length + result.diagram.svg.length) * 2
					: result.failure.reason === "http"
						? result.failure.detail.length * 2
						: 0;
			if (this.#resize(entry, size)) {
				entry.result = result;
				entry.expiresAt =
					result.kind === "error" && isTransient(result.failure)
						? this.#now() + TRANSIENT_TTL_MS
						: Infinity;
			} else {
				this.#size -= entry.size;
				entry.size = 0;
				entry.requiredBytes = size;
				entry.result = errorResult("capacity");
				this.#limited++;
			}
			this.#scheduleUpdate();
		}
		this.#pump();
	}

	#scheduleUpdate(): void {
		if (this.#timer) return;
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			this.#options.onUpdate();
		}, REFRESH_INTERVAL_MS);
	}
}
