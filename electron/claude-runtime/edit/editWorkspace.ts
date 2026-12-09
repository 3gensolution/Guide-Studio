// ── Claude edit session folder ────────────────────────────────────────────
//
// The folder Claude works in, and the only one it can touch:
//
//   <userData>/claude-edit/<sessionId>/
//     CLAUDE.md                       the contract — Claude Code loads it itself
//     .claude/skills/<id>/SKILL.md    how to read footage, cut, and render shots
//     project.json                    the edit; Guide Studio draws it live
//     media/<file>                    the user's footage (copy-on-write clones)
//     index/<source>.transcript.txt   timecoded phrases, chunked for skimming
//     index/<source>.words.json       word timings, for precise cut points
//     highlights/                     frames the user marked for a redo
//     work/  renders/                 Claude's scratch space and new shots
//     ffmpeg  ffprobe                 guarded wrappers (see toolGuard.ts)
//     .guide/                         Guide Studio's own state; Claude ignores it
//
// Footage is cloned, not linked. A hard link or symlink would let an
// `ffmpeg -y` aimed at `media/` overwrite the user's original; a clone on
// APFS/ReFS/btrfs costs nothing and is a real copy everywhere else.

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { EditFormat, EditProject, EditSource } from "./editProject";
import { formatTimecode } from "./editProject";
import type { SessionToolName } from "./toolGuard";

const execFileAsync = promisify(execFile);

/** Transcript chunk length. Small enough to read in one go, large enough to keep context. */
export const TRANSCRIPT_CHUNK_MS = 3 * 60 * 1000;

export interface EditWorkspacePaths {
	root: string;
	projectPath: string;
	mediaDir: string;
	indexDir: string;
	highlightsDir: string;
	workDir: string;
	rendersDir: string;
	skillsDir: string;
	stateDir: string;
}

export function editWorkspacePaths(root: string): EditWorkspacePaths {
	return {
		root,
		projectPath: path.join(root, "project.json"),
		mediaDir: path.join(root, "media"),
		indexDir: path.join(root, "index"),
		highlightsDir: path.join(root, "highlights"),
		workDir: path.join(root, "work"),
		rendersDir: path.join(root, "renders"),
		skillsDir: path.join(root, ".claude", "skills"),
		stateDir: path.join(root, ".guide"),
	};
}

export interface EditSkill {
	id: string;
	name: string;
	description: string;
	body: string;
}

export const EDIT_SKILLS: EditSkill[] = [
	{
		id: "reading-footage",
		name: "reading-footage",
		description:
			"How to understand long footage without watching it: probe, skim the chunked transcript, then look at contact sheets only where it matters.",
		body: `# Reading footage

You cannot watch video. You read transcripts and look at still frames. Work
top-down so a 40-minute file costs about as much as a 2-minute one.

1. **Probe.** \`./ffprobe -v error -show_entries format=duration:stream=width,height,r_frame_rate -of json media/<file>\`
2. **Skim the transcript.** \`index/<source>.transcript.txt\` is split into
   3-minute chunks under \`## m:ss – m:ss\` headings. Read the whole file when
   it is short; for long files, Grep it for topics first and read only the
   chunks that matter. Times are source times.
3. **Look where it matters.** Make a contact sheet for a stretch you need to
   see — one frame every N seconds, tiled:
   \`./ffmpeg -y -ss 120 -t 60 -i media/<file> -vf "fps=1/5,scale=320:-1,tile=4x3" -frames:v 1 work/sheet-0200.jpg\`
   then Read the image. For one exact moment:
   \`./ffmpeg -y -ss 754.2 -i media/<file> -frames:v 1 -vf scale=960:-1 work/frame-754.jpg\`
4. **Find dead air.** \`./ffmpeg -i media/<file> -af silencedetect=n=-35dB:d=0.6 -f null -\`
   prints silence_start / silence_end lines.
5. **Find shot changes.** \`./ffmpeg -i media/<file> -vf "select='gt(scene,0.3)',showinfo" -f null -\`

Never make contact sheets for a whole long file at once. Sample, then zoom in.
If there is no transcript file, say so to the user and work from frames.
`,
	},
	{
		id: "cutting",
		name: "cutting",
		description:
			"How to choose cut points that sound and look clean, and how to record the cut in project.json.",
		body: `# Cutting

- Cut on word boundaries from \`index/<source>.words.json\`, never mid-word.
  Start a clip ~80 ms before the first word and end it ~120 ms after the last.
- Prefer cutting inside silences. Do not leave gaps over ~0.6 s unless the
  pause is doing work.
- Keep the speaker's sentence whole unless the user asked for tighter.
- Clips play in array order. To reorder, reorder the array. To remove a
  section, split the clip around it.
- Use \`speed\` (0.25–4) for long silent screen actions instead of cutting
  them out entirely, so the viewer keeps their place.
- After writing project.json, check the total duration against what the user
  asked for, and say the final length in your reply.
`,
	},
	{
		id: "rendering-shots",
		name: "rendering-shots",
		description:
			"When and how to render a new shot with ffmpeg (title card, crop to vertical, freeze frame) and add it to the edit.",
		body: `# Rendering new shots

Render only what the edit cannot express as a cut. Write new files into
\`renders/\`, then add each one to \`sources\` and place it in \`clips\`.

- **Title card:** \`./ffmpeg -y -f lavfi -i color=c=0x111827:s=1920x1080:d=2.5 -vf "drawtext=text='Chapter 2':fontcolor=white:fontsize=96:x=(w-tw)/2:y=(h-th)/2" -c:v libx264 -pix_fmt yuv420p renders/title-ch2.mp4\`
- **Vertical crop:** \`./ffmpeg -y -ss 30 -t 12 -i media/<file> -vf "crop=ih*9/16:ih,scale=1080:1920" -c:a copy renders/short-1.mp4\`
- **Freeze frame:** \`./ffmpeg -y -ss 12.4 -i media/<file> -frames:v 1 work/f.png\` then
  \`./ffmpeg -y -loop 1 -t 2 -i work/f.png -c:v libx264 -pix_fmt yuv420p renders/freeze.mp4\`

Always encode H.264 + yuv420p so the editor can play it. Never write into
\`media/\` — those are the user's footage.
`,
	},
];

function skillFileContents(skill: EditSkill): string {
	return `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\n${skill.body}`;
}

export interface ClaudeDocInput {
	tools: SessionToolName[];
	transcribed: boolean;
	format: EditFormat;
}

/** CLAUDE.md — Claude Code reads it from its working directory on every turn. */
export function buildClaudeDoc(input: ClaudeDocInput): string {
	const tools =
		input.tools.length > 0
			? input.tools.map((tool) => `\`./${tool}\``).join(" and ")
			: "no media tools (ffmpeg was not found on this machine)";
	return `# Guide Studio — Claude video edit

You are the editor. The user is talking to you through Guide Studio, a video
editor that shows your work live: it draws \`project.json\` as a timeline and
plays it. You do the work; Guide Studio is your screen.

## The one rule

The edit **is** \`project.json\`. Whatever you do with your tools, finish by
writing the cut there. Guide Studio validates it after every turn and tells
you exactly what to fix if it is wrong.

\`\`\`json
{
  "version": 1,
  "title": "Short name for this edit",
  "format": "${input.format}",
  "sources": [{ "id": "talk", "path": "media/talk.mp4", "durationMs": 2400000 }],
  "clips": [
    { "id": "hook", "sourceId": "talk", "inMs": 754200, "outMs": 768900, "label": "The hook" },
    { "id": "demo", "sourceId": "talk", "inMs": 120000, "outMs": 182500, "speed": 1.5 }
  ],
  "captions": [{ "startMs": 0, "endMs": 2400, "text": "Timeline time, not source time" }],
  "notes": "One or two sentences for the user about this cut."
}
\`\`\`

- Clips play in array order; \`inMs\`/\`outMs\` are milliseconds into the source.
- Timeline time (captions, highlights) lays clips end to end at their source
  length; \`speed\` changes how fast a clip plays, not where it sits. The
  playing length is the sum of (outMs - inMs) / speed.
- Paths are relative to this folder. Keep every existing source unless the
  user asks to drop it.
- Edit the file with Edit or Write. Do not delete it.

## Your tools

You have Read, Write, Edit, Glob, Grep, and ${tools}, which work only on
paths inside this folder (no absolute paths, no \`..\`, no URLs). There is no
other shell and no network. Run each tool on its own — no pipes, \`&&\`,
redirects or \`cd\`; anything else is refused. You can see images: Read a
\`.jpg\`/\`.png\`.

${
	input.transcribed
		? "Transcripts are in `index/` — read them before looking at frames."
		: "There are no transcripts for this footage; work from frames and silencedetect."
}

## Skills

- \`.claude/skills/reading-footage/SKILL.md\` — understand long footage cheaply
- \`.claude/skills/cutting/SKILL.md\` — clean cut points
- \`.claude/skills/rendering-shots/SKILL.md\` — make new shots with ffmpeg

## Highlights

When the user marks part of the timeline, the message gives the timeline range,
the clip and source range under it, and a frame in \`highlights/\` with their
box drawn on it. Read that frame. Change only what they marked unless the fix
needs a neighbouring clip too, and say if it did.

## Replying

Talk to the user like an editor: what you changed, the new length, and
anything you were unsure about. Keep it short. Never paste project.json.
`;
}

export interface CreateEditWorkspaceInput {
	baseDir: string;
	sessionId: string;
	format: EditFormat;
}

export function createEditWorkspace(input: CreateEditWorkspaceInput): EditWorkspacePaths {
	const paths = editWorkspacePaths(path.join(input.baseDir, input.sessionId));
	for (const dir of [
		paths.mediaDir,
		paths.indexDir,
		paths.highlightsDir,
		paths.workDir,
		paths.rendersDir,
		paths.skillsDir,
		paths.stateDir,
	]) {
		fs.mkdirSync(dir, { recursive: true });
	}
	for (const skill of EDIT_SKILLS) {
		const dir = path.join(paths.skillsDir, skill.id);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, "SKILL.md"), skillFileContents(skill), "utf8");
	}
	return paths;
}

export function writeClaudeDoc(paths: EditWorkspacePaths, input: ClaudeDocInput): void {
	fs.writeFileSync(path.join(paths.root, "CLAUDE.md"), buildClaudeDoc(input), "utf8");
}

/** A stable, readable source id from a file name: "Team Call (2).mov" → "team-call-2". */
export function sourceIdFor(fileName: string, taken: Set<string>): string {
	const base =
		path
			.parse(fileName)
			.name.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 40) || "source";
	let id = base;
	for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
	taken.add(id);
	return id;
}

/** Clone a file into the session: copy-on-write where the filesystem has it. */
export function cloneIntoSession(sourcePath: string, destination: string): void {
	fs.copyFileSync(sourcePath, destination, fs.constants.COPYFILE_FICLONE);
}

export async function probeDurationMs(
	ffprobePath: string,
	filePath: string,
	env?: Record<string, string>,
): Promise<number | undefined> {
	try {
		const { stdout } = await execFileAsync(
			ffprobePath,
			["-v", "error", "-show_entries", "format=duration", "-of", "json", filePath],
			{ env: { ...process.env, ...env }, timeout: 30_000 },
		);
		const seconds = Number(JSON.parse(stdout)?.format?.duration);
		return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : undefined;
	} catch {
		return undefined;
	}
}

export interface TranscriptWord {
	text: string;
	startMs: number;
	endMs: number;
}

/**
 * The skimmable transcript: phrases split on sentence punctuation or pauses,
 * grouped under 3-minute chunk headings so Claude can Grep for a topic and
 * read only the chunk it lands in.
 */
export function formatTranscript(sourceId: string, words: TranscriptWord[]): string {
	const lines: string[] = [`# Transcript: ${sourceId} (source times)`, ""];
	let chunk = -1;
	let phrase: TranscriptWord[] = [];
	const flush = () => {
		if (phrase.length === 0) return;
		const first = phrase[0];
		const last = phrase[phrase.length - 1];
		const textLine = phrase
			.map((word) => word.text.trim())
			.filter(Boolean)
			.join(" ")
			.replace(/\s+([,.!?;:])/g, "$1");
		if (textLine) {
			lines.push(`[${formatTimecode(first.startMs)} – ${formatTimecode(last.endMs)}] ${textLine}`);
		}
		phrase = [];
	};
	for (const [index, word] of words.entries()) {
		const wordChunk = Math.floor(word.startMs / TRANSCRIPT_CHUNK_MS);
		if (wordChunk !== chunk) {
			flush();
			chunk = wordChunk;
			if (lines.length > 2) lines.push("");
			lines.push(
				`## ${formatTimecode(chunk * TRANSCRIPT_CHUNK_MS)} – ${formatTimecode((chunk + 1) * TRANSCRIPT_CHUNK_MS)}`,
			);
		}
		phrase.push(word);
		const next = words[index + 1];
		const pause = next ? next.startMs - word.endMs : 0;
		if (/[.!?]$/.test(word.text.trim()) || pause > 700 || phrase.length >= 24) flush();
	}
	flush();
	return `${lines.join("\n")}\n`;
}

export function writeTranscriptIndex(
	paths: EditWorkspacePaths,
	sourceId: string,
	words: TranscriptWord[],
): void {
	fs.writeFileSync(
		path.join(paths.indexDir, `${sourceId}.transcript.txt`),
		formatTranscript(sourceId, words),
		"utf8",
	);
	// Compact keys: a 40-minute talk is ~6k words, and Claude reads this in pieces.
	const compact = words.map((word) => ({ w: word.text.trim(), s: word.startMs, e: word.endMs }));
	fs.writeFileSync(
		path.join(paths.indexDir, `${sourceId}.words.json`),
		`${JSON.stringify({ sourceId, keys: { w: "word", s: "startMs", e: "endMs" }, words: compact })}\n`,
		"utf8",
	);
}

/** The starting edit: every source, whole, in import order. */
export function initialProject(
	title: string,
	format: EditFormat,
	sources: EditSource[],
): EditProject {
	return {
		version: 1,
		title,
		format,
		sources,
		clips: sources
			.filter((source) => source.durationMs !== undefined)
			.map((source) => ({
				id: source.id,
				sourceId: source.id,
				inMs: 0,
				outMs: source.durationMs as number,
				speed: 1,
			})),
		captions: [],
	};
}
