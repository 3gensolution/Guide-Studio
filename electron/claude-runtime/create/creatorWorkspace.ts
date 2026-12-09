// ── AI Creator session folder ─────────────────────────────────────────────
//
// Guide Studio is not the engine here. The user talks to Claude or ChatGPT
// (through Codex) the way they would in their own chat; the agent makes
// whatever it decides to make, however it likes, in this folder; Guide Studio
// shows what appears and lets the user point at it.
//
//   <userData>/ai-creator/<sessionId>/
//     AGENTS.md  CLAUDE.md     what this place is (facts, not a template)
//     inputs/                  files the user attached
//     marks/                   frames the user marked, their box drawn in red
//     ffmpeg  ffprobe          guarded wrappers (see edit/toolGuard.ts)
//     .guide/                  Guide Studio's own state
//     …everything else         the agent's
//
// Everything here is pure so the wording and the media scan are testable.

import fs from "node:fs";
import path from "node:path";
import type { AgentId } from "../agents";
import { formatTimecode } from "../edit/editProject";
import { clampBox, type HighlightBox } from "../edit/editTurn";
import type { SessionToolName } from "../edit/toolGuard";

export const INPUTS_DIR = "inputs";
export const MARKS_DIR = "marks";
export const STATE_DIR = ".guide";

export type MediaKind = "video" | "image" | "audio";

const KINDS: Record<string, MediaKind> = {
	".mp4": "video",
	".mov": "video",
	".m4v": "video",
	".webm": "video",
	".mkv": "video",
	".gif": "image",
	".png": "image",
	".jpg": "image",
	".jpeg": "image",
	".webp": "image",
	".svg": "image",
	".mp3": "audio",
	".wav": "audio",
	".m4a": "audio",
	".aac": "audio",
	".ogg": "audio",
};

export function mediaKind(filePath: string): MediaKind | undefined {
	return KINDS[path.extname(filePath).toLowerCase()];
}

export interface MediaFile {
	/** Relative to the session folder, with forward slashes. */
	path: string;
	kind: MediaKind;
	sizeBytes: number;
	modifiedMs: number;
	/** The user attached it, rather than the agent making it. */
	attached: boolean;
}

/** Folders that are Guide Studio's, the agent's tooling, or too big to walk. */
const SKIP_DIRS = new Set([STATE_DIR, ".claude", ".codex", ".git", "node_modules", MARKS_DIR]);
const MAX_FILES = 400;
const MAX_DEPTH = 5;

/** Every playable file in the session, newest first. */
export function listMedia(root: string): MediaFile[] {
	const found: MediaFile[] = [];
	const walk = (dir: string, depth: number) => {
		if (depth > MAX_DEPTH || found.length >= MAX_FILES) return;
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (found.length >= MAX_FILES) return;
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith(".")) walk(full, depth + 1);
				continue;
			}
			const kind = entry.isFile() ? mediaKind(entry.name) : undefined;
			if (!kind) continue;
			let stat: fs.Stats;
			try {
				stat = fs.statSync(full);
			} catch {
				continue;
			}
			// A file still being written is often a few bytes; show it once it has a body.
			if (stat.size < 64) continue;
			const rel = path.relative(root, full).split(path.sep).join("/");
			found.push({
				path: rel,
				kind,
				sizeBytes: stat.size,
				modifiedMs: Math.round(stat.mtimeMs),
				attached: rel.startsWith(`${INPUTS_DIR}/`),
			});
		}
	};
	walk(root, 0);
	return found.sort((a, b) => b.modifiedMs - a.modifiedMs);
}

/** AGENTS.md (Codex) and CLAUDE.md (Claude Code): where they are, nothing about how to work. */
export function buildAgentDoc(agent: AgentId, tools: SessionToolName[]): string {
	const ffmpeg =
		tools.length > 0
			? `${tools.map((tool) => `\`./${tool}\``).join(" and ")} are in this folder`
			: "ffmpeg was not found on this machine";
	const toolLine =
		agent === "codex"
			? `You have a shell sandboxed to this folder, with no network. ${ffmpeg} if ffmpeg is not on your PATH.`
			: `You have Read, Write, Edit, Glob and Grep, and ${ffmpeg}. They take paths inside this folder only, one command at a time (no pipes, \`&&\` or redirects); no other shell commands run, and there is no network. You can look at images by Reading them.`;
	return `# Guide Studio

The user is talking to you through Guide Studio's AI Creator. Guide Studio
is only a viewer: every video, image and audio file you save in this folder
appears on their screen, newest first, where they can play it, mark a moment
or region, and send that back to you. It does not render, template or
post-process anything — what you make is exactly what they see.

- Files the user attaches arrive in \`${INPUTS_DIR}/\`.
- When the user marks something you get the file, the time, their note, and
  a screenshot in \`${MARKS_DIR}/\` with their box drawn in red.
- Save your work anywhere in this folder except \`${STATE_DIR}/\`. Video plays
  best as H.264 MP4 (yuv420p).
- ${toolLine}

How you make things is up to you.
`;
}

/** A mark as the renderer sends it: something on screen the user pointed at. */
export interface CreatorMark {
	/** The media file, relative to the session folder. */
	file: string;
	/** Where in a video or audio file; absent for an image. */
	atMs?: number;
	startMs?: number;
	endMs?: number;
	box?: HighlightBox;
	note?: string;
}

/** A mark once Guide Studio has saved its frame. */
export interface PreparedMark extends CreatorMark {
	/** Relative to the session folder. */
	framePath?: string;
}

function describeMark(mark: PreparedMark, index: number): string {
	const where =
		mark.startMs !== undefined && mark.endMs !== undefined
			? ` ${formatTimecode(mark.startMs)}–${formatTimecode(mark.endMs)}`
			: mark.atMs !== undefined
				? ` at ${formatTimecode(mark.atMs)}`
				: "";
	const lines = [`${index + 1}. ${mark.file}${where}${mark.note ? ` — "${mark.note}"` : ""}`];
	if (mark.framePath) {
		lines.push(
			`   screenshot: ${mark.framePath}${mark.box ? " (the part they mean is boxed in red)" : ""}`,
		);
	}
	return lines.join("\n");
}

export interface CreatorPromptInput {
	text: string;
	marks?: PreparedMark[];
	/** Files attached since the last turn, relative to the session folder. */
	attachments?: string[];
}

/** The user's words, plus only what Guide Studio knows and the agent cannot see. */
export function buildCreatorPrompt(input: CreatorPromptInput): string {
	const marks = input.marks ?? [];
	const attachments = input.attachments ?? [];
	const parts: string[] = [];
	const text = input.text.trim();
	if (text) parts.push(text);
	else if (marks.length > 0) parts.push("Please fix the parts I marked.");
	if (attachments.length > 0) {
		parts.push("", "I attached:", ...attachments.map((file) => `- ${file}`));
	}
	if (marks.length > 0) {
		parts.push("", "I marked:", ...marks.map((mark, index) => describeMark(mark, index)));
	}
	return parts.join("\n");
}

/** Narrow marks from IPC. Files must stay inside the session folder. */
export function sanitizeMarks(raw: unknown): CreatorMark[] {
	if (!Array.isArray(raw)) return [];
	const marks: CreatorMark[] = [];
	for (const entry of raw.slice(0, 12)) {
		if (!entry || typeof entry !== "object") continue;
		const value = entry as Record<string, unknown>;
		const file = typeof value.file === "string" ? value.file.replace(/\\/g, "/") : "";
		if (
			!file ||
			file.startsWith("/") ||
			/^[A-Za-z]:/.test(file) ||
			file.split("/").includes("..")
		) {
			continue;
		}
		const ms = (key: string) => {
			const number = Number(value[key]);
			return Number.isFinite(number) && number >= 0 ? Math.round(number) : undefined;
		};
		const box = value.box as Record<string, unknown> | undefined;
		const validBox =
			box &&
			["x", "y", "width", "height"].every(
				(key) => typeof box[key] === "number" && Number.isFinite(box[key] as number),
			)
				? clampBox(box as { x: number; y: number; width: number; height: number })
				: undefined;
		const startMs = ms("startMs");
		const endMs = ms("endMs");
		const atMs = ms("atMs");
		const note = typeof value.note === "string" ? value.note.trim().slice(0, 500) : "";
		marks.push({
			file,
			...(atMs !== undefined ? { atMs } : {}),
			...(startMs !== undefined && endMs !== undefined && endMs > startMs
				? { startMs, endMs }
				: {}),
			...(validBox ? { box: validBox } : {}),
			...(note ? { note } : {}),
		});
	}
	return marks;
}
