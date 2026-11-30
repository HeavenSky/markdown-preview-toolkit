import { createHmac } from "node:crypto";

export interface ToggleTarget {
	readonly doc: string;
	readonly version: number;
	readonly line: number;
	readonly column: number;
	readonly checked: boolean;
}

export interface ToggleRequest extends ToggleTarget {
	readonly token: string;
}

export function toggleToken(secret: string, target: ToggleTarget): string {
	return createHmac("sha256", secret)
		.update(
			JSON.stringify([target.doc, target.version, target.line, target.column, target.checked])
		)
		.digest("hex");
}

export function parseToggleQuery(query: string): ToggleRequest | undefined {
	try {
		const value: unknown = JSON.parse(query);
		if (!value || typeof value !== "object") return undefined;
		const { doc, version, line, column, checked, token } = value as Partial<ToggleRequest>;
		const position = (value: unknown): value is number =>
			typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
		if (
			typeof doc === "string" &&
			doc &&
			position(version) &&
			position(line) &&
			position(column) &&
			typeof checked === "boolean" &&
			typeof token === "string" &&
			/^[a-f0-9]{64}$/.test(token)
		)
			return { doc, version, line, column, checked, token };
	} catch {
		return undefined;
	}
}
