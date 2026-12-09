import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildArgs } from "../session";
import {
	type EditProject,
	locateTimelineRange,
	projectDurationMs,
	safeRelativePath,
	validateEditProject,
} from "./editProject";
import {
	buildOpeningContext,
	buildRepairPrompt,
	buildTurnPrompt,
	locateHighlights,
	sanitizeHighlights,
} from "./editTurn";
import {
	buildClaudeDoc,
	createEditWorkspace,
	formatTranscript,
	initialProject,
	sourceIdFor,
} from "./editWorkspace";
import { findArgViolation, guardScript, installSessionTools, sessionToolGrants } from "./toolGuard";

const temps: string[] = [];
function tempDir() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-edit-"));
	temps.push(dir);
	return dir;
}
afterEach(() => {
	for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const talk = { id: "talk", path: "media/talk.mp4", durationMs: 600_000 };

function project(clips: EditProject["clips"]): EditProject {
	return { version: 1, title: "T", format: "landscape", sources: [talk], clips, captions: [] };
}

describe("validateEditProject", () => {
	it("accepts a valid cut and fills defaults", () => {
		const { project: result, errors } = validateEditProject({
			title: "Highlights",
			sources: [talk],
			clips: [{ id: "a", sourceId: "talk", inMs: 1000, outMs: 5000 }],
		});
		expect(errors).toEqual([]);
		expect(result?.clips[0]).toEqual({
			id: "a",
			sourceId: "talk",
			inMs: 1000,
			outMs: 5000,
			speed: 1,
		});
		expect(result?.format).toBe("landscape");
	});

	it("explains each mistake so Claude can repair it", () => {
		const { project: result, errors } = validateEditProject({
			sources: [{ id: "talk", path: "/Users/me/secret.mp4" }, talk],
			clips: [
				{ sourceId: "nope", inMs: 0, outMs: 10 },
				{ sourceId: "talk", inMs: 5000, outMs: 4000 },
				{ sourceId: "talk", inMs: 0, outMs: 900_000 },
				{ sourceId: "talk", inMs: 0, outMs: 1000, speed: 9 },
			],
		});
		expect(result).toBeUndefined();
		expect(errors.join("\n")).toMatch(/sources\[0\]\.path must be a relative path/);
		expect(errors.join("\n")).toMatch(/clips\[0\]\.sourceId "nope"/);
		expect(errors.join("\n")).toMatch(/clips\[1\] is empty or reversed/);
		expect(errors.join("\n")).toMatch(/clips\[2\]\.outMs 900000 is past the end/);
		expect(errors.join("\n")).toMatch(/clips\[3\]\.speed/);
	});

	it("forgives a few milliseconds past the end of a file", () => {
		const { project: result } = validateEditProject({
			sources: [talk],
			clips: [{ sourceId: "talk", inMs: 599_000, outMs: 600_120 }],
		});
		expect(result?.clips[0].outMs).toBe(600_000);
	});

	it("keeps paths inside the session folder", () => {
		expect(safeRelativePath("media/a.mp4")).toBe("media/a.mp4");
		expect(safeRelativePath("renders/../media/a.mp4")).toBe("media/a.mp4");
		expect(safeRelativePath("../a.mp4")).toBeUndefined();
		expect(safeRelativePath("C:\\a.mp4")).toBeUndefined();
		expect(safeRelativePath("/etc/passwd")).toBeUndefined();
	});
});

describe("timeline mapping", () => {
	const cut = project([
		{ id: "a", sourceId: "talk", inMs: 10_000, outMs: 20_000, speed: 1 },
		{ id: "b", sourceId: "talk", inMs: 100_000, outMs: 120_000, speed: 2 },
	]);

	it("plays each clip at its speed but spans its source length on the timeline", () => {
		expect(projectDurationMs(cut)).toBe(20_000);
	});

	it("maps a highlight across a cut back to source time", () => {
		const spans = locateTimelineRange(cut, 8_000, 12_000);
		expect(spans).toEqual([
			expect.objectContaining({ clipId: "a", sourceStartMs: 18_000, sourceEndMs: 20_000 }),
			expect.objectContaining({ clipId: "b", sourceStartMs: 100_000, sourceEndMs: 102_000 }),
		]);
	});
});

describe("findArgViolation", () => {
	it("allows ordinary edits inside the folder", () => {
		for (const args of [
			["-y", "-ss", "754.2", "-i", "media/talk.mp4", "-frames:v", "1", "work/f.jpg"],
			["-i", "media/talk.mp4", "-af", "silencedetect=n=-35dB:d=0.6", "-f", "null", "-"],
			["-f", "lavfi", "-i", "color=c=0x111827:s=1920x1080:d=2.5", "renders/t.mp4"],
			["-filter_complex", "[0:v]trim=start=1:end=2[v]", "-map", "[v]", "out.mp4"],
			[
				"-v",
				"error",
				"-show_entries",
				"format=duration:stream=width",
				"-of",
				"json",
				"media/a.mp4",
			],
		]) {
			expect(findArgViolation(args)).toBeNull();
		}
	});

	it("refuses anything that reaches outside", () => {
		for (const arg of [
			"/Users/me/Movies/a.mp4",
			"~/a.mp4",
			"../a.mp4",
			"work/../../a.mp4",
			"C:\\Users\\a.mp4",
			"https://example.com/a.mp4",
			"concat:a.ts|b.ts",
			"file:a.mp4",
		]) {
			expect(findArgViolation(["-i", arg])).not.toBeNull();
		}
		expect(findArgViolation(["-f", "tee", "a.mp4|b.mp4"])).not.toBeNull();
	});

	it("grants exactly the session wrappers", () => {
		expect(sessionToolGrants()).toEqual(["Bash(./ffmpeg:*)", "Bash(./ffprobe:*)"]);
		const args = buildArgs("p", "/s", "claude-opus-5", sessionToolGrants(), "abc");
		expect(args).toContain("Bash(./ffmpeg:*)");
		expect(args.slice(args.indexOf("--resume"), args.indexOf("--resume") + 2)).toEqual([
			"--resume",
			"abc",
		]);
		const denied = args.slice(args.indexOf("--disallowedTools") + 1, args.indexOf("--add-dir"));
		expect(denied).not.toContain("Bash");
	});

	it("runs the generated guard for real: refuses outside paths, passes the rest through", () => {
		const root = tempDir();
		// A stand-in binary that prints its arguments.
		const fake = path.join(root, "fake-ffmpeg.cjs");
		fs.writeFileSync(fake, "console.log(JSON.stringify(process.argv.slice(2)));");
		const script = path.join(root, "guard.cjs");
		fs.writeFileSync(
			script,
			guardScript(root, { ffmpeg: { binaryPath: process.execPath } }).replace(
				"prefix.concat(args)",
				`[${JSON.stringify(fake)}].concat(prefix, args)`,
			),
		);
		const allowed = spawnSync(process.execPath, [script, "ffmpeg", "-i", "media/a.mp4"], {
			encoding: "utf8",
		});
		expect(allowed.status).toBe(0);
		expect(JSON.parse(allowed.stdout)).toEqual([
			"-hide_banner",
			"-nostdin",
			"-nostats",
			"-i",
			"media/a.mp4",
		]);

		const refused = spawnSync(process.execPath, [script, "ffmpeg", "-i", "/etc/hosts"], {
			encoding: "utf8",
		});
		expect(refused.status).toBe(2);
		expect(refused.stderr).toContain("outside this session folder");
	});

	it("installs wrappers only for tools that were found", () => {
		const root = tempDir();
		const installed = installSessionTools(
			root,
			{ ffmpeg: { binaryPath: "/x/ffmpeg" } },
			"/x/electron",
		);
		expect(installed).toEqual(["ffmpeg"]);
		expect(fs.statSync(path.join(root, "ffmpeg")).mode & 0o111).toBeTruthy();
		expect(fs.existsSync(path.join(root, "ffprobe"))).toBe(false);
	});
});

describe("session folder", () => {
	it("writes the skills and a contract naming the tools it has", () => {
		const base = tempDir();
		const paths = createEditWorkspace({ baseDir: base, sessionId: "s1", format: "vertical" });
		expect(fs.existsSync(path.join(paths.skillsDir, "reading-footage", "SKILL.md"))).toBe(true);
		const doc = buildClaudeDoc({
			tools: ["ffmpeg", "ffprobe"],
			transcribed: true,
			format: "vertical",
		});
		expect(doc).toContain("`./ffmpeg` and `./ffprobe`");
		expect(doc).toContain('"format": "vertical"');
		expect(doc).toContain("Transcripts are in `index/`");
		expect(buildClaudeDoc({ tools: [], transcribed: false, format: "landscape" })).toContain(
			"ffmpeg was not found",
		);
	});

	it("chunks the transcript into 3-minute sections of timecoded phrases", () => {
		const words = [
			{ text: "Hello", startMs: 0, endMs: 300 },
			{ text: "everyone.", startMs: 300, endMs: 800 },
			{ text: "Later", startMs: 200_000, endMs: 200_400 },
			{ text: "on.", startMs: 200_400, endMs: 200_900 },
		];
		const text = formatTranscript("talk", words);
		expect(text).toContain("## 0:00.0 – 3:00.0\n[0:00.0 – 0:00.8] Hello everyone.");
		expect(text).toContain("## 3:00.0 – 6:00.0\n[3:20.0 – 3:20.9] Later on.");
	});

	it("names sources readably and uniquely", () => {
		const taken = new Set<string>();
		expect(sourceIdFor("Team Call (2).mov", taken)).toBe("team-call-2");
		expect(sourceIdFor("team call 2.mp4", taken)).toBe("team-call-2-2");
	});

	it("starts from the raw footage", () => {
		const start = initialProject("T", "landscape", [talk]);
		expect(start.clips).toEqual([
			{ id: "talk", sourceId: "talk", inMs: 0, outMs: 600_000, speed: 1 },
		]);
		expect(validateEditProject(start).errors).toEqual([]);
	});
});

describe("turn prompts", () => {
	const cut = project([{ id: "a", sourceId: "talk", inMs: 60_000, outMs: 90_000, speed: 1 }]);

	it("describes a highlight in timeline and source time, with its frame", () => {
		const [highlight] = sanitizeHighlights([
			{
				startMs: 2000,
				endMs: 4000,
				note: " punchier ",
				box: { x: 0.1, y: 0.1, width: 2, height: 0.3 },
			},
		]);
		expect(highlight.box?.width).toBeCloseTo(0.9);
		const prepared = locateHighlights(cut, [highlight]).map((h) => ({
			...h,
			framePath: "highlights/turn-0-1.jpg",
		}));
		const prompt = buildTurnPrompt({ text: "", highlights: prepared });
		expect(prompt).toContain("Redo the parts I marked.");
		expect(prompt).toContain('Timeline 0:02.0–0:04.0 — "punchier"');
		expect(prompt).toContain('clip "a": media/talk.mp4 1:02.0–1:04.0 (source time)');
		expect(prompt).toContain("highlights/turn-0-1.jpg (their box is drawn on it in red)");
	});

	it("drops malformed highlights from the renderer", () => {
		expect(sanitizeHighlights([{ startMs: 5, endMs: 1 }, "x", null, { startMs: "a" }])).toEqual([]);
		expect(sanitizeHighlights("nope")).toEqual([]);
	});

	it("introduces the footage on the first turn and lists repair errors", () => {
		expect(buildOpeningContext({ sources: [{ ...talk, transcript: true }] })).toContain(
			"talk: media/talk.mp4 (10:00.0), transcript index/talk.transcript.txt",
		);
		expect(buildRepairPrompt(["clips[0] is empty"])).toContain("- clips[0] is empty");
	});
});
