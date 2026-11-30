/**
 * Keeps one source of truth for project instructions (CLAUDE.md, "Source of
 * truth for instructions"): CLAUDE.md and .claude/commands hold the rules;
 * .github/copilot-instructions.md and .github/prompts/*.prompt.md may only
 * point to them. Fails with a message naming each file that drifted.
 * Usage: node tools/check-instructions.mjs
 */
/* global console */
import { existsSync, readdirSync, readFileSync } from "node:fs";

const problems = [];
const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const body = (text) => text.replace(/^---\n[\s\S]*?\n---\n/, "");
const meaningful = (text) => text.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);

for (let n = 0; n <= 6; n += 1) {
  if (!existsSync(`.claude/commands/step-${n}.md`)) problems.push(`.claude/commands/step-${n}.md is missing.`);
}
if (!existsSync("CLAUDE.md")) problems.push("CLAUDE.md is missing.");

for (const name of readdirSync(".github/prompts").filter((file) => file.endsWith(".prompt.md"))) {
  const path = `.github/prompts/${name}`;
  const step = /^0(\d)-/.exec(name)?.[1];
  const text = body(read(path));
  const lines = meaningful(text);
  const target = `.claude/commands/step-${step}.md`;
  if (step === undefined) problems.push(`${path}: name must start with 0N- (N = step number).`);
  else if (!text.includes(target)) problems.push(`${path}: must point to ${target}.`);
  else if (!existsSync(target)) problems.push(`${path}: points to ${target}, which does not exist.`);
  if (lines.length > 3 || lines.some((line) => /^(#|- |\* |\d+\. )/.test(line))) {
    problems.push(`${path}: contains its own instructions (headings, lists or more than 3 lines). Put rules in CLAUDE.md or .claude/commands and keep only the pointer.`);
  }
}

const copilot = ".github/copilot-instructions.md";
if (existsSync(copilot)) {
  const text = read(copilot);
  if (!text.includes("CLAUDE.md")) problems.push(`${copilot}: must point to CLAUDE.md.`);
  if (meaningful(text).length > 12) problems.push(`${copilot}: is longer than a pointer (over 12 lines). Move rules into CLAUDE.md.`);
}

if (problems.length > 0) {
  console.error(`Instruction files drifted from CLAUDE.md / .claude/commands:\n- ${problems.join("\n- ")}`);
  globalThis.process.exitCode = 1;
} else {
  console.log("Instruction files: one source of truth (CLAUDE.md, .claude/commands).");
}
