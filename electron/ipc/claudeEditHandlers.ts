// ── Claude edit IPC ──────────────────────────────────────────────────────
//
// The renderer chats and draws; main owns the session folder, the Claude
// process, and the footage. Media paths come from a dialog shown here, or
// from the editor's own open project — never from a free-form string the
// page made up.

import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from "electron";
import { AGENTS } from "../claude-runtime/agents";
import { EDIT_FORMATS, type EditFormat } from "../claude-runtime/edit/editProject";
import {
	cancelEditTurn,
	createEditSession,
	discardEditSession,
	type EditSession,
	getEditFrame,
	getEditSession,
	initializeEditSessions,
	listEditSessions,
	saveEditProject,
	sendEditMessage,
} from "../claude-runtime/edit/editSession";
import { sanitizeHighlights } from "../claude-runtime/edit/editTurn";

function broadcast(channel: string, payload: unknown) {
	for (const win of BrowserWindow.getAllWindows()) {
		if (!win.isDestroyed()) win.webContents.send(channel, payload);
	}
}

function fail(error: unknown) {
	return { success: false as const, error: error instanceof Error ? error.message : String(error) };
}

function ok(session: EditSession) {
	return { success: true as const, session };
}

function toFormat(value: unknown): EditFormat {
	return EDIT_FORMATS.includes(value as EditFormat) ? (value as EditFormat) : "landscape";
}

/** Only models we list are passed to `--model`. */
function toModel(value: unknown): string {
	return AGENTS.claude.models.some((model) => model.id === value)
		? (value as string)
		: AGENTS.claude.defaultModel;
}

export function registerClaudeEditHandlers(): void {
	initializeEditSessions(path.join(app.getPath("userData"), "claude-edit"), {
		onSession: (session) => broadcast("claude-edit-session", session),
		onActivity: (sessionId, activity) => broadcast("claude-edit-activity", { sessionId, activity }),
	});

	ipcMain.handle(
		"claude-edit-create",
		async (
			event,
			input: { useEditorVideo?: string; format?: string; model?: string; title?: string } = {},
		) => {
			try {
				let mediaPaths: string[];
				if (typeof input.useEditorVideo === "string" && input.useEditorVideo) {
					mediaPaths = [input.useEditorVideo];
				} else {
					const options: OpenDialogOptions = {
						title: "Choose footage for Claude to edit",
						properties: ["openFile", "multiSelections"],
						filters: [{ name: "Video", extensions: ["mp4", "mov", "m4v", "webm", "mkv", "avi"] }],
					};
					const parent = BrowserWindow.fromWebContents(event.sender);
					const picked = parent
						? await dialog.showOpenDialog(parent, options)
						: await dialog.showOpenDialog(options);
					if (picked.canceled || picked.filePaths.length === 0) {
						return { success: false as const, cancelled: true, error: "No footage chosen." };
					}
					mediaPaths = picked.filePaths;
				}
				const session = await createEditSession({
					mediaPaths,
					format: toFormat(input.format),
					model: toModel(input.model),
					...(typeof input.title === "string" ? { title: input.title } : {}),
				});
				return ok(session);
			} catch (error) {
				return fail(error);
			}
		},
	);

	ipcMain.handle(
		"claude-edit-send",
		async (_event, sessionId: string, input: { text?: unknown; highlights?: unknown }) => {
			try {
				const text = typeof input?.text === "string" ? input.text.slice(0, 8000) : "";
				return ok(
					await sendEditMessage(sessionId, {
						text,
						highlights: sanitizeHighlights(input?.highlights),
					}),
				);
			} catch (error) {
				return fail(error);
			}
		},
	);

	ipcMain.handle("claude-edit-save-project", (_event, sessionId: string, project: unknown) => {
		try {
			return ok(saveEditProject(sessionId, project));
		} catch (error) {
			return fail(error);
		}
	});

	ipcMain.handle("claude-edit-frame", async (_event, sessionId: string, timelineMs: number) => {
		try {
			const ms = Number(timelineMs);
			if (!Number.isFinite(ms)) return fail("That is not a point on the timeline.");
			return { success: true as const, dataUrl: await getEditFrame(sessionId, ms) };
		} catch (error) {
			return fail(error);
		}
	});

	ipcMain.handle("claude-edit-get", (_event, sessionId: string) => {
		const session = getEditSession(sessionId);
		return session ? ok(session) : fail("That edit session no longer exists.");
	});

	ipcMain.handle("claude-edit-list", () => ({ success: true, sessions: listEditSessions() }));

	ipcMain.handle("claude-edit-cancel", (_event, sessionId: string) => ({
		success: cancelEditTurn(sessionId),
	}));

	ipcMain.handle("claude-edit-discard", (_event, sessionId: string) => {
		discardEditSession(sessionId);
		return { success: true };
	});
}
