import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildArgs, childEnv, DENIED_TOOLS, explainClaudeError } from "./session";

describe("buildArgs", () => {
	const args = buildArgs("do the thing", "/sessions/s1", "claude-opus-5");

	it("runs headless with the streaming envelope format", () => {
		expect(args.slice(0, 2)).toEqual(["-p", "do the thing"]);
		expect(args).toContain("--output-format");
		expect(args).toContain("stream-json");
		// stream-json only emits the full envelope stream alongside --verbose.
		expect(args).toContain("--verbose");
	});

	it("always pins the model explicitly", () => {
		// An unpinned old CLI defaults to a retired model id and 404s.
		expect(args[args.indexOf("--model") + 1]).toBe("claude-opus-5");
	});

	it("confines the run to the session folder", () => {
		expect(args[args.indexOf("--add-dir") + 1]).toBe("/sessions/s1");
	});

	it("denies shell and network tools", () => {
		const denied = args.slice(args.indexOf("--disallowedTools") + 1);
		for (const tool of DENIED_TOOLS) expect(denied).toContain(tool);
	});

	it("grants one narrow shell prefix by lifting only the blanket Bash denial", () => {
		// A deny rule outranks an allow rule, so Bash(./hf:*) would be dead
		// while "Bash" stayed denied.
		const granted = buildArgs("x", "/sessions/s1", "claude-opus-5", ["Bash(./hf:*)"]);
		const allowed = granted.slice(
			granted.indexOf("--allowedTools") + 1,
			granted.indexOf("--disallowedTools"),
		);
		const denied = granted.slice(
			granted.indexOf("--disallowedTools") + 1,
			granted.indexOf("--add-dir"),
		);
		expect(allowed).toContain("Bash(./hf:*)");
		expect(denied).not.toContain("Bash");
		for (const tool of DENIED_TOOLS.filter((tool) => tool !== "Bash")) {
			expect(denied).toContain(tool);
		}
	});
});

describe("childEnv", () => {
	it("strips ELECTRON_RUN_AS_NODE so the CLI resolves its own runtime", () => {
		const env = childEnv({ ELECTRON_RUN_AS_NODE: "1", PATH: "/usr/bin" });
		expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
	});

	it("widens PATH for a GUI launch", () => {
		const env = childEnv({ PATH: "/usr/bin" });
		expect(env.PATH?.split(path.delimiter)).toContain("/usr/local/bin");
	});
});

describe("explainClaudeError", () => {
	it("turns a spent usage window into a reset time", () => {
		const message = explainClaudeError("Claude AI usage limit reached|1792782000");
		expect(message).toContain("Your Claude usage limit was reached");
		expect(message).toContain("It resets at");
		expect(message).toContain("Codex");
	});

	it("leaves other errors alone", () => {
		expect(explainClaudeError("API Error: 500")).toBeUndefined();
		expect(explainClaudeError(undefined)).toBeUndefined();
	});
});
