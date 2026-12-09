// What a coding agent is doing right now, in one line for a chat bubble.
// Shared by every place that streams Claude Code or Codex activity.

import type { ClaudeActivity } from "../../../electron/claude-runtime/events";

export function describeAgentActivity(activity: ClaudeActivity): string | null {
	switch (activity.kind) {
		case "tool":
			if (activity.tool === "Bash" || activity.tool === "Shell") {
				return `Running ${activity.detail ?? "a command"}`;
			}
			return `${activity.tool}${activity.detail ? ` ${activity.detail}` : ""}`;
		case "text":
			return activity.text.split("\n")[0].slice(0, 140);
		case "log":
			return activity.text.slice(0, 140);
		case "started":
			return "Getting started…";
		default:
			return null;
	}
}

/** `m:ss` for lengths and timestamps in chat. */
export function formatClock(ms: number): string {
	const total = Math.max(0, Math.round(ms / 1000));
	return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
