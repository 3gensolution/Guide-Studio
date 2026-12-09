// ── Claude edit sessions ──────────────────────────────────────────────────
//
// Guide Studio as Claude's video editor. The user chats with Claude Code;
// Claude does the editing with its own tools inside a session folder; Guide
// Studio watches `project.json` and draws it. One Claude conversation spans
// the whole session (`--resume`), so "make the intro shorter" means what the
// user meant three turns ago.
//
// Guide Studio's part is small on purpose:
//   - make the footage readable (clone it in, probe it, transcribe it)
//   - turn a highlight on the timeline into source times and a marked frame
//   - validate project.json after every turn, and ask Claude to repair it
//   - tell the editor whenever the cut changes

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { WHISPER_MODELS } from "../../../src/lib/ai/types";
import { cleanupTempAudio, extractAudio } from "../../ai/audioExtractor";
import { getModelStatus } from "../../ai/modelManager";
import { isWhisperAvailable, transcribe } from "../../ai/whisper";
import { AGENTS } from "../agents";
import { detectAgent, notInstalledMessage } from "../detect";
import type { ClaudeActivity } from "../events";
import { extractFrame, frameDataUrl, resolveSessionTools } from "../media";
import { runClaude } from "../session";
import {
	type EditFormat,
	type EditProject,
	type EditSource,
	locateTimelineRange,
	projectDurationMs,
	validateEditProject,
} from "./editProject";
import {
	buildOpeningContext,
	buildRepairPrompt,
	buildTurnPrompt,
	type EditHighlight,
	locateHighlights,
	type PreparedHighlight,
} from "./editTurn";
import {
	cloneIntoSession,
	createEditWorkspace,
	type EditWorkspacePaths,
	editWorkspacePaths,
	initialProject,
	probeDurationMs,
	sourceIdFor,
	writeClaudeDoc,
	writeTranscriptIndex,
} from "./editWorkspace";
import { installSessionTools, type SessionToolName, sessionToolGrants } from "./toolGuard";

/** Editing turns render real video, so they get far longer than a storyboard run. */
const TURN_TIMEOUT_MS = 30 * 60 * 1000;
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"]);

export type EditSessionStatus = "indexing" | "idle" | "working" | "error";
export type TranscriptStatus = "pending" | "ready" | "unavailable";

export interface EditMessage {
	id: string;
	role: "user" | "assistant" | "notice";
	text: string;
	at: number;
	highlights?: EditHighlight[];
	costUsd?: number;
}

export interface EditSession {
	id: string;
	title: string;
	root: string;
	format: EditFormat;
	model: string;
	createdAt: number;
	updatedAt: number;
	status: EditSessionStatus;
	/** Claude Code's own conversation id, resumed on every turn. */
	claudeSessionId?: string;
	messages: EditMessage[];
	project?: EditProject;
	/** Problems in the project.json on disk, when it is not the one shown. */
	projectErrors?: string[];
	/** How long the current cut plays. */
	durationMs: number;
	tools: SessionToolName[];
	transcripts: Record<string, TranscriptStatus>;
	/** The user changed the cut by hand since Claude's last turn. */
	handEdited?: boolean;
	error?: string;
}

export interface EditSessionEvents {
	onSession: (session: EditSession) => void;
	onActivity: (sessionId: string, activity: ClaudeActivity) => void;
}

let baseDir = "";
const sessions = new Map<string, EditSession>();
const indexing = new Map<string, Promise<void>>();
const running = new Map<string, AbortController>();
/** Replaced by `initializeEditSessions`; until then events have nowhere to go. */
const silent = () => undefined;
let events: EditSessionEvents = { onSession: silent, onActivity: silent };

function statePath(root: string) {
	return path.join(editWorkspacePaths(root).stateDir, "session.json");
}

function persist(session: EditSession) {
	try {
		fs.writeFileSync(statePath(session.root), `${JSON.stringify(session, null, 2)}\n`, "utf8");
	} catch {
		/* the folder was removed under us; the in-memory copy still serves */
	}
}

function publish(session: EditSession) {
	session.updatedAt = Date.now();
	persist(session);
	events.onSession(structuredClone(session));
}

/** Load sessions from disk. Anything mid-turn when the app quit is idle now. */
export function initializeEditSessions(directory: string, handlers: EditSessionEvents): void {
	baseDir = directory;
	events = handlers;
	fs.mkdirSync(baseDir, { recursive: true });
	for (const name of fs.readdirSync(baseDir)) {
		try {
			const raw = JSON.parse(fs.readFileSync(statePath(path.join(baseDir, name)), "utf8"));
			const session = raw as EditSession;
			if (session.status === "working" || session.status === "indexing") {
				session.status = "idle";
				for (const [id, status] of Object.entries(session.transcripts ?? {})) {
					if (status === "pending") session.transcripts[id] = "unavailable";
				}
			}
			sessions.set(session.id, session);
		} catch {
			/* not a session folder */
		}
	}
}

export function listEditSessions(): EditSession[] {
	return [...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getEditSession(id: string): EditSession | undefined {
	return sessions.get(id);
}

async function pickWhisperModel(): Promise<string | undefined> {
	if (!(await isWhisperAvailable())) return undefined;
	const preferred = ["base", "small", "base.en", "tiny", "medium"];
	const ids = [
		...preferred,
		...WHISPER_MODELS.map((model) => model.id).filter((id) => !preferred.includes(id)),
	];
	for (const id of ids) {
		if (!WHISPER_MODELS.some((model) => model.id === id)) continue;
		if ((await getModelStatus(id)).downloaded) return id;
	}
	return undefined;
}

export interface CreateEditSessionInput {
	mediaPaths: string[];
	format?: EditFormat;
	model?: string;
	title?: string;
}

/**
 * Start a session: clone the footage in, write the contract and tools, show
 * the raw footage as the first cut, and transcribe in the background. The
 * first chat turn waits for transcription, so Claude always starts from it.
 */
export async function createEditSession(input: CreateEditSessionInput): Promise<EditSession> {
	if (!baseDir) throw new Error("Claude edit sessions are not initialised.");
	const files = input.mediaPaths.filter((filePath) => {
		try {
			return (
				fs.statSync(filePath).isFile() && VIDEO_EXTENSIONS.has(path.extname(filePath).toLowerCase())
			);
		} catch {
			return false;
		}
	});
	if (files.length === 0) throw new Error("Choose at least one video file to edit.");

	const id = randomUUID();
	const format = input.format ?? "landscape";
	const paths = createEditWorkspace({ baseDir, sessionId: id, format });
	const tools = await resolveSessionTools();
	const installed = installSessionTools(paths.root, tools);

	const taken = new Set<string>();
	const sources: EditSource[] = [];
	for (const filePath of files) {
		const sourceId = sourceIdFor(path.basename(filePath), taken);
		const relPath = `media/${sourceId}${path.extname(filePath).toLowerCase()}`;
		cloneIntoSession(filePath, path.join(paths.root, relPath));
		const durationMs = tools.ffprobe
			? await probeDurationMs(
					tools.ffprobe.binaryPath,
					path.join(paths.root, relPath),
					tools.ffprobe.env,
				)
			: undefined;
		sources.push({
			id: sourceId,
			path: relPath,
			label: path.basename(filePath),
			...(durationMs !== undefined ? { durationMs } : {}),
		});
	}

	const title = input.title?.trim() || path.parse(files[0]).name;
	const project = initialProject(title, format, sources);
	fs.writeFileSync(paths.projectPath, `${JSON.stringify(project, null, 2)}\n`, "utf8");

	const whisperModel = await pickWhisperModel();
	const session: EditSession = {
		id,
		title,
		root: paths.root,
		format,
		model: input.model || AGENTS.claude.defaultModel,
		createdAt: Date.now(),
		updatedAt: Date.now(),
		status: whisperModel ? "indexing" : "idle",
		messages: [],
		project,
		durationMs: projectDurationMs(project),
		tools: installed,
		transcripts: Object.fromEntries(
			sources.map((source) => [source.id, whisperModel ? "pending" : "unavailable"]),
		),
	};
	writeClaudeDoc(paths, { tools: installed, transcribed: Boolean(whisperModel), format });
	sessions.set(id, session);
	publish(session);

	if (whisperModel) {
		indexing.set(id, indexSources(session, paths, sources, whisperModel));
	}
	return structuredClone(session);
}

async function indexSources(
	session: EditSession,
	paths: EditWorkspacePaths,
	sources: EditSource[],
	modelId: string,
): Promise<void> {
	for (const source of sources) {
		let wavPath: string | undefined;
		try {
			wavPath = await extractAudio(path.join(paths.root, source.path));
			const { words } = await transcribe(wavPath, { modelId });
			writeTranscriptIndex(paths, source.id, words);
			session.transcripts[source.id] = "ready";
		} catch (error) {
			session.transcripts[source.id] = "unavailable";
			events.onActivity(session.id, {
				kind: "log",
				text: `No transcript for ${source.id}: ${error instanceof Error ? error.message : String(error)}`,
			});
		} finally {
			if (wavPath) await cleanupTempAudio(wavPath);
		}
		publish(session);
	}
	const transcribed = Object.values(session.transcripts).some((status) => status === "ready");
	writeClaudeDoc(paths, { tools: session.tools, transcribed, format: session.format });
	if (session.status === "indexing") session.status = "idle";
	indexing.delete(session.id);
	publish(session);
}

/** Read project.json and, when it validates, make it the cut on screen. */
function loadProject(session: EditSession): string[] {
	const paths = editWorkspacePaths(session.root);
	let raw: unknown;
	try {
		raw = JSON.parse(fs.readFileSync(paths.projectPath, "utf8"));
	} catch (error) {
		return [
			`project.json could not be read as JSON: ${error instanceof Error ? error.message : String(error)}`,
		];
	}
	const { project, errors } = validateEditProject(raw);
	const missing = project
		? project.sources
				.filter((source) => !fs.existsSync(path.join(session.root, source.path)))
				.map((source) => `sources "${source.id}": ${source.path} does not exist.`)
		: [];
	if (!project || missing.length > 0) return [...errors, ...missing];
	session.project = project;
	session.durationMs = projectDurationMs(project);
	session.title = project.title;
	return [];
}

/** Follow project.json while Claude works, so the timeline moves as it edits. */
function watchProject(session: EditSession): () => void {
	let timer: NodeJS.Timeout | undefined;
	let watcher: fs.FSWatcher | undefined;
	try {
		// Watch the folder, not the file: Write replaces the file, which would
		// leave a file watcher attached to the old inode.
		watcher = fs.watch(session.root, (_event, fileName) => {
			if (fileName !== "project.json") return;
			clearTimeout(timer);
			timer = setTimeout(() => {
				if (loadProject(session).length === 0) {
					session.projectErrors = undefined;
					publish(session);
				}
			}, 200);
		});
	} catch {
		/* the end-of-turn load still applies the cut */
	}
	return () => {
		clearTimeout(timer);
		watcher?.close();
	};
}

/** The source file and time under a timeline moment, or undefined past the end. */
function sourceAt(session: EditSession, timelineMs: number) {
	const span = session.project
		? locateTimelineRange(session.project, timelineMs, timelineMs + 1)[0]
		: undefined;
	return span
		? { input: path.join(session.root, span.sourcePath), atMs: span.sourceStartMs }
		: undefined;
}

/** The frame the user drew on, with their box burned in, for Claude to Read. */
async function extractHighlightFrame(
	session: EditSession,
	highlight: PreparedHighlight,
	index: number,
): Promise<string | undefined> {
	const source = sourceAt(session, highlight.frameAtMs ?? highlight.startMs);
	if (!source) return undefined;
	const relPath = `highlights/turn-${session.messages.length}-${index + 1}.jpg`;
	const ok = await extractFrame(source.input, path.join(session.root, relPath), {
		atMs: source.atMs,
		...(highlight.box ? { box: highlight.box } : {}),
	});
	return ok ? relPath : undefined;
}

/**
 * The raw source frame under a timeline moment, for the user to draw a box
 * on. Raw rather than the styled preview, so the box lands on the same
 * pixels Claude will look at.
 */
export async function getEditFrame(sessionId: string, timelineMs: number): Promise<string> {
	const session = sessions.get(sessionId);
	if (!session) throw new Error("That edit session no longer exists.");
	const source = sourceAt(session, Math.max(0, timelineMs));
	const dataUrl = source
		? await frameDataUrl(source.input, path.join(session.root, ".guide", "frame.jpg"), source.atMs)
		: undefined;
	if (!dataUrl) throw new Error("There is no footage at that point of the timeline.");
	return dataUrl;
}

export interface SendEditMessageInput {
	text: string;
	highlights?: EditHighlight[];
}

/**
 * One chat turn. Resolves when Claude has finished and the resulting cut has
 * been validated; progress streams through the activity and session events.
 */
export async function sendEditMessage(
	sessionId: string,
	input: SendEditMessageInput,
): Promise<EditSession> {
	const session = sessions.get(sessionId);
	if (!session) throw new Error("That edit session no longer exists.");
	if (running.has(sessionId)) throw new Error("Claude is still working on the last message.");
	const highlights = input.highlights ?? [];
	if (!input.text.trim() && highlights.length === 0) throw new Error("Type a message first.");

	const installation = await detectAgent("claude");
	if (!installation.installed || !installation.binaryPath) {
		throw new Error(installation.error ?? notInstalledMessage("claude"));
	}

	const controller = new AbortController();
	running.set(sessionId, controller);
	session.messages.push({
		id: randomUUID(),
		role: "user",
		text: input.text.trim(),
		at: Date.now(),
		...(highlights.length > 0 ? { highlights } : {}),
	});
	session.status = "working";
	session.error = undefined;
	publish(session);

	const stopWatching = watchProject(session);
	try {
		const pending = indexing.get(sessionId);
		if (pending) {
			events.onActivity(sessionId, { kind: "log", text: "Transcribing the footage first…" });
			await pending;
		}

		const prepared = locateHighlights(session.project, highlights);
		for (const [index, highlight] of prepared.entries()) {
			const framePath = await extractHighlightFrame(session, highlight, index);
			if (framePath) highlight.framePath = framePath;
		}

		let prompt = buildTurnPrompt({ text: input.text, highlights: prepared });
		if (session.handEdited) {
			prompt = `I changed project.json by hand since your last turn — read it again before editing.\n\n${prompt}`;
			session.handEdited = false;
		}
		if (!session.claudeSessionId && session.project) {
			prompt = `${buildOpeningContext({
				sources: session.project.sources.map((source) => ({
					...source,
					transcript: session.transcripts[source.id] === "ready",
				})),
			})}\n\n${prompt}`;
		}

		const run = async (turnPrompt: string) => {
			const options = {
				binaryPath: installation.binaryPath as string,
				workspace: { root: session.root },
				prompt: turnPrompt,
				model: session.model,
				timeoutMs: TURN_TIMEOUT_MS,
				signal: controller.signal,
				extraAllowedTools: sessionToolGrants(),
				onActivity: (activity: ClaudeActivity) => {
					if (activity.kind === "started" && activity.sessionId) {
						session.claudeSessionId = activity.sessionId;
					}
					events.onActivity(sessionId, activity);
				},
			};
			const resumed = session.claudeSessionId
				? await runClaude({ ...options, resumeSessionId: session.claudeSessionId })
				: await runClaude(options);
			// Claude Code forgets conversations it has pruned; start over rather than fail.
			if (!resumed.ok && /no conversation found/i.test(resumed.error ?? "")) {
				session.claudeSessionId = undefined;
				return await runClaude(options);
			}
			return resumed;
		};

		const result = await run(prompt);
		let errors = loadProject(session);
		// A failed run's "summary" is the CLI's error envelope, shown as a notice below instead.
		let reply = result.ok ? result.summary : undefined;
		let costUsd = result.costUsd;
		if (result.ok && errors.length > 0 && !controller.signal.aborted) {
			const repair = await run(buildRepairPrompt(errors));
			errors = loadProject(session);
			if (repair.summary) reply = [reply, repair.summary].filter(Boolean).join("\n\n");
			if (repair.costUsd !== undefined) costUsd = (costUsd ?? 0) + repair.costUsd;
		}

		session.projectErrors = errors.length > 0 ? errors : undefined;
		if (reply) {
			session.messages.push({
				id: randomUUID(),
				role: "assistant",
				text: reply,
				at: Date.now(),
				...(costUsd !== undefined ? { costUsd } : {}),
			});
		}
		if (!result.ok) {
			session.messages.push({
				id: randomUUID(),
				role: "notice",
				text: result.cancelled ? "Stopped." : (result.error ?? "Claude stopped unexpectedly."),
				at: Date.now(),
			});
		} else if (errors.length > 0) {
			session.messages.push({
				id: randomUUID(),
				role: "notice",
				text: "Claude's last change to the edit was not valid, so the previous cut is still showing.",
				at: Date.now(),
			});
		}
		session.status = "idle";
	} catch (error) {
		session.status = "error";
		session.error = error instanceof Error ? error.message : String(error);
	} finally {
		stopWatching();
		running.delete(sessionId);
		publish(session);
	}
	return structuredClone(session);
}

export function cancelEditTurn(sessionId: string): boolean {
	const controller = running.get(sessionId);
	controller?.abort();
	return Boolean(controller);
}

/**
 * The user changed the cut by hand in the editor. Write it back so Claude's
 * next turn starts from what the user sees, and note it in the conversation.
 */
export function saveEditProject(sessionId: string, raw: unknown): EditSession {
	const session = sessions.get(sessionId);
	if (!session) throw new Error("That edit session no longer exists.");
	if (running.has(sessionId)) throw new Error("Wait for Claude to finish before editing by hand.");
	const { project, errors } = validateEditProject(raw);
	if (!project) throw new Error(errors.join(" "));
	fs.writeFileSync(
		editWorkspacePaths(session.root).projectPath,
		`${JSON.stringify(project, null, 2)}\n`,
		"utf8",
	);
	loadProject(session);
	session.projectErrors = undefined;
	session.handEdited = true;
	session.messages.push({
		id: randomUUID(),
		role: "notice",
		text: "You edited the cut by hand. Claude will start from your version.",
		at: Date.now(),
	});
	publish(session);
	return structuredClone(session);
}

export function discardEditSession(sessionId: string): void {
	cancelEditTurn(sessionId);
	const session = sessions.get(sessionId);
	sessions.delete(sessionId);
	// Only ever remove a folder this module created.
	if (session && path.dirname(path.resolve(session.root)) === path.resolve(baseDir)) {
		fs.rmSync(session.root, { recursive: true, force: true });
	}
}
