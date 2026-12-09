// ── AI Creator ────────────────────────────────────────────────────────────
//
// A chat with Claude or ChatGPT (through Codex), next to a viewer. The agent
// makes whatever it decides to make, in its own way; this window only shows
// what appears in the conversation's folder and lets the user point at it —
// a frame, a region, a moment — and send that back. There are no templates,
// looks, or storyboards here: Guide Studio is the screen, not the engine.

import {
	AlertTriangle,
	Bot,
	ChevronDown,
	CornerDownLeft,
	Crosshair,
	Film,
	FolderOpen,
	ImageIcon,
	Loader2,
	Music2,
	Paperclip,
	Plus,
	Square,
	Terminal,
	Trash2,
	User,
	X,
} from "lucide-react";
import {
	type CSSProperties,
	type KeyboardEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { MarkDialog, type MarkDraft } from "@/components/video-editor/MarkDialog";
import { toFileUrl } from "@/components/video-editor/projectPersistence";
import { describeAgentActivity, formatClock } from "@/lib/ai/agentActivity";
import type { AgentId } from "../../../electron/claude-runtime/agents";
import type { CreatorSession } from "../../../electron/claude-runtime/create/creatorSession";
import type {
	CreatorMark,
	MediaFile,
} from "../../../electron/claude-runtime/create/creatorWorkspace";
import type { AgentInstallation } from "../../../electron/claude-runtime/detect";

const AGENT_NAMES: Record<AgentId, string> = { claude: "Claude", codex: "ChatGPT" };

const CLAUDE_MODELS = [
	{ id: "claude-opus-5", label: "Opus 5" },
	{ id: "claude-sonnet-5", label: "Sonnet 5" },
];

const SIGN_IN: Record<AgentId, { install: string; signIn: string; product: string }> = {
	claude: {
		install: "npm install -g @anthropic-ai/claude-code",
		signIn: "claude",
		product: "Claude Code, on your Claude subscription",
	},
	codex: {
		install: "npm install -g @openai/codex",
		signIn: "codex",
		product: "Codex, on your ChatGPT sign-in",
	},
};

interface DraftMark extends CreatorMark {
	thumbnail?: string;
}

interface MarkTarget {
	file: string;
	atMs?: number;
	durationMs?: number;
}

function MediaIcon({ kind, size = 12 }: { kind: MediaFile["kind"]; size?: number }) {
	if (kind === "video") return <Film size={size} />;
	if (kind === "audio") return <Music2 size={size} />;
	return <ImageIcon size={size} />;
}

function fileName(relPath: string) {
	return relPath.split("/").pop() ?? relPath;
}

export function AICreator() {
	const [installations, setInstallations] = useState<Record<AgentId, AgentInstallation> | null>(
		null,
	);
	const [agent, setAgent] = useState<AgentId>("claude");
	const [model, setModel] = useState(CLAUDE_MODELS[0].id);
	const [session, setSession] = useState<CreatorSession | null>(null);
	const [sessions, setSessions] = useState<CreatorSession[]>([]);
	const [showSessions, setShowSessions] = useState(false);
	const [input, setInput] = useState("");
	const [drafts, setDrafts] = useState<DraftMark[]>([]);
	const [sending, setSending] = useState(false);
	const [activity, setActivity] = useState<string | null>(null);
	const [log, setLog] = useState<string[]>([]);
	const [showLog, setShowLog] = useState(false);
	const [selected, setSelected] = useState<string | null>(null);
	const [pinned, setPinned] = useState(false);
	const [markTarget, setMarkTarget] = useState<MarkTarget | null>(null);
	const videoRef = useRef<HTMLVideoElement>(null);
	const scrollRef = useRef<HTMLDivElement>(null);

	const sessionId = session?.id ?? null;
	const working = session?.status === "working" || sending;
	const media = session?.media ?? [];
	const current = media.find((file) => file.path === selected) ?? media[0] ?? null;
	const ready = installations?.[agent]?.installed && !installations?.[agent]?.error;

	useEffect(() => {
		void window.electronAPI.agentDetect().then((result) => {
			if (result.agents) setInstallations(result.agents);
		});
		void window.electronAPI.creatorList().then((result) => setSessions(result.sessions ?? []));
	}, []);

	useEffect(() => {
		return window.electronAPI.onCreatorSession((next) => {
			setSession((existing) => (existing && existing.id === next.id ? next : existing));
		});
	}, []);

	useEffect(() => {
		return window.electronAPI.onCreatorActivity(({ sessionId: from, activity: next }) => {
			if (from !== sessionId) return;
			const line = describeAgentActivity(next);
			if (!line) return;
			setActivity(line);
			setLog((existing) => [...existing.slice(-79), line]);
		});
	}, [sessionId]);

	useEffect(() => {
		if (!working) setActivity(null);
	}, [working]);

	// Follow the newest file as the agent makes things, unless the user picked one.
	const newest = media[0]?.path;
	useEffect(() => {
		if (!pinned && newest) setSelected(newest);
	}, [newest, pinned]);

	const messageCount = session?.messages.length ?? 0;
	// biome-ignore lint/correctness/useExhaustiveDependencies: follow each new message and step
	useEffect(() => {
		scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
	}, [messageCount, activity]);

	const bind = useCallback((next: CreatorSession | null) => {
		setSession(next);
		setDrafts([]);
		setLog([]);
		setPinned(false);
		setSelected(null);
		if (next) {
			setAgent(next.agent);
			if (next.agent === "claude" && next.model) setModel(next.model);
		}
	}, []);

	const ensureSession = useCallback(async (): Promise<CreatorSession | null> => {
		if (session) return session;
		const result = await window.electronAPI.creatorCreate({
			agent,
			...(agent === "claude" ? { model } : {}),
		});
		if (!result.success || !result.session) {
			toast.error(result.error ?? "Could not start a conversation.");
			return null;
		}
		bind(result.session);
		return result.session;
	}, [session, agent, model, bind]);

	const chooseAgent = async (next: AgentId, nextModel = model) => {
		setAgent(next);
		setModel(nextModel);
		if (!session || (session.agent === next && session.model === nextModel)) return;
		const result = await window.electronAPI.creatorSetAgent(session.id, {
			agent: next,
			...(next === "claude" ? { model: nextModel } : {}),
		});
		if (result.session) setSession(result.session);
		else toast.error(result.error ?? "Could not switch.");
	};

	const send = async (text: string) => {
		if (working) return;
		const target = await ensureSession();
		if (!target) return;
		const pendingAttachments = target.pendingAttachments.length;
		if (!text.trim() && drafts.length === 0 && pendingAttachments === 0) return;
		const marks = drafts.map(({ thumbnail: _thumbnail, ...mark }) => mark);
		setInput("");
		setDrafts([]);
		setLog([]);
		setSending(true);
		try {
			const result = await window.electronAPI.creatorSend(target.id, { text, marks });
			if (result.session) setSession(result.session);
			if (!result.success) toast.error(result.error ?? "The message could not be sent.");
		} finally {
			setSending(false);
		}
	};

	const attach = async () => {
		const target = await ensureSession();
		if (!target) return;
		const result = await window.electronAPI.creatorAttach(target.id);
		if (result.session) setSession(result.session);
		else if (!result.cancelled && result.error) toast.error(result.error);
	};

	const openMark = () => {
		if (!current || current.kind === "audio") return;
		const video = videoRef.current;
		if (current.kind === "video" && video) {
			video.pause();
			setMarkTarget({
				file: current.path,
				atMs: Math.round(video.currentTime * 1000),
				durationMs: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : undefined,
			});
		} else {
			setMarkTarget({ file: current.path });
		}
	};

	const openSession = async (id: string) => {
		setShowSessions(false);
		const result = await window.electronAPI.creatorGet(id);
		if (result.session) bind(result.session);
	};

	const discard = async (id: string) => {
		await window.electronAPI.creatorDiscard(id);
		setSessions((existing) => existing.filter((entry) => entry.id !== id));
		if (id === sessionId) bind(null);
	};

	const toggleSessions = async () => {
		if (!showSessions) {
			const result = await window.electronAPI.creatorList();
			setSessions(result.sessions ?? []);
		}
		setShowSessions((open) => !open);
	};

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.key === "Enter" && !event.shiftKey) {
			event.preventDefault();
			void send(input);
		}
	};

	const markRange = useMemo(() => {
		if (!markTarget || markTarget.atMs === undefined) return null;
		const end = markTarget.durationMs ?? markTarget.atMs + 2000;
		return {
			startMs: Math.max(0, markTarget.atMs - 1000),
			endMs: Math.min(end, markTarget.atMs + 2000),
		};
	}, [markTarget]);

	const canSend =
		!working &&
		ready &&
		(input.trim().length > 0 || drafts.length > 0 || (session?.pendingAttachments.length ?? 0) > 0);

	return (
		<div className="flex h-screen flex-col overflow-hidden bg-[#1C1917] text-slate-200 selection:bg-[#6E6BFF]/30">
			{/* Header — draggable, with room for the window buttons */}
			<header
				className="relative z-20 flex h-12 flex-shrink-0 items-center gap-3 border-b border-white/[0.06] pl-20 pr-3"
				style={{ WebkitAppRegion: "drag" } as CSSProperties}
			>
				<Bot size={15} className="text-[#8B89FF]" />
				<div className="min-w-0 flex-1 truncate text-sm text-white/85">
					{session ? session.title : "AI Creator"}
				</div>
				<div
					className="flex items-center gap-2"
					style={{ WebkitAppRegion: "no-drag" } as CSSProperties}
				>
					<div className="flex rounded-lg border border-white/10 bg-white/5 p-0.5">
						{(["claude", "codex"] as AgentId[]).map((id) => (
							<button
								key={id}
								type="button"
								disabled={working}
								onClick={() => void chooseAgent(id)}
								className={`rounded-md px-2.5 py-1 text-xs transition-colors ${agent === id ? "bg-[#6E6BFF] text-white" : "text-white/55 hover:text-white/85"}`}
							>
								{AGENT_NAMES[id]}
							</button>
						))}
					</div>
					{agent === "claude" && (
						<select
							value={model}
							disabled={working}
							onChange={(event) => void chooseAgent("claude", event.target.value)}
							className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-xs text-white/80 focus:outline-none"
						>
							{CLAUDE_MODELS.map((option) => (
								<option key={option.id} value={option.id} className="bg-[#1C1917]">
									{option.label}
								</option>
							))}
						</select>
					)}
					<button
						type="button"
						onClick={() => bind(null)}
						title="New conversation"
						className="rounded-md p-1.5 text-white/50 hover:bg-white/5 hover:text-white/85"
					>
						<Plus size={14} />
					</button>
					<div className="relative">
						<button
							type="button"
							onClick={() => void toggleSessions()}
							className="inline-flex items-center gap-0.5 rounded-md px-2 py-1 text-xs text-white/50 hover:bg-white/5 hover:text-white/85"
						>
							History <ChevronDown size={12} />
						</button>
						{showSessions && (
							<div className="absolute right-0 top-8 max-h-80 w-72 overflow-y-auto rounded-lg border border-white/10 bg-[#211E1C] p-1.5 shadow-2xl">
								{sessions.length === 0 && (
									<div className="px-2 py-1.5 text-xs text-white/35">No conversations yet.</div>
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
											<div className="truncate text-xs text-white/80">{entry.title}</div>
											<div className="text-[10px] text-white/35">
												{AGENT_NAMES[entry.agent]} · {entry.media.length} files ·{" "}
												{new Date(entry.updatedAt).toLocaleDateString()}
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
					</div>
				</div>
			</header>

			<div className="flex min-h-0 flex-1">
				{/* Conversation */}
				<section className="flex w-[400px] flex-shrink-0 flex-col border-r border-white/[0.06]">
					<div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
						{(!session || session.messages.length === 0) && (
							<div className="flex flex-col items-center gap-3 px-2 pt-10 text-center">
								<div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#6E6BFF]/30 bg-[#6E6BFF]/10">
									<Bot size={22} className="text-[#6E6BFF]" />
								</div>
								<div className="text-sm font-medium text-white/90">
									Make something with {AGENT_NAMES[agent]}
								</div>
								<p className="max-w-[300px] text-xs leading-relaxed text-white/50">
									Ask for anything — a promo, an explainer, a short. {AGENT_NAMES[agent]} decides
									how to make it. Whatever it creates shows up on the right, where you can mark any
									frame and send it back.
								</p>
								{installations && !ready && (
									<div className="mt-2 w-full space-y-2 rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-left text-[11px] text-white/70">
										<div className="flex items-center gap-1.5 font-medium text-amber-200">
											<AlertTriangle size={12} />
											{installations[agent]?.error ?? `${AGENT_NAMES[agent]} isn't set up yet`}
										</div>
										<p className="text-white/55">
											This runs through {SIGN_IN[agent].product}. Install it once, then sign in:
										</p>
										<code className="block rounded bg-black/40 px-2 py-1.5 font-mono text-[10px] text-white/80">
											{SIGN_IN[agent].install}
										</code>
										<code className="block rounded bg-black/40 px-2 py-1.5 font-mono text-[10px] text-white/80">
											{SIGN_IN[agent].signIn}
										</code>
									</div>
								)}
							</div>
						)}
						{session?.messages.map((message) =>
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
										className={`max-w-[300px] whitespace-pre-wrap rounded-lg px-3 py-2 text-xs leading-relaxed ${
											message.role === "user"
												? "border border-[#6E6BFF]/25 bg-[#6E6BFF]/15 text-white/90"
												: "border border-white/10 bg-white/5 text-white/80"
										}`}
									>
										{message.text ||
											(message.marks?.length ? "Please fix the parts I marked." : "")}
										{message.attachments?.map((file) => (
											<div
												key={file}
												className="mt-1.5 flex items-center gap-1 text-[10px] text-white/55"
											>
												<Paperclip size={10} /> {fileName(file)}
											</div>
										))}
										{message.marks?.map((mark, index) => (
											<button
												key={index}
												type="button"
												onClick={() => {
													setPinned(true);
													setSelected(mark.file);
												}}
												className="mt-1.5 flex w-full items-center gap-1 rounded border border-white/10 bg-black/20 px-1.5 py-1 text-left text-[10px] text-white/60 hover:text-white/90"
											>
												<Crosshair size={10} className="flex-shrink-0 text-red-300" />
												<span className="truncate">
													{fileName(mark.file)}
													{mark.atMs !== undefined ? ` @ ${formatClock(mark.atMs)}` : ""}
													{mark.note ? ` · ${mark.note}` : ""}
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
										<span className="truncate">{activity ?? "Thinking…"}</span>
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
										<div className="mt-1 max-h-48 space-y-0.5 overflow-y-auto font-mono text-[10px] text-white/45">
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
						{session?.error && (
							<div className="flex gap-2 rounded-lg border border-red-400/20 bg-red-400/5 px-3 py-2 text-[11px] text-red-200/80">
								<AlertTriangle size={12} className="mt-0.5 flex-shrink-0 text-red-300" />
								<span>{session.error}</span>
							</div>
						)}
					</div>

					{/* Composer */}
					<div className="border-t border-white/[0.06] p-3">
						{(session?.pendingAttachments.length ?? 0) > 0 && (
							<div className="mb-2 flex flex-wrap gap-1.5">
								{session?.pendingAttachments.map((file) => (
									<div
										key={file}
										className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-white/65"
									>
										<Paperclip size={10} />
										<span className="max-w-[140px] truncate">{fileName(file)}</span>
										<button
											type="button"
											onClick={() =>
												session &&
												void window.electronAPI
													.creatorRemoveAttachment(session.id, file)
													.then((result) => result.session && setSession(result.session))
											}
											className="rounded p-0.5 text-white/35 hover:bg-white/10 hover:text-white/75"
											aria-label={`Remove ${fileName(file)}`}
										>
											<X size={10} />
										</button>
									</div>
								))}
							</div>
						)}
						{drafts.length > 0 && (
							<div className="mb-2 space-y-1.5">
								{drafts.map((draft, index) => (
									<div
										key={index}
										className="flex items-center gap-2 rounded-lg border border-red-400/25 bg-red-400/5 px-1.5 py-1"
									>
										{draft.thumbnail ? (
											<img src={draft.thumbnail} alt="" className="h-8 w-12 rounded object-cover" />
										) : (
											<Crosshair size={14} className="mx-1 text-red-300" />
										)}
										<div className="min-w-0 flex-1 text-[10px] text-white/65">
											<div className="truncate">
												{fileName(draft.file)}
												{draft.startMs !== undefined && draft.endMs !== undefined
													? ` · ${formatClock(draft.startMs)}–${formatClock(draft.endMs)}`
													: ""}
												{draft.box ? " · box" : ""}
											</div>
											{draft.note && <div className="truncate text-white/45">{draft.note}</div>}
										</div>
										<button
											type="button"
											onClick={() =>
												setDrafts((existing) => existing.filter((_, i) => i !== index))
											}
											className="rounded p-1 text-white/35 hover:bg-white/10 hover:text-white/75"
											aria-label="Remove mark"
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
								onClick={() => void attach()}
								disabled={working || !ready}
								title="Attach files (logos, footage, references)"
								className="m-1.5 mr-0 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-white/50 hover:bg-white/10 hover:text-white/85 disabled:opacity-30"
								aria-label="Attach files"
							>
								<Paperclip size={14} />
							</button>
							<textarea
								value={input}
								onChange={(event) => setInput(event.target.value)}
								onKeyDown={onKeyDown}
								placeholder={
									drafts.length > 0 ? "Add a note (optional)" : `Message ${AGENT_NAMES[agent]}…`
								}
								rows={2}
								disabled={working}
								className="max-h-40 flex-1 resize-none bg-transparent px-1.5 py-2.5 text-xs text-white/90 placeholder:text-white/30 focus:outline-none disabled:opacity-50"
							/>
							{working && session ? (
								<button
									type="button"
									onClick={() => void window.electronAPI.creatorCancel(session.id)}
									className="m-1.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md bg-white/10 text-white/80 hover:bg-white/20"
									aria-label="Stop"
								>
									<Square size={11} fill="currentColor" />
								</button>
							) : (
								<button
									type="button"
									onClick={() => void send(input)}
									disabled={!canSend}
									className="m-1.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md bg-[#6E6BFF] text-white transition-colors hover:bg-[#6E6BFF]/90 disabled:cursor-not-allowed disabled:opacity-40"
									aria-label="Send"
								>
									<CornerDownLeft size={13} />
								</button>
							)}
						</div>
						<p className="mt-1.5 px-1 text-[10px] text-white/30">
							Runs on your own {agent === "claude" ? "Claude Code" : "Codex"} sign-in · Enter to
							send
						</p>
					</div>
				</section>

				{/* Viewer */}
				<section className="flex min-w-0 flex-1 flex-col">
					{current ? (
						<>
							<div className="flex min-h-0 flex-1 items-center justify-center bg-black/30 p-6">
								{current.kind === "video" ? (
									<video
										key={`${current.path}:${current.modifiedMs}`}
										ref={videoRef}
										src={toFileUrl(`${session?.root}/${current.path}`)}
										controls
										className="max-h-full max-w-full rounded-lg shadow-2xl"
									/>
								) : current.kind === "image" ? (
									<img
										key={`${current.path}:${current.modifiedMs}`}
										src={toFileUrl(`${session?.root}/${current.path}`)}
										alt={current.path}
										className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
									/>
								) : (
									<audio
										key={`${current.path}:${current.modifiedMs}`}
										src={toFileUrl(`${session?.root}/${current.path}`)}
										controls
										className="w-full max-w-xl"
									>
										<track kind="captions" />
									</audio>
								)}
							</div>
							<div className="flex items-center gap-2 border-t border-white/[0.06] px-4 py-2.5">
								<MediaIcon kind={current.kind} size={13} />
								<span className="min-w-0 flex-1 truncate text-xs text-white/70">
									{current.path}
								</span>
								{current.kind !== "audio" && (
									<button
										type="button"
										onClick={openMark}
										disabled={working}
										className="inline-flex items-center gap-1.5 rounded-lg border border-red-400/30 bg-red-400/10 px-2.5 py-1.5 text-xs text-red-100 hover:bg-red-400/20 disabled:opacity-40"
									>
										<Crosshair size={12} /> Mark {current.kind === "video" ? "this moment" : "this"}
									</button>
								)}
								{current.kind === "video" && session && (
									<button
										type="button"
										onClick={() =>
											void window.electronAPI.creatorOpenInEditor(session.id, current.path)
										}
										className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-white/75 hover:bg-white/10"
									>
										<Film size={12} /> Open in editor
									</button>
								)}
								{session && (
									<button
										type="button"
										onClick={() => void window.electronAPI.creatorReveal(session.id, current.path)}
										title="Show in folder"
										className="rounded-lg p-1.5 text-white/45 hover:bg-white/5 hover:text-white/80"
									>
										<FolderOpen size={14} />
									</button>
								)}
							</div>
							<div className="flex gap-2 overflow-x-auto border-t border-white/[0.06] px-4 py-3">
								{media.map((file) => (
									<button
										key={file.path}
										type="button"
										onClick={() => {
											setPinned(true);
											setSelected(file.path);
										}}
										className={`group relative h-16 w-28 flex-shrink-0 overflow-hidden rounded-md border ${file.path === current.path ? "border-[#6E6BFF]" : "border-white/10 hover:border-white/30"}`}
										title={file.path}
									>
										{file.kind === "image" ? (
											<img
												src={toFileUrl(`${session?.root}/${file.path}`)}
												alt=""
												className="h-full w-full object-cover"
											/>
										) : file.kind === "video" ? (
											<video
												src={`${toFileUrl(`${session?.root}/${file.path}`)}#t=0.5`}
												preload="metadata"
												muted
												className="h-full w-full object-cover"
											/>
										) : (
											<div className="flex h-full w-full items-center justify-center bg-white/5 text-white/50">
												<Music2 size={16} />
											</div>
										)}
										<div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-black/60 px-1 py-0.5 text-[9px] text-white/80">
											<MediaIcon kind={file.kind} size={9} />
											<span className="truncate">
												{file.attached ? "yours · " : ""}
												{fileName(file.path)}
											</span>
										</div>
									</button>
								))}
							</div>
						</>
					) : (
						<div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-white/35">
							<Film size={28} />
							<div className="text-sm">Nothing here yet</div>
							<p className="max-w-[320px] text-xs leading-relaxed">
								Videos, images and audio that {AGENT_NAMES[agent]} saves appear here as soon as they
								are written.
							</p>
						</div>
					)}
				</section>
			</div>

			{session && markTarget && (
				<MarkDialog
					open={Boolean(markTarget)}
					onOpenChange={(open) => !open && setMarkTarget(null)}
					audience={AGENT_NAMES[session.agent]}
					frameKey={`${markTarget.file}:${markTarget.atMs ?? "still"}`}
					loadFrame={() =>
						window.electronAPI.creatorFrame(session.id, markTarget.file, markTarget.atMs)
					}
					range={markRange}
					onAdd={(mark: MarkDraft) =>
						setDrafts((existing) => [
							...existing,
							{
								file: markTarget.file,
								...(markTarget.atMs !== undefined ? { atMs: markTarget.atMs } : {}),
								...mark,
							},
						])
					}
				/>
			)}
		</div>
	);
}
