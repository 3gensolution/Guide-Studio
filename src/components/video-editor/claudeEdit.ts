// ── Claude edit ⇄ editor state ────────────────────────────────────────────
//
// Claude's cut lives in the session's `project.json`; the editor shows it as
// its own clips, speed regions, and caption track, so playback, undo, and
// export all work unchanged. These two mappings are the whole bridge, and
// they are pure so a round trip is testable.
//
// Timeline time is the editor's master time on both sides: a clip spans its
// source length and its speed is a speed region over that span.

import type { CaptionTrack, CaptionWord } from "@/lib/ai/types";
import type { AspectRatio } from "@/utils/aspectRatioUtils";
import type { EditFormat, EditProject } from "../../../electron/claude-runtime/edit/editProject";
import type { SpeedRegion, VideoClip } from "./types";

/** Ids Claude's mapping owns, so a hand-made region is never mistaken for one. */
export const CLAUDE_SPEED_PREFIX = "claude-speed-";
export const CLAUDE_CAPTION_TRACK_ID = "claude-captions";

const FORMAT_ASPECT: Record<EditFormat, AspectRatio> = {
	landscape: "16:9",
	vertical: "9:16",
	square: "1:1",
};

export function formatAspectRatio(format: EditFormat): AspectRatio {
	return FORMAT_ASPECT[format];
}

/** Join a session-relative path onto the session root with the root's own separator. */
export function sessionFilePath(root: string, relPath: string): string {
	const separator = root.includes("\\") && !root.includes("/") ? "\\" : "/";
	const trimmedRoot = root.replace(/[\\/]+$/, "");
	return `${trimmedRoot}${separator}${relPath.split("/").join(separator)}`;
}

export interface EditorCut {
	videoClips: VideoClip[];
	speedRegions: SpeedRegion[];
	captionTrack: CaptionTrack | null;
}

/** Spread a caption's text across its time so the editor's word highlighting has something to follow. */
function captionWords(text: string, startMs: number, endMs: number): CaptionWord[] {
	const words = text.split(/\s+/).filter(Boolean);
	const step = (endMs - startMs) / Math.max(1, words.length);
	return words.map((word, index) => ({
		text: word,
		startMs: Math.round(startMs + index * step),
		endMs: Math.round(startMs + (index + 1) * step),
		confidence: 1,
	}));
}

export function projectToEditor(project: EditProject, root: string): EditorCut {
	const sourceById = new Map(project.sources.map((source) => [source.id, source]));
	const videoClips: VideoClip[] = [];
	const speedRegions: SpeedRegion[] = [];
	let offsetMs = 0;
	for (const clip of project.clips) {
		const source = sourceById.get(clip.sourceId);
		if (!source) continue;
		const durationMs = clip.outMs - clip.inMs;
		videoClips.push({
			id: clip.id,
			sourceVideoPath: sessionFilePath(root, source.path),
			startMs: clip.inMs,
			endMs: clip.outMs,
			offsetMs,
			durationMs,
			label: clip.label ?? source.label ?? source.id,
			sourceType: "imported",
		});
		if (clip.speed !== 1) {
			speedRegions.push({
				id: `${CLAUDE_SPEED_PREFIX}${clip.id}`,
				startMs: offsetMs,
				endMs: offsetMs + durationMs,
				speed: clip.speed,
			});
		}
		offsetMs += durationMs;
	}
	const captionTrack: CaptionTrack | null =
		project.captions.length > 0
			? {
					id: CLAUDE_CAPTION_TRACK_ID,
					language: "en",
					modelId: "claude",
					createdAt: 0,
					lines: project.captions.map((caption, index) => ({
						id: `claude-caption-${index + 1}`,
						startMs: caption.startMs,
						endMs: caption.endMs,
						words: captionWords(caption.text, caption.startMs, caption.endMs),
					})),
				}
			: null;
	return { videoClips, speedRegions, captionTrack };
}

/** A stable fingerprint of the parts of a cut both sides can change. */
export function cutKey(videoClips: VideoClip[], speedRegions: SpeedRegion[]): string {
	return JSON.stringify([
		[...videoClips]
			.sort((a, b) => a.offsetMs - b.offsetMs)
			.map((clip) => [clip.sourceVideoPath, clip.startMs, clip.endMs, clip.offsetMs]),
		speedRegions
			.filter((region) => region.speed !== 1)
			.sort((a, b) => a.startMs - b.startMs)
			.map((region) => [region.startMs, region.endMs, region.speed]),
	]);
}

export interface HandEditResult {
	project: EditProject;
	/** Clips whose footage is not in the session, so Claude cannot see them. */
	skipped: VideoClip[];
}

/**
 * The user reworked the cut in the editor. Rebuild project.json from the
 * timeline so Claude starts its next turn from what the user sees. Gaps
 * between clips close up, because project.json plays clips back to back.
 */
export function editorToProject(
	base: EditProject,
	root: string,
	videoClips: VideoClip[],
	speedRegions: SpeedRegion[],
): HandEditResult {
	const sourceByPath = new Map(
		base.sources.map((source) => [sessionFilePath(root, source.path), source]),
	);
	const skipped: VideoClip[] = [];
	const clips: EditProject["clips"] = [];
	for (const clip of [...videoClips].sort((a, b) => a.offsetMs - b.offsetMs)) {
		const source = sourceByPath.get(clip.sourceVideoPath);
		if (!source || clip.sourceType === "intro") {
			skipped.push(clip);
			continue;
		}
		const middle = clip.offsetMs + clip.durationMs / 2;
		const region = speedRegions.find(
			(candidate) => middle >= candidate.startMs && middle < candidate.endMs,
		);
		const speed = region ? Math.min(4, Math.max(0.25, region.speed)) : 1;
		clips.push({
			id: clip.id,
			sourceId: source.id,
			inMs: Math.round(clip.startMs),
			outMs: Math.round(clip.endMs),
			speed,
			...(clip.label && clip.label !== source.label && clip.label !== source.id
				? { label: clip.label }
				: {}),
		});
	}
	return { project: { ...base, clips }, skipped };
}
