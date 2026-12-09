// ── Claude edit panel ─────────────────────────────────────────────────────
//
// The user talks to Claude here; Claude edits the footage with its own tools
// and the editor around this panel shows the result as it lands. This panel
// is only the conversation: starting a session, sending messages with marked
// moments, and showing what Claude is doing. Applying the cut to the
// timeline is the editor's job (see claudeEdit.ts).

import {
	AlertTriangle,
	Bot,
	ChevronDown,
	CornerDownLeft,
	Crosshair,
	Film,
	FolderOpen,
	Loader2,
	MessageSquare,
	Plus,
	Square,
	Terminal,
	Trash2,
	User,
	X,
} from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { describeAgentActivity, formatClock as formatLength } from "@/lib/ai/agentActivity";
import type { AgentInstallation } from "../../../electron/claude-runtime/detect";
import type { EditSession } from "../../../electron/claude-runtime/edit/editSession";
import type { EditHighlight } from "../../../electron/claude-runtime/edit/editTurn";
import { MarkDialog } from "./MarkDialog";

interface DraftHighlight extends EditHighlight {
	/** Shown on the chip in the composer; never sent. */
	thumbnail?: string;
}

type Format = "landscape" | "vertical" | "square";

const MODELS = [
	{ id: "claude-opus-5", label: "Opus 5" },
	{ id: "claude-sonnet-5", label: "Sonnet 5" },
];

const FORMATS: Array<{ id: Format; label: string }> = [
	{ id: "landscape", label: "16:9" },
	{ id: "vertical", label: "9:16" },
	{ id: "square", label: "1:1" },
];

const SUGGESTIONS = [
	"Cut this down to a tight 2-minute highlight reel",
	"Remove the silences, ums and false starts",
	"Find the 3 best moments for vertical shorts",
];

interface ClaudeEditPanelProps {
	session: EditSession | null;
	onBind: (session: EditSession | null) => void;
	/** The file loaded in the editor, offered as "edit this video". */
	currentVideoSourcePath: string | null;
	currentTimeMs: number;
	timelineDurationMs: number;
	onSeek: (ms: number) => void;
	/** The provider-based chat, for people without Claude Code. */
	onOpenBasicChat: () => void;
}

export function ClaudeEditPanel({
	session,
	onBind,
	currentVideoSourcePath,
	currentTimeMs,
	timelineDurationMs,
	onSeek,
	onOpenBasicChat,
}: ClaudeEditPanelProps) {
	const [installation, setInstallation] = useState<AgentInstallation | null>(null);
	const [sessions, setSessions] = useState<EditSession[]>([]);
	const [showSessions, setShowSessions] = useState(false);
	const [format, setFormat] = useState<Format>("landscape");
	const [model, setModel] = useState(MODELS[0].id);
	const [starting, setStarting] = useState(false);
	const [input, setInput] = useState("");
	const [drafts, setDrafts] = useState<DraftHighlight[]>([]);
	const [markOpen, setMarkOpen] = useState(false);
	const [markAtMs, setMarkAtMs] = useState(0);
	const [activity, setActivity] = useState<string | null>(null);
	const [log, setLog] = useState<string[]>([]);
	const [showLog, setShowLog] = useState(false);
	const scrollRef = useRef<HTMLDivElement>(null);

	const sessionId = session?.id ?? null;
	const working = session?.status === "working";
	const indexing = session?.status === "indexing";

	useEffect(() => {
		let cancelled = false;
		void window.electronAPI.agentDetect().then((result) => {
			if (!cancelled)
				setInstallation(
					result.agents?.claude ?? { agent: "claude", installed: false, supportsFileSkills: false },
				);
		});
		void window.electronAPI.claudeEditList().then((result) => {
			if (!cancelled) setSessions(result.sessions ?? []);
		});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		if (!window.electronAPI.onClaudeEditActivity) return;
		return window.electronAPI.onClaudeEditActivity(({ sessionId: from, activity: next }) => {
			if (from !== sessionId) return;
			const line = describeAgentActivity(next);
			if (!line) return;
			setActivity(line);
			setLog((current) => [...current.slice(-59), line]);
		});
	}, [sessionId]);

	useEffect(() => {
		if (!working) setActivity(null);
	}, [working]);

	const messageCount = session?.messages.length ?? 0;
	// biome-ignore lint/correctness/useExhaustiveDependencies: follow each new message and step
	useEffect(() => {
		scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
	}, [messageCount, activity]);

	const start = useCallback(
		async (useEditorVideo?: string) => {
			setStarting(true);
			try {
				const result = await window.electronAPI.claudeEditCreate({
					...(useEditorVideo ? { useEditorVideo } : {}),
					format,
					model,
				});
				if (result.success && result.session) {
					setLog([]);
					setDrafts([]);
					onBind(result.session);
				} else if (!result.cancelled) {
					toast.error(result.error ?? "Could not start a Claude session.");
				}
			} finally {
				setStarting(false);
			}
		},
		[format, model, onBind],
	);

	const send = useCallback(
		async (text: string) => {
			if (!session || working) return;
			if (!text.trim() && drafts.length === 0) return;
			const highlights = drafts.map(({ thumbnail: _thumbnail, ...highlight }) => highlight);
			setInput("");
			setDrafts([]);
			setLog([]);
			const result = await window.electronAPI.claudeEditSend(session.id, { text, highlights });
			if (result.session) onBind(result.session);
			if (!result.success) toast.error(result.error ?? "Claude could not run.");
		},
		[session, working, drafts, onBind],
	);

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.key === "Enter" && !event.shiftKey) {
			event.preventDefault();
			void send(input);
		}
	};

	const openSession = async (id: string) => {
		setShowSessions(false);
		const result = await window.electronAPI.claudeEditGet(id);
		if (result.success && result.session) {
			setLog([]);
			setDrafts([]);
			onBind(result.session);
		}
	};

	const discard = async (id: string) => {
		await window.electronAPI.claudeEditDiscard(id);
		setSessions((current) => current.filter((entry) => entry.id !== id));
		if (id === sessionId) onBind(null);
	};

	const toggleSessions = async () => {
		if (!showSessions) {
			const result = await window.electronAPI.claudeEditList();
			setSessions(result.sessions ?? []);
		}
		setShowSessions((open) => !open);
	};

	const notInstalled = installation && !installation.installed;

	return (
		<div className="flex h-full min-h-0 flex-col">
			{/* Header */}
			<div className="flex items-center gap-2 border-b border-white/5 px-3 py-2.5">
				<div className="flex h-6 w-6 items-center justify-center rounded-lg border border-[#6E6BFF]/30 bg-[#6E6BFF]/10 text-[#6E6BFF]">
					<Bot size={13} />
				</div>
				<div className="min-w-0 flex-1">
					<div className="truncate text-xs font-medium text-white/90">
						{session ? session.title : "Claude"}
					</div>
					<div className="text-[10px] text-white/40">
						{session
							? `${formatLength(session.durationMs)} · ${session.model.replace("claude-", "").replace("-", " ")}`
							: "Claude edits, you watch"}
					</div>
				</div>
				<button
					type="button"
					onClick={() => void toggleSessions()}
					className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-1 text-[11px] text-white/45 hover:bg-white/5 hover:text-white/80"
				>
					Sessions <ChevronDown size={11} />
				</button>
			</div>

			{showSessions && (
				<div className="max-h-56 overflow-y-auto border-b border-white/5 bg-black/20 p-1.5">
					<button
						type="button"
						onClick={() => {
							setShowSessions(false);
							onBind(null);
						}}
						className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11px] text-[#9F9DFF] hover:bg-white/5"
					>
						<Plus size={12} /> New session
					</button>
					{sessions.length === 0 && (
						<div className="px-2 py-1.5 text-[11px] text-white/35">No sessions yet.</div>
					)}
					{sessions.map((entry) => (
						<div
							key={entry.id}
							className={`group flex items-center gap-2 rounded-md px-2 py-1.5 ${entry.id === sessionId ? "bg-white/5" : "hover:bg-white/5"}`}
						>
							<button
								type="button"
								onClick={() => void openSession(entry.id)}
								className="min-w-0 flex-1 text-left"
							>
								<div className="truncate text-[11px] text-white/80">{entry.title}</div>
								<div className="text-[10px] text-white/35">
									{formatLength(entry.durationMs)} · {entry.messages.length} messages
								</div>
							</button>
							<button
								type="button"
								onClick={() => void discard(entry.id)}
								className="rounded p-1 text-white/25 opacity-0 hover:bg-white/10 hover:text-red-300 group-hover:opacity-100"
								aria-label={`Delete ${entry.title}`}
							>
								<Trash2 size={11} />
							</button>
						</div>
					))}
				</div>
			)}

			{!session ? (
				<div className="flex-1 min-h-0 overflow-y-auto px-4 py-5">
					<div className="flex flex-col items-center gap-3 text-center">
						<div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#6E6BFF]/30 bg-[#6E6BFF]/10">
							<Bot size={22} className="text-[#6E6BFF]" />
						</div>
						<div className="text-sm font-medium text-white/90">Edit with Claude</div>
						<p className="max-w-[250px] text-xs leading-relaxed text-white/50">
							Claude watches your footage, cuts it with real ffmpeg, and the timeline here updates
							as it works. Mark any moment to have it redone.
						</p>
					</div>

					{installation === null ? (
						<div className="mt-5 flex justify-center text-white/40">
							<Loader2 size={14} className="animate-spin" />
						</div>
					) : notInstalled ? (
						<div className="mt-5 space-y-2 rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-[11px] text-white/70">
							<div className="flex items-center gap-1.5 font-medium text-amber-200">
								<AlertTriangle size={12} /> Claude Code is not installed
							</div>
							<p className="text-white/55">Install it once and sign in with your Claude account:</p>
							<code className="block rounded bg-black/40 px-2 py-1.5 font-mono text-[10px] text-white/80">
								npm install -g @anthropic-ai/claude-code
							</code>
							<code className="block rounded bg-black/40 px-2 py-1.5 font-mono text-[10px] text-white/80">
								claude
							</code>
							<button
								type="button"
								onClick={onOpenBasicChat}
								className="inline-flex items-center gap-1 pt-1 text-[#9F9DFF] hover:underline"
							>
								<MessageSquare size={11} /> Use the basic AI chat instead
							</button>
						</div>
					) : (
						<div className="mt-5 space-y-3">
							<div className="flex items-center justify-between gap-2">
								<div className="flex rounded-lg border border-white/10 bg-white/5 p-0.5">
									{FORMATS.map((option) => (
										<button
											key={option.id}
											type="button"
											onClick={() => setFormat(option.id)}
											className={`rounded-md px-2 py-1 text-[11px] ${format === option.id ? "bg-[#6E6BFF] text-white" : "text-white/55 hover:text-white/85"}`}
										>
											{option.label}
										</button>
									))}
								</div>
								<select
									value={model}
									onChange={(event) => setModel(event.target.value)}
									className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-white/80 focus:outline-none"
								>
									{MODELS.map((option) => (
										<option key={option.id} value={option.id}>
											{option.label}
										</option>
									))}
								</select>
							</div>
							{currentVideoSourcePath && (
								<button
									type="button"
									disabled={starting}
									onClick={() => void start(currentVideoSourcePath)}
									className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#6E6BFF] px-3 py-2 text-xs font-medium text-white hover:bg-[#6E6BFF]/90 disabled:opacity-50"
								>
									{starting ? <Loader2 size={13} className="animate-spin" /> : <Film size={13} />}
									Edit this video with Claude
								</button>
							)}
							<button
								type="button"
								disabled={starting}
								onClick={() => void start()}
								className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-white/80 hover:bg-white/10 disabled:opacity-50"
							>
								<FolderOpen size={13} /> Choose footage…
							</button>
							<p className="text-center text-[10px] text-white/30">
								Runs on your Claude subscription via Claude Code
								{installation?.version ? ` ${installation.version}` : ""}. Your files are copied
								into a private session folder; the originals are never touched.
							</p>
						</div>
					)}
				</div>
			) : (
				<>
					{/* Conversation */}
					<div ref={scrollRef} className="flex-1 min-h-0 space-y-3 overflow-y-auto px-3 py-3">
						{indexing && (
							<div className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-[11px] text-white/55">
								<Loader2 size={12} className="animate-spin" />
								Transcribing the footage so Claude can read it…
							</div>
						)}
						{session.messages.length === 0 && !working && (
							<div className="space-y-1.5 pt-2">
								<div className="px-1 text-[11px] text-white/40">Try:</div>
								{SUGGESTIONS.map((suggestion) => (
									<button
										key={suggestion}
										type="button"
										onClick={() => void send(suggestion)}
										className="block w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-left text-[11px] text-white/75 hover:border-[#6E6BFF]/40 hover:bg-[#6E6BFF]/10"
									>
										{suggestion}
									</button>
								))}
							</div>
						)}
						{session.messages.map((message) =>
							message.role === "notice" ? (
								<div
									key={message.id}
									className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] text-white/50"
								>
									{message.text}
								</div>
							) : (
								<div
									key={message.id}
									className={`flex gap-2 ${message.role === "user" ? "flex-row-reverse" : "flex-row"}`}
								>
									<div
										className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-lg border ${
											message.role === "user"
												? "border-white/10 bg-white/5 text-white/60"
												: "border-[#6E6BFF]/30 bg-[#6E6BFF]/10 text-[#6E6BFF]"
										}`}
									>
										{message.role === "user" ? <User size={12} /> : <Bot size={12} />}
									</div>
									<div
										className={`max-w-[240px] whitespace-pre-wrap rounded-lg px-3 py-2 text-xs leading-relaxed ${
											message.role === "user"
												? "border border-[#6E6BFF]/25 bg-[#6E6BFF]/15 text-white/90"
												: "border border-white/10 bg-white/5 text-white/80"
										}`}
									>
										{message.text || (message.highlights?.length ? "Redo the parts I marked." : "")}
										{message.highlights?.map((highlight) => (
											<button
												key={`${highlight.startMs}-${highlight.endMs}`}
												type="button"
												onClick={() => onSeek(highlight.startMs)}
												className="mt-1.5 flex w-full items-center gap-1 rounded border border-white/10 bg-black/20 px-1.5 py-1 text-left text-[10px] text-white/60 hover:text-white/90"
											>
												<Crosshair size={10} className="flex-shrink-0 text-red-300" />
												<span className="truncate">
													{formatLength(highlight.startMs)}–{formatLength(highlight.endMs)}
													{highlight.note ? ` · ${highlight.note}` : ""}
												</span>
											</button>
										))}
									</div>
								</div>
							),
						)}
						{working && (
							<div className="flex gap-2">
								<div className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-lg border border-[#6E6BFF]/30 bg-[#6E6BFF]/10 text-[#6E6BFF]">
									<Bot size={12} />
								</div>
								<div className="min-w-0 flex-1 rounded-lg border border-white/10 bg-white/5 px-3 py-2">
									<div className="flex items-center gap-1.5 text-xs text-white/60">
										<Loader2 size={12} className="flex-shrink-0 animate-spin" />
										<span className="truncate">{activity ?? "Working…"}</span>
									</div>
									{log.length > 1 && (
										<button
											type="button"
											onClick={() => setShowLog((open) => !open)}
											className="mt-1 inline-flex items-center gap-1 text-[10px] text-white/35 hover:text-white/65"
										>
											<Terminal size={10} /> {showLog ? "Hide" : "Show"} steps ({log.length})
										</button>
									)}
									{showLog && (
										<div className="mt-1 max-h-40 space-y-0.5 overflow-y-auto font-mono text-[10px] text-white/45">
											{log.map((line, index) => (
												<div key={index} className="truncate">
													{line}
												</div>
											))}
										</div>
									)}
								</div>
							</div>
						)}
						{session.projectErrors && (
							<div className="flex gap-2 rounded-lg border border-amber-400/20 bg-amber-400/5 px-3 py-2 text-[11px] text-amber-100/80">
								<AlertTriangle size={12} className="mt-0.5 flex-shrink-0 text-amber-300" />
								<span>
									Claude's last change didn't validate, so the previous cut is still showing.
								</span>
							</div>
						)}
						{session.error && (
							<div className="flex gap-2 rounded-lg border border-red-400/20 bg-red-400/5 px-3 py-2 text-[11px] text-red-200/80">
								<AlertTriangle size={12} className="mt-0.5 flex-shrink-0 text-red-300" />
								<span>{session.error}</span>
							</div>
						)}
					</div>

					{/* Composer */}
					<div className="border-t border-white/5 p-2.5">
						{drafts.length > 0 && (
							<div className="mb-2 space-y-1.5">
								{drafts.map((draft, index) => (
									<div
										key={`${draft.startMs}-${draft.endMs}-${index}`}
										className="flex items-center gap-2 rounded-lg border border-red-400/25 bg-red-400/5 px-1.5 py-1"
									>
										{draft.thumbnail ? (
											<button type="button" onClick={() => onSeek(draft.startMs)}>
												<img
													src={draft.thumbnail}
													alt=""
													className="h-8 w-12 rounded object-cover"
												/>
											</button>
										) : (
											<Crosshair size={14} className="mx-1 text-red-300" />
										)}
										<div className="min-w-0 flex-1 text-[10px] text-white/65">
											<div>
												{formatLength(draft.startMs)}–{formatLength(draft.endMs)}
												{draft.box ? " · box" : ""}
											</div>
											{draft.note && <div className="truncate text-white/45">{draft.note}</div>}
										</div>
										<button
											type="button"
											onClick={() => setDrafts((current) => current.filter((_, i) => i !== index))}
											className="rounded p-1 text-white/35 hover:bg-white/10 hover:text-white/75"
											aria-label="Remove marked moment"
										>
											<X size={11} />
										</button>
									</div>
								))}
							</div>
						)}
						<div className="relative flex items-end gap-1 rounded-lg border border-white/10 bg-white/5 transition-colors focus-within:border-[#6E6BFF]/50">
							<button
								type="button"
								onClick={() => {
									setMarkAtMs(currentTimeMs);
									setMarkOpen(true);
								}}
								disabled={working || session.durationMs <= 0}
								title="Mark the moment at the playhead"
								className="m-1.5 mr-0 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-white/50 hover:bg-white/10 hover:text-red-300 disabled:opacity-30"
								aria-label="Mark a moment"
							>
								<Crosshair size={14} />
							</button>
							<textarea
								value={input}
								onChange={(event) => setInput(event.target.value)}
								onKeyDown={onKeyDown}
								placeholder={
									drafts.length > 0 ? "Add a note (optional)" : "Tell Claude what to do…"
								}
								rows={1}
								disabled={working}
								className="max-h-28 flex-1 resize-none bg-transparent px-1.5 py-2.5 text-xs text-white/90 placeholder:text-white/30 focus:outline-none disabled:opacity-50"
							/>
							{working ? (
								<button
									type="button"
									onClick={() => void window.electronAPI.claudeEditCancel(session.id)}
									className="m-1.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md bg-white/10 text-white/80 hover:bg-white/20"
									aria-label="Stop Claude"
								>
									<Square size={11} fill="currentColor" />
								</button>
							) : (
								<button
									type="button"
									onClick={() => void send(input)}
									disabled={!input.trim() && drafts.length === 0}
									className="m-1.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md bg-[#6E6BFF] text-white transition-colors hover:bg-[#6E6BFF]/90 disabled:cursor-not-allowed disabled:opacity-40"
									aria-label="Send to Claude"
								>
									<CornerDownLeft size={13} />
								</button>
							)}
						</div>
						<p className="mt-1.5 px-1 text-[10px] text-white/30">
							<Crosshair size={9} className="inline -mt-0.5" /> marks the playhead · Enter to send
						</p>
					</div>

					<MarkDialog
						open={markOpen}
						onOpenChange={setMarkOpen}
						audience="Claude"
						frameKey={`${session.id}:${markAtMs}`}
						loadFrame={() => window.electronAPI.claudeEditFrame(session.id, markAtMs)}
						range={{
							startMs: Math.max(0, markAtMs - 1000),
							endMs: Math.min(timelineDurationMs, markAtMs + 2000),
						}}
						onAdd={(mark) =>
							setDrafts((current) => [
								...current,
								{
									...mark,
									startMs: mark.startMs ?? markAtMs,
									endMs: mark.endMs ?? markAtMs + 1000,
									frameAtMs: Math.round(markAtMs),
								},
							])
						}
					/>
				</>
			)}
		</div>
	);
}
