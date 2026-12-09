// ── AI Creator IPC ───────────────────────────────────────────────────────
//
// The creator window is a chat plus a viewer. It never sees a binary path or
// spawns anything: it sends messages and marks, and receives sessions. Files
// to attach come from a dialog shown here, never from a path the page made up.

import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { AGENTS, toAgentId } from "../claude-runtime/agents";
import {
	attachToCreatorSession,
	type CreatorSession,
	cancelCreatorTurn,
	createCreatorSession,
	discardCreatorSession,
	getCreatorFrame,
	getCreatorSession,
	initializeCreatorSessions,
	listCreatorSessions,
	removeCreatorAttachment,
	sendCreatorMessage,
	sessionMediaPath,
	setCreatorAgent,
} from "../claude-runtime/create/creatorSession";
import { sanitizeMarks } from "../claude-runtime/create/creatorWorkspace";
import { detectAgents } from "../claude-runtime/detect";

function broadcast(channel: string, payload: unknown) {
	for (const win of BrowserWindow.getAllWindows()) {
		if (!win.isDestroyed()) win.webContents.send(channel, payload);
	}
}

function fail(error: unknown) {
	return { success: false as const, error: error instanceof Error ? error.message : String(error) };
}

function ok(session: CreatorSession) {
	return { success: true as const, session };
}

/** Claude models we list; Codex always lets the CLI choose. */
function toClaudeModel(value: unknown): string {
	return AGENTS.claude.models.some((model) => model.id === value)
		? (value as string)
		: AGENTS.claude.defaultModel;
}

export function registerCreatorHandlers(
	openInEditor: (videoPath: string, title: string) => void,
): void {
	initializeCreatorSessions(path.join(app.getPath("userData"), "ai-creator"), {
		onSession: (session) => broadcast("creator-session", session),
		onActivity: (sessionId, activity) => broadcast("creator-activity", { sessionId, activity }),
	});

	ipcMain.handle("agent-detect", async () => {
		try {
			return { success: true, agents: await detectAgents() };
		} catch (error) {
			return fail(error);
		}
	});

	ipcMain.handle("creator-create", async (_event, input: { agent?: unknown; model?: unknown }) => {
		try {
			const agent = toAgentId(input?.agent);
			return ok(await createCreatorSession({ agent, model: toClaudeModel(input?.model) }));
		} catch (error) {
			return fail(error);
		}
	});

	ipcMain.handle(
		"creator-set-agent",
		(_event, sessionId: string, input: { agent?: unknown; model?: unknown }) => {
			try {
				return ok(setCreatorAgent(sessionId, toAgentId(input?.agent), toClaudeModel(input?.model)));
			} catch (error) {
				return fail(error);
			}
		},
	);

	ipcMain.handle(
		"creator-send",
		async (_event, sessionId: string, input: { text?: unknown; marks?: unknown }) => {
			try {
				const text = typeof input?.text === "string" ? input.text.slice(0, 12_000) : "";
				return ok(
					await sendCreatorMessage(sessionId, { text, marks: sanitizeMarks(input?.marks) }),
				);
			} catch (error) {
				return fail(error);
			}
		},
	);

	ipcMain.handle("creator-attach", async (event, sessionId: string) => {
		try {
			const parent = BrowserWindow.fromWebContents(event.sender);
			const options = {
				title: "Attach files for the AI",
				properties: ["openFile", "multiSelections"] as Array<"openFile" | "multiSelections">,
			};
			const picked = parent
				? await dialog.showOpenDialog(parent, options)
				: await dialog.showOpenDialog(options);
			if (picked.canceled || picked.filePaths.length === 0) {
				return { success: false as const, cancelled: true };
			}
			return ok(attachToCreatorSession(sessionId, picked.filePaths));
		} catch (error) {
			return fail(error);
		}
	});

	ipcMain.handle("creator-remove-attachment", (_event, sessionId: string, relPath: string) => {
		try {
			return ok(removeCreatorAttachment(sessionId, String(relPath)));
		} catch (error) {
			return fail(error);
		}
	});

	ipcMain.handle(
		"creator-frame",
		async (_event, sessionId: string, relPath: string, atMs?: number) => {
			try {
				const ms = Number(atMs);
				return {
					success: true as const,
					dataUrl: await getCreatorFrame(
						sessionId,
						String(relPath),
						Number.isFinite(ms) ? Math.max(0, ms) : undefined,
					),
				};
			} catch (error) {
				return fail(error);
			}
		},
	);

	ipcMain.handle("creator-open-in-editor", (_event, sessionId: string, relPath: string) => {
		try {
			const session = getCreatorSession(sessionId);
			if (!session) return fail("That conversation no longer exists.");
			const file = sessionMediaPath(session, String(relPath));
			openInEditor(file, path.parse(file).name);
			return { success: true as const };
		} catch (error) {
			return fail(error);
		}
	});

	ipcMain.handle("creator-reveal", (_event, sessionId: string, relPath?: string) => {
		try {
			const session = getCreatorSession(sessionId);
			if (!session) return fail("That conversation no longer exists.");
			if (relPath) shell.showItemInFolder(sessionMediaPath(session, String(relPath)));
			else void shell.openPath(session.root);
			return { success: true as const };
		} catch (error) {
			return fail(error);
		}
	});

	ipcMain.handle("creator-get", (_event, sessionId: string) => {
		const session = getCreatorSession(sessionId);
		return session ? ok(structuredClone(session)) : fail("That conversation no longer exists.");
	});

	ipcMain.handle("creator-list", () => ({ success: true, sessions: listCreatorSessions() }));

	ipcMain.handle("creator-cancel", (_event, sessionId: string) => ({
		success: cancelCreatorTurn(sessionId),
	}));

	ipcMain.handle("creator-discard", (_event, sessionId: string) => {
		discardCreatorSession(sessionId);
		return { success: true };
	});
}
