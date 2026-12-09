// ── What one chat turn says to Claude ─────────────────────────────────────
//
// The user types; Guide Studio adds only what Claude cannot see for itself:
// where a highlighted range lands in the source footage, the frame the user
// drew on, and any validation errors from the last project.json. Pure, so
// the exact wording is tested.

import {
	type EditProject,
	formatTimecode,
	locateTimelineRange,
	type SourceSpan,
} from "./editProject";

/** A box on the preview frame, as fractions of its width and height. */
export interface HighlightBox {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface EditHighlight {
	/** Timeline range the user marked. */
	startMs: number;
	endMs: number;
	note?: string;
	box?: HighlightBox;
	/** The timeline moment the box was drawn on; the range start when omitted. */
	frameAtMs?: number;
}

/** A highlight once Guide Studio has located it and saved its frame. */
export interface PreparedHighlight extends EditHighlight {
	spans: SourceSpan[];
	/** Relative to the session folder. */
	framePath?: string;
}

export function clampBox(box: unknown): HighlightBox | undefined {
	if (!box || typeof box !== "object") return undefined;
	const { x, y, width, height } = box as Record<string, unknown>;
	if (
		![x, y, width, height].every((value) => typeof value === "number" && Number.isFinite(value))
	) {
		return undefined;
	}
	const clamp = (value: number) => Math.min(1, Math.max(0, value));
	const left = clamp(x as number);
	const top = clamp(y as number);
	const w = Math.min(1 - left, clamp(width as number));
	const h = Math.min(1 - top, clamp(height as number));
	return w > 0.005 && h > 0.005 ? { x: left, y: top, width: w, height: h } : undefined;
}

/** Narrow untrusted highlights from IPC. */
export function sanitizeHighlights(raw: unknown): EditHighlight[] {
	if (!Array.isArray(raw)) return [];
	const highlights: EditHighlight[] = [];
	for (const entry of raw.slice(0, 12)) {
		if (!entry || typeof entry !== "object") continue;
		const value = entry as Record<string, unknown>;
		const start = Number(value.startMs);
		const end = Number(value.endMs);
		if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
		const note = typeof value.note === "string" ? value.note.trim().slice(0, 500) : "";
		const box = clampBox(value.box);
		const frameAt = Number(value.frameAtMs);
		highlights.push({
			startMs: Math.max(0, Math.round(start)),
			endMs: Math.round(end),
			...(note ? { note } : {}),
			...(box ? { box } : {}),
			...(Number.isFinite(frameAt) ? { frameAtMs: Math.round(frameAt) } : {}),
		});
	}
	return highlights;
}

/** Locate each highlight in the source footage. Frames are added by the caller. */
export function locateHighlights(
	project: EditProject | undefined,
	highlights: EditHighlight[],
): PreparedHighlight[] {
	return highlights.map((highlight) => ({
		...highlight,
		spans: project ? locateTimelineRange(project, highlight.startMs, highlight.endMs) : [],
	}));
}

function describeHighlight(highlight: PreparedHighlight, index: number): string {
	const lines = [
		`${index + 1}. Timeline ${formatTimecode(highlight.startMs)}–${formatTimecode(highlight.endMs)}` +
			(highlight.note ? ` — "${highlight.note}"` : ""),
	];
	for (const span of highlight.spans) {
		lines.push(
			`   - clip "${span.clipId}": ${span.sourcePath} ${formatTimecode(span.sourceStartMs)}–${formatTimecode(span.sourceEndMs)} (source time)`,
		);
	}
	if (highlight.spans.length === 0) {
		lines.push("   - (no clip under this range — it is past the end of the edit)");
	}
	if (highlight.framePath) {
		lines.push(
			`   - frame: ${highlight.framePath}${highlight.box ? " (their box is drawn on it in red)" : ""}`,
		);
	}
	return lines.join("\n");
}

export interface TurnPromptInput {
	text: string;
	highlights?: PreparedHighlight[];
}

/** The message for a normal turn. CLAUDE.md carries the standing instructions. */
export function buildTurnPrompt(input: TurnPromptInput): string {
	const parts: string[] = [];
	const request = input.text.trim();
	const highlights = input.highlights ?? [];
	if (request) parts.push(request);
	else if (highlights.length > 0) parts.push("Redo the parts I marked.");
	if (highlights.length > 0) {
		parts.push(
			"",
			"I marked these parts of the timeline:",
			...highlights.map((highlight, index) => describeHighlight(highlight, index)),
		);
	}
	parts.push("", "Update project.json, then tell me what changed and the new length.");
	return parts.join("\n");
}

/** The first turn also introduces the footage, so Claude starts from the index. */
export function buildOpeningContext(input: {
	sources: Array<{ id: string; path: string; durationMs?: number; transcript: boolean }>;
}): string {
	const lines = ["Footage in this session:"];
	for (const source of input.sources) {
		const length =
			source.durationMs !== undefined ? formatTimecode(source.durationMs) : "unknown length";
		lines.push(
			`- ${source.id}: ${source.path} (${length})${source.transcript ? `, transcript index/${source.id}.transcript.txt` : ", no transcript"}`,
		);
	}
	lines.push("project.json currently plays every source whole, in this order.");
	return lines.join("\n");
}

/** A follow-up turn when project.json did not validate. */
export function buildRepairPrompt(errors: string[]): string {
	return [
		"project.json did not validate, so Guide Studio is still showing the previous cut:",
		...errors.slice(0, 20).map((error) => `- ${error}`),
		"",
		"Fix exactly these in project.json. Reply with one sentence when it is valid.",
	].join("\n");
}
