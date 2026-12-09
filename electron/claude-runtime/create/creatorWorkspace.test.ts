import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	buildAgentDoc,
	buildCreatorPrompt,
	listMedia,
	mediaKind,
	sanitizeMarks,
} from "./creatorWorkspace";

const temps: string[] = [];
afterEach(() => {
	for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function write(root: string, rel: string, bytes = 256, mtimeMs?: number) {
	const full = path.join(root, rel);
	fs.mkdirSync(path.dirname(full), { recursive: true });
	fs.writeFileSync(full, Buffer.alloc(bytes));
	if (mtimeMs) fs.utimesSync(full, mtimeMs / 1000, mtimeMs / 1000);
}

describe("listMedia", () => {
	it("finds what the agent made, newest first, and flags what the user attached", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "creator-"));
		temps.push(root);
		write(root, "out/promo.mp4", 256, 3_000_000);
		write(root, "frames/logo.png", 256, 2_000_000);
		write(root, "inputs/brand.jpg", 256, 1_000_000);
		write(root, "notes.md");
		write(root, "marks/turn-1-1.jpg");
		write(root, ".guide/frame.jpg");
		write(root, "node_modules/x/demo.mp4");
		write(root, "out/partial.mp4", 10);
		expect(listMedia(root).map((file) => [file.path, file.kind, file.attached])).toEqual([
			["out/promo.mp4", "video", false],
			["frames/logo.png", "image", false],
			["inputs/brand.jpg", "image", true],
		]);
	});

	it("classifies by extension", () => {
		expect(mediaKind("a.MOV")).toBe("video");
		expect(mediaKind("a.wav")).toBe("audio");
		expect(mediaKind("a.html")).toBeUndefined();
	});
});

describe("buildAgentDoc", () => {
	it("states facts about the place and leaves the method to the agent", () => {
		const doc = buildAgentDoc("claude", ["ffmpeg", "ffprobe"]);
		expect(doc).toContain("Guide Studio\nis only a viewer");
		expect(doc).toContain("`./ffmpeg` and `./ffprobe`");
		expect(doc).toContain("How you make things is up to you.");
		expect(doc).not.toMatch(/storyboard|template:|scene library/i);
	});

	it("describes Codex's own sandbox to Codex", () => {
		expect(buildAgentDoc("codex", [])).toContain("a shell sandboxed to this folder");
	});
});

describe("buildCreatorPrompt", () => {
	it("passes the user's words through, adding only attachments and marks", () => {
		expect(buildCreatorPrompt({ text: "Make a 20s teaser for our launch" })).toBe(
			"Make a 20s teaser for our launch",
		);
		const prompt = buildCreatorPrompt({
			text: "",
			attachments: ["inputs/logo.png"],
			marks: [
				{
					file: "out/promo.mp4",
					atMs: 4200,
					startMs: 3000,
					endMs: 6000,
					note: "logo too small",
					box: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
					framePath: "marks/turn-0-1.jpg",
				},
				{ file: "frames/still.png", framePath: "marks/turn-0-2.jpg" },
			],
		});
		expect(prompt).toBe(
			[
				"Please fix the parts I marked.",
				"",
				"I attached:",
				"- inputs/logo.png",
				"",
				"I marked:",
				'1. out/promo.mp4 0:03.0–0:06.0 — "logo too small"',
				"   screenshot: marks/turn-0-1.jpg (the part they mean is boxed in red)",
				"2. frames/still.png",
				"   screenshot: marks/turn-0-2.jpg",
			].join("\n"),
		);
	});
});

describe("sanitizeMarks", () => {
	it("keeps marks inside the session and drops the rest", () => {
		const marks = sanitizeMarks([
			{ file: "../secret.mp4" },
			{ file: "/etc/hosts" },
			{ file: "C:\\x.mp4" },
			{
				file: "out/a.mp4",
				atMs: 1200.4,
				startMs: 5,
				endMs: 1,
				box: { x: 2, y: 0, width: 1, height: 1 },
			},
		]);
		// The box was pushed off the right edge, so nothing of it is left to show.
		expect(marks).toEqual([{ file: "out/a.mp4", atMs: 1200 }]);
		expect(sanitizeMarks("nope")).toEqual([]);
	});
});
