// ── Mark something for the AI ─────────────────────────────────────────────
//
// The user points at what to change: optionally a box on the frame, a time
// range when the thing marked plays, and a note. The frame comes from the
// caller as a raw still (never a styled preview with padding and wallpaper),
// so the box lands on the same pixels the AI will be shown.

import { Crosshair, Loader2, Trash2 } from "lucide-react";
import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from "react";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import type { HighlightBox } from "../../../electron/claude-runtime/edit/editTurn";

export interface MarkDraft {
	/** Present when the dialog was given a range. */
	startMs?: number;
	endMs?: number;
	note?: string;
	box?: HighlightBox;
	/** Shown on the chip in the composer; never sent. */
	thumbnail?: string;
}

interface MarkDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Changes whenever the frame to show changes, so it is fetched again. */
	frameKey: string;
	loadFrame: () => Promise<{ success: boolean; dataUrl?: string; error?: string }>;
	/** The range to start from, for things that play; omit for a still image. */
	range?: { startMs: number; endMs: number } | null;
	/** Who the mark is for, in the title: "Mark this for Claude". */
	audience: string;
	onAdd: (mark: MarkDraft) => void;
}

function seconds(ms: number) {
	return (ms / 1000).toFixed(1);
}

export function MarkDialog({
	open,
	onOpenChange,
	frameKey,
	loadFrame,
	range,
	audience,
	onAdd,
}: MarkDialogProps) {
	const [frame, setFrame] = useState<string | null>(null);
	const [frameError, setFrameError] = useState<string | null>(null);
	const [start, setStart] = useState("0");
	const [end, setEnd] = useState("0");
	const [note, setNote] = useState("");
	const [box, setBox] = useState<HighlightBox | null>(null);
	const dragOrigin = useRef<{ x: number; y: number } | null>(null);
	const imageRef = useRef<HTMLDivElement>(null);

	const loadFrameRef = useRef(loadFrame);
	loadFrameRef.current = loadFrame;
	const rangeStart = range?.startMs;
	const rangeEnd = range?.endMs;

	// biome-ignore lint/correctness/useExhaustiveDependencies: frameKey names the frame to load
	useEffect(() => {
		if (!open) return;
		setStart(seconds(rangeStart ?? 0));
		setEnd(seconds(rangeEnd ?? 0));
		setNote("");
		setBox(null);
		setFrame(null);
		setFrameError(null);
		let cancelled = false;
		void loadFrameRef.current().then((result) => {
			if (cancelled) return;
			if (result.success && result.dataUrl) setFrame(result.dataUrl);
			else setFrameError(result.error ?? "Could not load this frame.");
		});
		return () => {
			cancelled = true;
		};
	}, [open, frameKey, rangeStart, rangeEnd]);

	const pointAt = (event: PointerEvent) => {
		const rect = imageRef.current?.getBoundingClientRect();
		if (!rect) return { x: 0, y: 0 };
		return {
			x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
			y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
		};
	};

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		event.currentTarget.setPointerCapture(event.pointerId);
		const origin = pointAt(event);
		dragOrigin.current = origin;
		setBox({ x: origin.x, y: origin.y, width: 0, height: 0 });
	};

	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const origin = dragOrigin.current;
		if (!origin) return;
		const point = pointAt(event);
		setBox({
			x: Math.min(origin.x, point.x),
			y: Math.min(origin.y, point.y),
			width: Math.abs(point.x - origin.x),
			height: Math.abs(point.y - origin.y),
		});
	};

	const onPointerUp = () => {
		dragOrigin.current = null;
		// A click without a drag clears the box rather than leaving a speck.
		setBox((current) =>
			current && current.width > 0.01 && current.height > 0.01 ? current : null,
		);
	};

	const startMs = Math.round(Number(start) * 1000);
	const endMs = Math.round(Number(end) * 1000);
	const hasRange = Boolean(range);
	const rangeValid =
		!hasRange || (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs);

	const add = () => {
		if (!rangeValid) return;
		onAdd({
			...(hasRange ? { startMs: Math.max(0, startMs), endMs } : {}),
			...(note.trim() ? { note: note.trim() } : {}),
			...(box ? { box } : {}),
			...(frame ? { thumbnail: frame } : {}),
		});
		onOpenChange(false);
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				className="sm:max-w-[720px]"
				style={{ WebkitAppRegion: "no-drag" } as CSSProperties}
			>
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						<Crosshair className="h-5 w-5 text-[#6E6BFF]" />
						Mark this for {audience}
					</DialogTitle>
					<DialogDescription>
						Drag a box around what needs work (optional){hasRange ? ", set the range," : ""} and say
						what to change.
					</DialogDescription>
				</DialogHeader>

				{frame ? (
					// The wrapper shrink-wraps the image, so box fractions are fractions of the frame.
					<div className="flex justify-center rounded-lg border border-white/10 bg-black/40 p-1">
						<div
							ref={imageRef}
							className="relative w-fit select-none touch-none"
							style={{ cursor: "crosshair" }}
							onPointerDown={onPointerDown}
							onPointerMove={onPointerMove}
							onPointerUp={onPointerUp}
						>
							<img
								src={frame}
								alt="Frame at the playhead"
								draggable={false}
								className="block max-h-[52vh] max-w-full"
							/>
							{box && (
								<div
									className="pointer-events-none absolute border-2 border-red-500 bg-red-500/10"
									style={{
										left: `${box.x * 100}%`,
										top: `${box.y * 100}%`,
										width: `${box.width * 100}%`,
										height: `${box.height * 100}%`,
									}}
								/>
							)}
						</div>
					</div>
				) : (
					<div
						className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-black/40 text-xs text-white/50"
						style={{ aspectRatio: "16 / 9" }}
					>
						{frameError ?? (
							<>
								<Loader2 size={14} className="animate-spin" /> Loading frame…
							</>
						)}
					</div>
				)}

				<div className="flex flex-wrap items-end gap-3">
					<label
						className={`flex flex-col gap-1 text-[11px] text-white/50 ${hasRange ? "" : "hidden"}`}
					>
						From (s)
						<input
							type="number"
							step="0.1"
							min={0}
							value={start}
							onChange={(event) => setStart(event.target.value)}
							className="w-24 rounded-md border border-white/10 bg-white/5 px-2 py-1.5 text-xs text-white/90 focus:border-[#6E6BFF]/50 focus:outline-none"
						/>
					</label>
					<label
						className={`flex flex-col gap-1 text-[11px] text-white/50 ${hasRange ? "" : "hidden"}`}
					>
						To (s)
						<input
							type="number"
							step="0.1"
							min={0}
							value={end}
							onChange={(event) => setEnd(event.target.value)}
							className="w-24 rounded-md border border-white/10 bg-white/5 px-2 py-1.5 text-xs text-white/90 focus:border-[#6E6BFF]/50 focus:outline-none"
						/>
					</label>
					{box && (
						<button
							type="button"
							onClick={() => setBox(null)}
							className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-[11px] text-white/50 hover:bg-white/5 hover:text-white/80"
						>
							<Trash2 size={11} /> Clear box
						</button>
					)}
					{!rangeValid && (
						<span className="text-[11px] text-red-300">"To" must be after "From".</span>
					)}
				</div>

				<textarea
					value={note}
					onChange={(event) => setNote(event.target.value)}
					placeholder="What should change here? e.g. “cut the stumble”, “zoom on this button”, “too slow”"
					rows={2}
					className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-white/90 placeholder:text-white/30 focus:border-[#6E6BFF]/50 focus:outline-none"
				/>

				<DialogFooter>
					<button
						type="button"
						onClick={() => onOpenChange(false)}
						className="rounded-lg px-3 py-2 text-xs text-white/60 hover:bg-white/5"
					>
						Cancel
					</button>
					<button
						type="button"
						onClick={add}
						disabled={!rangeValid}
						className="rounded-lg bg-[#6E6BFF] px-3 py-2 text-xs font-medium text-white hover:bg-[#6E6BFF]/90 disabled:opacity-40"
					>
						Add to message
					</button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
