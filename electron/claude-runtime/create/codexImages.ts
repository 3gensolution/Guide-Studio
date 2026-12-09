import { constants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const CODEX_THREAD_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

async function isDirectory(directory: string): Promise<boolean> {
	try {
		return (await fs.lstat(directory)).isDirectory();
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw error;
	}
}

async function ensureDirectory(directory: string): Promise<void> {
	try {
		await fs.mkdir(directory);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		if (!(await isDirectory(directory))) throw error;
	}
}

export async function importCodexImages(workspaceRoot: string, threadId: string): Promise<void> {
	if (!CODEX_THREAD_ID.test(threadId)) return;
	// A relative CODEX_HOME is resolved from the same cwd as the CLI.
	const codexHome = process.env.CODEX_HOME
		? path.resolve(workspaceRoot, process.env.CODEX_HOME)
		: path.join(os.homedir(), ".codex");
	const generatedImages = path.join(codexHome, "generated_images");
	const source = path.join(generatedImages, threadId);
	if (!(await isDirectory(generatedImages)) || !(await isDirectory(source))) return;
	const images = (await fs.readdir(source, { withFileTypes: true })).filter(
		(entry) => entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()),
	);
	if (images.length === 0) return;

	// Keep names stable across resumed turns and separate images from different threads.
	const output = path.join(workspaceRoot, "generated-images");
	const destination = path.join(output, threadId);
	await ensureDirectory(output);
	await ensureDirectory(destination);
	for (const { name } of images) {
		try {
			await fs.copyFile(
				path.join(source, name),
				path.join(destination, name),
				constants.COPYFILE_EXCL,
			);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
	}
}
