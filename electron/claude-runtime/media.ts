// ── ffmpeg for agent sessions ─────────────────────────────────────────────
//
// The two things every agent session needs from ffmpeg: the binaries to hand
// the agent (behind the guard in edit/toolGuard.ts), and single frames — the
// still the user draws on, and the marked screenshot the agent is shown.

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { findRemotionFfmpeg, getProductionFfmpegPath, isRemotionBundledFfmpeg } from "../ffmpeg";
import type { HighlightBox } from "./edit/editTurn";
import type { ResolvedTool, SessionToolName } from "./edit/toolGuard";

const execFileAsync = promisify(execFile);
const LIBRARY_VAR = process.platform === "darwin" ? "DYLD_LIBRARY_PATH" : "LD_LIBRARY_PATH";

/** Remotion's ffmpeg needs its sibling dylibs on the library path. */
function libraryEnv(binary: string): Record<string, string> | undefined {
	const sibling = path.join(
		path.dirname(binary),
		process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg",
	);
	return isRemotionBundledFfmpeg(sibling) && process.platform !== "win32"
		? { [LIBRARY_VAR]: path.dirname(binary) }
		: undefined;
}

/** ffmpeg and ffprobe for the session wrappers; a full system build when there is one. */
export async function resolveSessionTools(): Promise<
	Partial<Record<SessionToolName, ResolvedTool>>
> {
	const ffmpeg = await getProductionFfmpegPath();
	if (!ffmpeg) return {};
	const ext = process.platform === "win32" ? ".exe" : "";
	const tool = (binaryPath: string): ResolvedTool => {
		const env = libraryEnv(binaryPath);
		return { binaryPath, ...(env ? { env } : {}) };
	};
	const tools: Partial<Record<SessionToolName, ResolvedTool>> = { ffmpeg: tool(ffmpeg) };
	for (const candidate of [
		path.join(path.dirname(ffmpeg), `ffprobe${ext}`),
		path.join(path.dirname(findRemotionFfmpeg()), `ffprobe${ext}`),
	]) {
		if (fs.existsSync(candidate)) {
			tools.ffprobe = tool(candidate);
			break;
		}
	}
	return tools;
}

/** The ffmpeg filter that burns the user's box into a frame. */
export function boxFilter(box: HighlightBox): string {
	const { x, y, width, height } = box;
	return `drawbox=x=iw*${x.toFixed(4)}:y=ih*${y.toFixed(4)}:w=iw*${width.toFixed(4)}:h=ih*${height.toFixed(4)}:color=red@0.9:t=5`;
}

/**
 * Write one frame of `input` to `output` as a JPEG, scaled to 1280 wide.
 * `atMs` seeks into a video; leave it out for a still image. A seek near
 * the end of a clip — a player paused at its last frame — often yields
 * nothing, so that case decodes the last few seconds and keeps the final
 * frame instead of failing.
 */
export async function extractFrame(
	input: string,
	output: string,
	options: { atMs?: number; box?: HighlightBox } = {},
): Promise<boolean> {
	const ffmpeg = await getProductionFfmpegPath();
	if (!ffmpeg) return false;
	const filters = ["scale=1280:-2", ...(options.box ? [boxFilter(options.box)] : [])];
	const env = libraryEnv(ffmpeg);
	const run = async (seek: string[], frames: string[] = ["-frames:v", "1"]) => {
		fs.rmSync(output, { force: true });
		try {
			await execFileAsync(
				ffmpeg,
				[
					"-hide_banner",
					"-nostdin",
					"-y",
					...seek,
					"-i",
					input,
					...frames,
					"-vf",
					filters.join(","),
					output,
				],
				{ timeout: 30_000, env: env ? { ...process.env, ...env } : process.env },
			);
		} catch {
			/* judged by whether a frame was written */
		}
		return fs.existsSync(output) && fs.statSync(output).size > 0;
	};
	if (options.atMs === undefined) return await run([]);
	const seconds = options.atMs / 1000;
	return (
		(await run(["-ss", seconds.toFixed(3)])) ||
		// `-update 1` rewrites the one output file per frame, leaving the last.
		(seconds > 0 && (await run(["-ss", Math.max(0, seconds - 3).toFixed(3)], ["-update", "1"])))
	);
}

/** A frame as a data URL, for the user to draw on. */
export async function frameDataUrl(
	input: string,
	scratch: string,
	atMs?: number,
): Promise<string | undefined> {
	if (!(await extractFrame(input, scratch, atMs !== undefined ? { atMs } : {}))) return undefined;
	return `data:image/jpeg;base64,${fs.readFileSync(scratch).toString("base64")}`;
}
