// ── AI Creator sessions ───────────────────────────────────────────────────
//
// A chat with Claude Code or Codex (ChatGPT) in a folder of its own. The
// agent does everything — plans, writes, renders, in whatever way it wants;
// Guide Studio keeps the conversation going, shows every file that appears,
// and turns "this bit, here" into a screenshot the agent can see.

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AGENTS, type AgentId, agentLabel } from "../agents";
import { runAgentTurn } from "../agentTurn";
import { detectAgent, notInstalledMessage } from "../detect";
import { cloneIntoSession } from "../edit/editWorkspace";
import { installSessionTools, type SessionToolName, sessionToolGrants } from "../edit/toolGuard";
import type { ClaudeActivity } from "../events";
import { extractFrame, frameDataUrl, resolveSessionTools } from "../media";
import { importCodexImages } from "./codexImages";
import {
	buildAgentDoc,
	buildCreatorPrompt,
	type CreatorMark,
	INPUTS_DIR,
	listMedia,
	MARKS_DIR,
	type MediaFile,
	mediaKind,
	type PreparedMark,
	STATE_DIR,
} from "./creatorWorkspace";

/** A creative turn can render minutes of video; give it room. */
const TURN_TIMEOUT_MS = 30 * 60 * 1000;

export type CreatorStatus = "idle" | "working" | "error";

export interface CreatorMessage {
	id: string;
	role: "user" | "assistant" | "notice";
	text: string;
	at: number;
	marks?: CreatorMark[];
	attachments?: string[];
	costUsd?: number;
}

export interface CreatorSession {
	id: string;
	title: string;
	root: string;
	agent: AgentId;
	/** Claude: the pinned model. Codex: empty, so the CLI picks. */
	model: string;
	createdAt: number;
	updatedAt: number;
	status: CreatorStatus;
	agentSessionId?: string;
	messages: CreatorMessage[];
	media: MediaFile[];
	/** Attached since the last turn; mentioned in the next message. */
	pendingAttachments: string[];
	tools: SessionToolName[];
	error?: string;
}

export interface CreatorEvents {
	onSession: (session: CreatorSession) => void;
	onActivity: (sessionId: string, activity: ClaudeActivity) => void;
}

let baseDir = "";
const sessions = new Map<string, CreatorSession>();
const running = new Map<string, AbortController>();
const silent = () => undefined;
let events: CreatorEvents = { onSession: silent, onActivity: silent };

function statePath(root: string) {
	return path.join(root, STATE_DIR, "session.json");
}

function publish(session: CreatorSession) {
	session.updatedAt = Date.now();
	try {
		fs.writeFileSync(statePath(session.root), `${JSON.stringify(session, null, 2)}\n`, "utf8");
	} catch {
		/* the folder was removed under us */
	}
	events.onSession(structuredClone(session));
}

export function initializeCreatorSessions(directory: string, handlers: CreatorEvents): void {
	baseDir = directory;
	events = handlers;
	fs.mkdirSync(baseDir, { recursive: true });
	for (const name of fs.readdirSync(baseDir)) {
		try {
			const session = JSON.parse(
				fs.readFileSync(statePath(path.join(baseDir, name)), "utf8"),
			) as CreatorSession;
			if (session.status === "working") session.status = "idle";
			session.media = listMedia(session.root);
			sessions.set(session.id, session);
		} catch {
			/* not a session folder */
		}
	}
}

export function listCreatorSessions(): CreatorSession[] {
	return [...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

function requireSession(id: string): CreatorSession {
	const session = sessions.get(id);
	if (!session) throw new Error("That conversation no longer exists.");
	return session;
}

export function getCreatorSession(id: string): CreatorSession | undefined {
	const session = sessions.get(id);
	if (session) session.media = listMedia(session.root);
	return session;
}

export async function createCreatorSession(input: {
	agent: AgentId;
	model?: string;
}): Promise<CreatorSession> {
	if (!baseDir) throw new Error("The AI Creator is not initialised.");
	const id = randomUUID();
	const root = path.join(baseDir, id);
	for (const dir of [INPUTS_DIR, MARKS_DIR, STATE_DIR]) {
		fs.mkdirSync(path.join(root, dir), { recursive: true });
	}
	const tools = installSessionTools(root, await resolveSessionTools());
	// Both files, whichever agent starts: the user can switch agents mid-session.
	fs.writeFileSync(path.join(root, "CLAUDE.md"), buildAgentDoc("claude", tools), "utf8");
	fs.writeFileSync(path.join(root, "AGENTS.md"), buildAgentDoc("codex", tools), "utf8");
	const session: CreatorSession = {
		id,
		title: "New conversation",
		root,
		agent: input.agent,
		model: input.agent === "claude" ? input.model || AGENTS.claude.defaultModel : "",
		createdAt: Date.now(),
		updatedAt: Date.now(),
		status: "idle",
		messages: [],
		media: [],
		pendingAttachments: [],
		tools,
	};
	sessions.set(id, session);
	publish(session);
	return structuredClone(session);
}

/** Switch which agent answers next. The new one starts its own conversation. */
export function setCreatorAgent(sessionId: string, agent: AgentId, model?: string): CreatorSession {
	const session = requireSession(sessionId);
	if (running.has(sessionId)) throw new Error("Wait for the current reply to finish.");
	if (session.agent !== agent) {
		session.agent = agent;
		session.agentSessionId = undefined;
		session.messages.push({
			id: randomUUID(),
			role: "notice",
			text: `Switched to ${agent === "codex" ? "ChatGPT (Codex)" : "Claude"}. It can see everything in this conversation's folder, but not the chat so far.`,
			at: Date.now(),
		});
	}
	session.model = agent === "claude" ? model || session.model || AGENTS.claude.defaultModel : "";
	publish(session);
	return structuredClone(session);
}

/** Copy files the user picked into inputs/. Originals are never touched. */
export function attachToCreatorSession(sessionId: string, filePaths: string[]): CreatorSession {
	const session = requireSession(sessionId);
	const inputs = path.join(session.root, INPUTS_DIR);
	for (const filePath of filePaths) {
		if (!fs.statSync(filePath, { throwIfNoEntry: false })?.isFile()) continue;
		const parsed = path.parse(filePath);
		let name = parsed.base;
		for (let n = 2; fs.existsSync(path.join(inputs, name)); n++)
			name = `${parsed.name}-${n}${parsed.ext}`;
		cloneIntoSession(filePath, path.join(inputs, name));
		session.pendingAttachments.push(`${INPUTS_DIR}/${name}`);
	}
	session.media = listMedia(session.root);
	publish(session);
	return structuredClone(session);
}

export function removeCreatorAttachment(sessionId: string, relPath: string): CreatorSession {
	const session = requireSession(sessionId);
	if (session.pendingAttachments.includes(relPath)) {
		session.pendingAttachments = session.pendingAttachments.filter((file) => file !== relPath);
		fs.rmSync(path.join(session.root, relPath), { force: true });
		session.media = listMedia(session.root);
		publish(session);
	}
	return structuredClone(session);
}

/** Resolve a session-relative media path, refusing anything outside the folder. */
export function sessionMediaPath(session: CreatorSession, relPath: string): string {
	const full = path.resolve(session.root, relPath);
	if (!full.startsWith(path.resolve(session.root) + path.sep)) {
		throw new Error("That file is outside this conversation.");
	}
	if (!fs.existsSync(full)) throw new Error("That file no longer exists.");
	return full;
}

/** A still of a media file for the user to draw on. */
export async function getCreatorFrame(
	sessionId: string,
	relPath: string,
	atMs?: number,
): Promise<string> {
	const session = requireSession(sessionId);
	const input = sessionMediaPath(session, relPath);
	const dataUrl = await frameDataUrl(
		input,
		path.join(session.root, STATE_DIR, "frame.jpg"),
		mediaKind(input) === "video" ? (atMs ?? 0) : undefined,
	);
	if (!dataUrl) throw new Error("Could not read a frame from that file.");
	return dataUrl;
}

async function prepareMarks(
	session: CreatorSession,
	marks: CreatorMark[],
): Promise<PreparedMark[]> {
	const turn = session.messages.length;
	const prepared: PreparedMark[] = [];
	for (const [index, mark] of marks.entries()) {
		let input: string;
		try {
			input = sessionMediaPath(session, mark.file);
		} catch {
			continue;
		}
		const kind = mediaKind(input);
		const framePath = `${MARKS_DIR}/turn-${turn}-${index + 1}.jpg`;
		const saved =
			kind === "video" || kind === "image"
				? await extractFrame(input, path.join(session.root, framePath), {
						...(kind === "video" ? { atMs: mark.atMs ?? mark.startMs ?? 0 } : {}),
						...(mark.box ? { box: mark.box } : {}),
					})
				: false;
		prepared.push({ ...mark, ...(saved ? { framePath } : {}) });
	}
	return prepared;
}

/** A conversation's title: the first thing the user asked for. */
function titleFrom(text: string): string {
	const line = text.trim().split("\n")[0] ?? "";
	return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line || "New conversation";
}

export async function sendCreatorMessage(
	sessionId: string,
	input: { text: string; marks?: CreatorMark[] },
): Promise<CreatorSession> {
	const session = requireSession(sessionId);
	if (running.has(sessionId)) throw new Error("Still working on the last message.");
	const marks = input.marks ?? [];
	const attachments = [...session.pendingAttachments];
	if (!input.text.trim() && marks.length === 0 && attachments.length === 0) {
		throw new Error("Type a message first.");
	}
	const installation = await detectAgent(session.agent);
	if (!installation.installed || !installation.binaryPath) {
		throw new Error(installation.error ?? notInstalledMessage(session.agent));
	}

	const controller = new AbortController();
	running.set(sessionId, controller);
	if (session.messages.every((message) => message.role !== "user") && input.text.trim()) {
		session.title = titleFrom(input.text);
	}
	session.messages.push({
		id: randomUUID(),
		role: "user",
		text: input.text.trim(),
		at: Date.now(),
		...(marks.length > 0 ? { marks } : {}),
		...(attachments.length > 0 ? { attachments } : {}),
	});
	session.pendingAttachments = [];
	session.status = "working";
	session.error = undefined;
	publish(session);

	// Show files the moment the agent writes them, not only when it finishes.
	let refresh: NodeJS.Timeout | undefined;
	let watcher: fs.FSWatcher | undefined;
	try {
		watcher = fs.watch(session.root, { recursive: true }, (_event, fileName) => {
			if (!fileName || !mediaKind(String(fileName))) return;
			clearTimeout(refresh);
			refresh = setTimeout(() => {
				session.media = listMedia(session.root);
				publish(session);
			}, 400);
		});
	} catch {
		/* recursive watch is unavailable on some Linux setups; the end-of-turn scan covers it */
	}

	try {
		const prepared = await prepareMarks(session, marks);
		const prompt = buildCreatorPrompt({ text: input.text, marks: prepared, attachments });
		const images = [
			...prepared.flatMap((mark) => (mark.framePath ? [mark.framePath] : [])),
			...attachments.filter((file) => mediaKind(file) === "image"),
		].map((file) => path.join(session.root, file));

		const result = await runAgentTurn({
			agent: session.agent,
			binaryPath: installation.binaryPath,
			root: session.root,
			prompt,
			...(session.model ? { model: session.model } : {}),
			...(session.agentSessionId ? { resumeSessionId: session.agentSessionId } : {}),
			images,
			extraAllowedTools: sessionToolGrants(),
			timeoutMs: TURN_TIMEOUT_MS,
			signal: controller.signal,
			onActivity: (activity) => events.onActivity(sessionId, activity),
		});
		if (result.sessionId) session.agentSessionId = result.sessionId;
		if (session.agent === "codex" && result.sessionId) {
			try {
				await importCodexImages(session.root, result.sessionId);
			} catch (error) {
				events.onActivity(sessionId, {
					kind: "log",
					text: `Could not import generated images: ${error instanceof Error ? error.message : String(error)}`,
				});
			}
		}
		// A failed run's "summary" is the CLI's error envelope, not something the agent said.
		if (result.summary && result.ok) {
			session.messages.push({
				id: randomUUID(),
				role: "assistant",
				text: result.summary,
				at: Date.now(),
				...(result.costUsd !== undefined ? { costUsd: result.costUsd } : {}),
			});
		}
		if (!result.ok) {
			session.messages.push({
				id: randomUUID(),
				role: "notice",
				text: result.cancelled
					? "Stopped."
					: (result.error ?? `${agentLabel(session.agent)} stopped unexpectedly.`),
				at: Date.now(),
			});
		}
		session.status = "idle";
	} catch (error) {
		session.status = "error";
		session.error = error instanceof Error ? error.message : String(error);
	} finally {
		clearTimeout(refresh);
		watcher?.close();
		running.delete(sessionId);
		session.media = listMedia(session.root);
		publish(session);
	}
	return structuredClone(session);
}

export function cancelCreatorTurn(sessionId: string): boolean {
	const controller = running.get(sessionId);
	controller?.abort();
	return Boolean(controller);
}

export function discardCreatorSession(sessionId: string): void {
	cancelCreatorTurn(sessionId);
	const session = sessions.get(sessionId);
	sessions.delete(sessionId);
	if (session && path.dirname(path.resolve(session.root)) === path.resolve(baseDir)) {
		fs.rmSync(session.root, { recursive: true, force: true });
	}
}
