// ── One conversational turn with either agent ─────────────────────────────
//
// Claude Code and Codex differ in flags, event shapes, and how they resume a
// conversation; callers should not have to care. A turn is: this prompt, in
// this folder, continuing this conversation if there is one, with these
// images in view. What comes back is the agent's reply and the id to resume
// next time — both CLIs hand out a new id after a resume, so callers must
// always keep the latest.

import { AGENTS, type AgentId } from "./agents";
import { runCodex } from "./codexSession";
import type { ClaudeActivity } from "./events";
import { type RunClaudeResult, runClaude } from "./session";

export interface AgentTurnOptions {
	agent: AgentId;
	binaryPath: string;
	root: string;
	prompt: string;
	/** Claude is always pinned; Codex only when the user chose one. */
	model?: string;
	resumeSessionId?: string;
	/**
	 * Absolute image paths for the model to look at. Codex receives them as
	 * attachments; Claude is told the paths and opens them with Read.
	 */
	images?: string[];
	/** Claude only: narrow shell grants such as `Bash(./ffmpeg:*)`. */
	extraAllowedTools?: string[];
	timeoutMs?: number;
	signal?: AbortSignal;
	onActivity?: (activity: ClaudeActivity) => void;
}

export interface AgentTurnResult extends RunClaudeResult {
	/** The conversation to resume on the next turn. */
	sessionId?: string;
}

/** A pruned or unknown conversation; the turn is retried fresh. */
const LOST_CONVERSATION = /no conversation found|session.*not found|no (recorded )?session/i;

async function runOnce(
	options: AgentTurnOptions,
	resumeSessionId: string | undefined,
): Promise<AgentTurnResult> {
	let sessionId: string | undefined;
	let lastText: string | undefined;
	const onActivity = (activity: ClaudeActivity) => {
		if (activity.kind === "started" && activity.sessionId) sessionId = activity.sessionId;
		if (activity.kind === "text") lastText = activity.text;
		options.onActivity?.(activity);
	};
	const common = {
		binaryPath: options.binaryPath,
		workspace: { root: options.root },
		prompt: options.prompt,
		onActivity,
		...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
		...(options.signal ? { signal: options.signal } : {}),
		...(resumeSessionId ? { resumeSessionId } : {}),
	};
	const result =
		options.agent === "codex"
			? await runCodex({
					...common,
					...(options.model ? { model: options.model } : {}),
					...(options.images?.length ? { images: options.images } : {}),
				})
			: await runClaude({
					...common,
					model: options.model || AGENTS.claude.defaultModel,
					...(options.extraAllowedTools ? { extraAllowedTools: options.extraAllowedTools } : {}),
				});
	// Claude closes with a result envelope that carries its reply. Codex has no
	// such envelope: its reply is simply the last message before the turn ends.
	const summary = result.summary ?? (result.ok ? lastText : undefined);
	return { ...result, ...(summary ? { summary } : {}), ...(sessionId ? { sessionId } : {}) };
}

export async function runAgentTurn(options: AgentTurnOptions): Promise<AgentTurnResult> {
	const result = await runOnce(options, options.resumeSessionId);
	if (
		options.resumeSessionId &&
		!result.ok &&
		!result.cancelled &&
		LOST_CONVERSATION.test(result.error ?? "")
	) {
		return await runOnce(options, undefined);
	}
	return result;
}
