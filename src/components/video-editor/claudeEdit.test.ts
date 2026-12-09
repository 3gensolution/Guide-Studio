import { describe, expect, it } from "vitest";
import type { EditProject } from "../../../electron/claude-runtime/edit/editProject";
import {
	CLAUDE_CAPTION_TRACK_ID,
	cutKey,
	editorToProject,
	formatAspectRatio,
	projectToEditor,
	sessionFilePath,
} from "./claudeEdit";

const root = "/data/claude-edit/s1";

const project: EditProject = {
	version: 1,
	title: "Highlights",
	format: "vertical",
	sources: [
		{ id: "talk", path: "media/talk.mp4", durationMs: 600_000, label: "talk.mp4" },
		{ id: "title", path: "renders/title.mp4", durationMs: 2_000 },
	],
	clips: [
		{ id: "title", sourceId: "title", inMs: 0, outMs: 2_000, speed: 1 },
		{ id: "hook", sourceId: "talk", inMs: 754_200, outMs: 768_900, speed: 1, label: "The hook" },
		{ id: "demo", sourceId: "talk", inMs: 120_000, outMs: 140_000, speed: 2 },
	],
	captions: [{ startMs: 2_000, endMs: 4_000, text: "Here is the hook" }],
};

describe("projectToEditor", () => {
	const cut = projectToEditor(project, root);

	it("lays clips end to end at their source length", () => {
		expect(
			cut.videoClips.map((clip) => [clip.id, clip.offsetMs, clip.durationMs, clip.startMs]),
		).toEqual([
			["title", 0, 2_000, 0],
			["hook", 2_000, 14_700, 754_200],
			["demo", 16_700, 20_000, 120_000],
		]);
		expect(cut.videoClips[1].sourceVideoPath).toBe(`${root}/media/talk.mp4`);
		expect(cut.videoClips[1].label).toBe("The hook");
	});

	it("turns clip speed into a speed region over the clip", () => {
		expect(cut.speedRegions).toEqual([
			{ id: "claude-speed-demo", startMs: 16_700, endMs: 36_700, speed: 2 },
		]);
	});

	it("builds a caption track with timed words", () => {
		expect(cut.captionTrack?.id).toBe(CLAUDE_CAPTION_TRACK_ID);
		const words = cut.captionTrack?.lines[0].words ?? [];
		expect(words.map((word) => word.text)).toEqual(["Here", "is", "the", "hook"]);
		expect(words[0].startMs).toBe(2_000);
		expect(words[3].endMs).toBe(4_000);
	});

	it("maps the format to the editor's aspect ratio", () => {
		expect(formatAspectRatio("vertical")).toBe("9:16");
	});
});

describe("editorToProject", () => {
	it("round-trips an untouched cut", () => {
		const cut = projectToEditor(project, root);
		const { project: back, skipped } = editorToProject(
			project,
			root,
			cut.videoClips,
			cut.speedRegions,
		);
		expect(skipped).toEqual([]);
		expect(back.clips).toEqual(project.clips);
		expect(cutKey(projectToEditor(back, root).videoClips, cut.speedRegions)).toBe(
			cutKey(cut.videoClips, cut.speedRegions),
		);
	});

	it("follows a hand trim and reorder, and skips footage outside the session", () => {
		const cut = projectToEditor(project, root);
		const [title, hook, demo] = cut.videoClips;
		const trimmedHook = { ...hook, startMs: 756_000, durationMs: 12_900, offsetMs: 40_000 };
		const outsider = {
			...title,
			id: "other",
			sourceVideoPath: "/Users/me/elsewhere.mp4",
			offsetMs: 60_000,
		};
		const { project: back, skipped } = editorToProject(
			project,
			root,
			[trimmedHook, title, demo, outsider],
			cut.speedRegions,
		);
		expect(back.clips.map((clip) => [clip.id, clip.inMs, clip.speed])).toEqual([
			["title", 0, 1],
			["demo", 120_000, 2],
			["hook", 756_000, 1],
		]);
		expect(skipped.map((clip) => clip.id)).toEqual(["other"]);
	});

	it("keeps Windows roots on backslashes", () => {
		expect(sessionFilePath("C:\\Users\\a\\s1", "media/talk.mp4")).toBe(
			"C:\\Users\\a\\s1\\media\\talk.mp4",
		);
	});
});
