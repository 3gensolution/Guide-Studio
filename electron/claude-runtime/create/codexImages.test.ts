import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importCodexImages } from "./codexImages";
import { listMedia } from "./creatorWorkspace";

const threadId = "00000000-0000-4000-8000-000000000001";
const otherThreadId = "00000000-0000-4000-8000-000000000002";

describe("importCodexImages", () => {
	let scratch: string;
	let workspace: string;
	let generatedImages: string;
	let source: string;

	beforeEach(async () => {
		scratch = await fs.mkdtemp(path.join(os.tmpdir(), "guide-codex-images-"));
		workspace = path.join(scratch, "conversation");
		const codexHome = path.join(scratch, "codex-home");
		vi.stubEnv("CODEX_HOME", path.relative(workspace, codexHome));
		generatedImages = path.join(codexHome, "generated_images");
		source = path.join(generatedImages, threadId);
		await fs.mkdir(workspace);
	});

	afterEach(async () => {
		vi.unstubAllEnvs();
		await fs.rm(scratch, { force: true, recursive: true });
	});

	it("publishes images from the current thread and only adds missing files on resume", async () => {
		const otherSource = path.join(generatedImages, otherThreadId);
		const original = Buffer.alloc(128, 1);
		const revision = Buffer.alloc(128, 2);
		await fs.mkdir(source, { recursive: true });
		await fs.mkdir(otherSource);
		await fs.writeFile(path.join(source, "cover.png"), original);
		await fs.writeFile(path.join(source, "note.txt"), original);
		await fs.writeFile(path.join(otherSource, "other.png"), original);

		await importCodexImages(workspace, threadId);
		const cover = `generated-images/${threadId}/cover.png`;
		expect(listMedia(workspace)).toMatchObject([{ path: cover, kind: "image", attached: false }]);
		expect(await fs.readFile(path.join(workspace, cover))).toEqual(original);

		await fs.writeFile(path.join(workspace, cover), revision);
		await fs.writeFile(path.join(source, "variant.webp"), original);
		await importCodexImages(workspace, threadId);
		expect((await fs.readdir(path.dirname(path.join(workspace, cover)))).sort()).toEqual([
			"cover.png",
			"variant.webp",
		]);
		expect(await fs.readFile(path.join(workspace, cover))).toEqual(revision);
		expect(await fs.readFile(path.join(source, "cover.png"))).toEqual(original);
	});

	it("does nothing for a missing thread or an invalid thread ID", async () => {
		await importCodexImages(workspace, threadId);
		await fs.mkdir(generatedImages, { recursive: true });
		await fs.writeFile(path.join(generatedImages, "..", "private.png"), Buffer.alloc(128));
		await importCodexImages(workspace, "..");
		expect(await fs.readdir(workspace)).toEqual([]);
	});

	it("refuses to copy through an output directory symlink", async () => {
		await fs.mkdir(source, { recursive: true });
		await fs.writeFile(path.join(source, "cover.png"), Buffer.alloc(128));
		const outside = path.join(scratch, "outside");
		await fs.mkdir(outside);
		await fs.symlink(outside, path.join(workspace, "generated-images"), "junction");

		await expect(importCodexImages(workspace, threadId)).rejects.toMatchObject({ code: "EEXIST" });
		expect(await fs.readdir(outside)).toEqual([]);
	});
});
