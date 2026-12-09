// ── The Claude edit project ──────────────────────────────────────────────
//
// `project.json` is the one contract between Claude and Guide Studio. Claude
// does the work with its own tools — ffmpeg, its eyes on extracted frames,
// the transcript — and records the result here. Guide Studio only reads it:
// it draws the timeline, plays the preview, and exports.
//
// The format is deliberately the smallest thing an editor needs. Clips play
// in array order, so Claude never computes timeline offsets; each clip names
// a source and an in/out point inside it. Anything Claude renders itself (a
// title card, a re-encoded segment) is just another source.
//
// Timeline time is the editor's own: each clip spans its source length
// (outMs - inMs) and `speed` only changes how fast that span plays, exactly
// like the editor's speed regions. Captions and highlights use this time.
//
// Everything here is pure so validation and the mapping from a highlighted
// range back to source footage are unit-testable.

import path from "node:path";
import { isRecord } from "../json";

export const EDIT_PROJECT_VERSION = 1;
export const EDIT_FORMATS = ["landscape", "vertical", "square"] as const;
export type EditFormat = (typeof EDIT_FORMATS)[number];

export interface EditSource {
	id: string;
	/** Relative to the session folder. */
	path: string;
	durationMs?: number;
	label?: string;
}

export interface EditClip {
	id: string;
	sourceId: string;
	inMs: number;
	outMs: number;
	/** Playback rate; 1 when omitted. */
	speed: number;
	label?: string;
}

export interface EditCaption {
	startMs: number;
	endMs: number;
	text: string;
}

export interface EditProject {
	version: number;
	title: string;
	format: EditFormat;
	sources: EditSource[];
	clips: EditClip[];
	/** Timeline time, not source time. */
	captions: EditCaption[];
	/** Claude's note to the user about the current cut. */
	notes?: string;
}

export interface ValidationResult {
	project?: EditProject;
	errors: string[];
}

const MIN_CLIP_MS = 40;
const MIN_SPEED = 0.25;
const MAX_SPEED = 4;

function finite(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function text(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** A relative path that stays inside the session folder, or undefined. */
export function safeRelativePath(value: unknown): string | undefined {
	const raw = text(value);
	if (!raw) return undefined;
	if (path.isAbsolute(raw) || /^[A-Za-z]:/.test(raw) || raw.startsWith("\\")) return undefined;
	const normalized = path.posix.normalize(raw.replace(/\\/g, "/"));
	if (normalized === ".." || normalized.startsWith("../")) return undefined;
	return normalized;
}

/**
 * Validate what Claude wrote. Errors are written for Claude, not the user:
 * they are fed back verbatim in a repair turn, so each one names the field
 * and says what would make it valid.
 */
export function validateEditProject(raw: unknown): ValidationResult {
	const errors: string[] = [];
	if (!isRecord(raw)) return { errors: ["project.json must be a JSON object."] };

	const format = EDIT_FORMATS.includes(raw.format as EditFormat)
		? (raw.format as EditFormat)
		: "landscape";
	if (raw.format !== undefined && format !== raw.format) {
		errors.push(`format must be one of ${EDIT_FORMATS.join(", ")}.`);
	}

	const sources: EditSource[] = [];
	const sourceIds = new Set<string>();
	if (!Array.isArray(raw.sources)) errors.push("sources must be an array.");
	for (const [index, entry] of (Array.isArray(raw.sources) ? raw.sources : []).entries()) {
		if (!isRecord(entry)) {
			errors.push(`sources[${index}] must be an object.`);
			continue;
		}
		const id = text(entry.id);
		const relPath = safeRelativePath(entry.path);
		if (!id) errors.push(`sources[${index}].id is missing.`);
		else if (sourceIds.has(id)) errors.push(`sources[${index}].id "${id}" is used twice.`);
		if (!relPath) {
			errors.push(`sources[${index}].path must be a relative path inside the session folder.`);
		}
		if (!id || !relPath || sourceIds.has(id)) continue;
		sourceIds.add(id);
		sources.push({
			id,
			path: relPath,
			...(finite(entry.durationMs) && entry.durationMs > 0
				? { durationMs: Math.round(entry.durationMs) }
				: {}),
			...(text(entry.label) ? { label: text(entry.label) } : {}),
		});
	}
	const sourceById = new Map(sources.map((source) => [source.id, source]));

	const clips: EditClip[] = [];
	const clipIds = new Set<string>();
	if (!Array.isArray(raw.clips)) errors.push("clips must be an array.");
	for (const [index, entry] of (Array.isArray(raw.clips) ? raw.clips : []).entries()) {
		const at = `clips[${index}]`;
		if (!isRecord(entry)) {
			errors.push(`${at} must be an object.`);
			continue;
		}
		const sourceId = text(entry.sourceId);
		const source = sourceId ? sourceById.get(sourceId) : undefined;
		if (!source) {
			errors.push(`${at}.sourceId "${String(entry.sourceId)}" does not name a source.`);
			continue;
		}
		if (!finite(entry.inMs) || !finite(entry.outMs)) {
			errors.push(`${at} needs numeric inMs and outMs (milliseconds into the source).`);
			continue;
		}
		const inMs = Math.max(0, Math.round(entry.inMs));
		let outMs = Math.round(entry.outMs);
		if (source.durationMs !== undefined && outMs > source.durationMs) {
			// Rounding at the tail of a file is harmless; anything larger is a real mistake.
			if (outMs - source.durationMs > 250) {
				errors.push(
					`${at}.outMs ${outMs} is past the end of "${source.id}" (${source.durationMs} ms).`,
				);
			}
			outMs = source.durationMs;
		}
		if (outMs - inMs < MIN_CLIP_MS) {
			errors.push(`${at} is empty or reversed: outMs must be greater than inMs.`);
			continue;
		}
		let speed = 1;
		if (entry.speed !== undefined) {
			if (!finite(entry.speed) || entry.speed < MIN_SPEED || entry.speed > MAX_SPEED) {
				errors.push(`${at}.speed must be between ${MIN_SPEED} and ${MAX_SPEED}.`);
			} else {
				speed = entry.speed;
			}
		}
		let id = text(entry.id) ?? `clip-${index + 1}`;
		if (clipIds.has(id)) id = `${id}-${index + 1}`;
		clipIds.add(id);
		clips.push({
			id,
			sourceId: source.id,
			inMs,
			outMs,
			speed,
			...(text(entry.label) ? { label: text(entry.label) } : {}),
		});
	}

	const captions: EditCaption[] = [];
	for (const [index, entry] of (Array.isArray(raw.captions) ? raw.captions : []).entries()) {
		const value = isRecord(entry) ? text(entry.text) : undefined;
		if (!isRecord(entry) || !value || !finite(entry.startMs) || !finite(entry.endMs)) {
			errors.push(`captions[${index}] needs startMs, endMs and text.`);
			continue;
		}
		if (entry.endMs <= entry.startMs) {
			errors.push(`captions[${index}] ends before it starts.`);
			continue;
		}
		captions.push({
			startMs: Math.max(0, Math.round(entry.startMs)),
			endMs: Math.round(entry.endMs),
			text: value,
		});
	}
	captions.sort((a, b) => a.startMs - b.startMs);

	if (errors.length > 0) return { errors };
	return {
		errors,
		project: {
			version: EDIT_PROJECT_VERSION,
			title: text(raw.title)?.slice(0, 120) ?? "Untitled edit",
			format,
			sources,
			clips,
			captions,
			...(text(raw.notes) ? { notes: text(raw.notes) } : {}),
		},
	};
}

/** How much timeline a clip spans: its source length, whatever its speed. */
export function clipTimelineMs(clip: EditClip): number {
	return clip.outMs - clip.inMs;
}

/** How long the edit actually plays, with every clip's speed applied. */
export function projectDurationMs(project: EditProject): number {
	return Math.round(
		project.clips.reduce((total, clip) => total + (clip.outMs - clip.inMs) / clip.speed, 0),
	);
}

/** One stretch of a highlighted range, located inside its source footage. */
export interface SourceSpan {
	clipId: string;
	sourceId: string;
	sourcePath: string;
	/** Timeline range this span covers. */
	timelineStartMs: number;
	timelineEndMs: number;
	/** The same range in the source file. */
	sourceStartMs: number;
	sourceEndMs: number;
}

/**
 * Translate a highlighted timeline range into the source footage under it.
 * A highlight that straddles a cut yields one span per clip it touches, so
 * Claude can tell "redo this" apart from "redo the transition here".
 */
export function locateTimelineRange(
	project: EditProject,
	startMs: number,
	endMs: number,
): SourceSpan[] {
	const sourceById = new Map(project.sources.map((source) => [source.id, source]));
	const from = Math.max(0, Math.min(startMs, endMs));
	const to = Math.max(startMs, endMs);
	const spans: SourceSpan[] = [];
	let clipStart = 0;
	for (const clip of project.clips) {
		const clipEnd = clipStart + clipTimelineMs(clip);
		const overlapStart = Math.max(from, clipStart);
		const overlapEnd = Math.min(to, clipEnd);
		const source = sourceById.get(clip.sourceId);
		if (source && overlapEnd > overlapStart) {
			spans.push({
				clipId: clip.id,
				sourceId: source.id,
				sourcePath: source.path,
				timelineStartMs: overlapStart,
				timelineEndMs: overlapEnd,
				sourceStartMs: Math.round(clip.inMs + (overlapStart - clipStart)),
				sourceEndMs: Math.round(clip.inMs + (overlapEnd - clipStart)),
			});
		}
		clipStart = clipEnd;
	}
	return spans;
}

/** `m:ss.s` — the timecode style used in every message to Claude. */
export function formatTimecode(ms: number): string {
	const totalSeconds = Math.max(0, ms) / 1000;
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds - minutes * 60;
	return `${minutes}:${seconds.toFixed(1).padStart(4, "0")}`;
}
