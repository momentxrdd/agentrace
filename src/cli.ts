#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { PRESETS, resolveAgents } from './agents.js';
import { currentBranch, deleteBranch, isDirty, mergeBranch, removeWorktree, repoRoot } from './git.js';
import { runRace, runsDir } from './race.js';
import { renderMarkdown, renderSummary } from './report.js';
import type { RaceReport } from './types.js';
import { bold, dim, red, yellow } from './ui.js';

const HELP = `${bold('agentrace')} - race coding agents on the same task and compare the results

${bold('Usage')}
  agentrace run -p "<prompt>" [options]     race agents in isolated git worktrees
  agentrace merge <agent> [--run <id>]      merge the winning agent's branch into your current branch
  agentrace clean [--run <id>]              remove worktrees and branches (all runs by default)
  agentrace list                            show previous runs
  agentrace agents                          show built-in agents and whether they are installed

${bold('run options')}
  -p, --prompt <text>        the task every agent receives (or --prompt-file <path>)
  -a, --agents <a,b>         built-in agents to race (default: every installed one)
      --agent name="cmd"     add a custom agent; {prompt} is replaced with the task
      --test <cmd>           command run in each worktree afterwards; exit 0 = pass
      --setup <cmd>          command run in each worktree before the agent (e.g. "npm ci")
      --base <ref>           commit every agent starts from (default: HEAD)
      --timeout <seconds>    per-agent time limit (default: 900)
      --concurrency <n>      agents running at once (default: 2, use 1 to run one by one)
      --json                 print the report as JSON instead of a table
      --cwd <dir>            repository to race in (default: current directory)

${bold('Examples')}
  agentrace run -p "add input validation to the signup form" --test "npm test"
  agentrace run -p "fix the flaky date parsing" -a claude,codex --setup "npm ci" --test "npm test"
  agentrace run -p "refactor utils.py" --agent aider="aider --yes --message {prompt}"
`;

function fail(message: string): never {
	process.stderr.write(`${red('error:')} ${message}\n`);
	process.exit(1);
}

function isInstalled(bin: string): boolean {
	try {
		execFileSync(process.platform === 'win32' ? 'where' : 'which', [bin], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
}

function listRuns(root: string): string[] {
	const dir = runsDir(root);
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true })
		.filter((d) => d.isDirectory() && existsSync(join(dir, d.name, 'report.json')))
		.map((d) => d.name)
		.sort();
}

function loadReport(root: string, runId: string): RaceReport {
	return JSON.parse(readFileSync(join(runsDir(root), runId, 'report.json'), 'utf8')) as RaceReport;
}

async function cmdRun(argv: string[]): Promise<void> {
	const { values } = parseArgs({
		args: argv,
		options: {
			prompt: { type: 'string', short: 'p' },
			'prompt-file': { type: 'string' },
			agents: { type: 'string', short: 'a' },
			agent: { type: 'string', multiple: true },
			test: { type: 'string' },
			setup: { type: 'string' },
			base: { type: 'string', default: 'HEAD' },
			timeout: { type: 'string', default: '900' },
			concurrency: { type: 'string', default: '2' },
			json: { type: 'boolean', default: false },
			cwd: { type: 'string' }
		},
		allowPositionals: false
	});

	let prompt = values.prompt;
	if (!prompt && values['prompt-file']) prompt = readFileSync(values['prompt-file'], 'utf8').trim();
	if (!prompt) fail('missing --prompt (or --prompt-file)');

	const cwd = values.cwd ?? process.cwd();
	let root: string;
	try {
		root = repoRoot(cwd);
	} catch {
		fail('not inside a git repository');
	}

	const names = values.agents
		? values.agents.split(',')
		: values.agent?.length
			? []
			: Object.keys(PRESETS).filter((n) => isInstalled(PRESETS[n]!.command[0]!));
	if (names.length === 0 && !values.agent?.length) {
		fail('no agents found. Install claude or codex, pick agents with -a, or add one with --agent name="cmd {prompt}"');
	}
	let agents;
	try {
		agents = resolveAgents(names, values.agent ?? []);
	} catch (err) {
		fail((err as Error).message);
	}

	const timeoutSec = Number(values.timeout);
	const concurrency = Number(values.concurrency);
	if (!Number.isFinite(timeoutSec) || timeoutSec <= 0) fail('--timeout must be a positive number of seconds');
	if (!Number.isInteger(concurrency) || concurrency < 1) fail('--concurrency must be a whole number >= 1');

	if (isDirty(root)) {
		process.stderr.write(
			`${yellow('warning:')} you have uncommitted changes. Agents start from ${values.base}, so those changes are not included.\n`
		);
	}

	const log = values.json ? () => {} : (line: string) => process.stderr.write(`${dim(line)}\n`);
	log(`Racing ${agents.map((a) => a.name).join(', ')} from ${values.base} (concurrency ${concurrency})`);

	const report = await runRace({
		prompt,
		agents,
		cwd: root,
		base: values.base ?? 'HEAD',
		setup: values.setup,
		test: values.test,
		timeoutSec,
		concurrency,
		log
	});

	writeFileSync(join(runsDir(root), report.runId, 'report.md'), renderMarkdown(report));
	if (values.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
	else process.stdout.write(`\n${renderSummary(report)}\n`);
	process.exit(report.winner ? 0 : 2);
}

function cmdMerge(argv: string[]): void {
	const { values, positionals } = parseArgs({
		args: argv,
		options: { run: { type: 'string' }, cwd: { type: 'string' } },
		allowPositionals: true
	});
	const agent = positionals[0];
	if (!agent) fail('usage: agentrace merge <agent> [--run <id>]');
	const root = repoRoot(values.cwd ?? process.cwd());
	const runs = listRuns(root);
	const runId = values.run ?? runs[runs.length - 1];
	if (!runId) fail('no runs found');
	const report = loadReport(root, runId);
	const result = report.results.find((r) => r.agent === agent);
	if (!result) fail(`agent "${agent}" is not part of run ${runId} (${report.results.map((r) => r.agent).join(', ')})`);
	if (isDirty(root)) fail('your working tree has uncommitted changes; commit or stash them before merging');
	mergeBranch(root, result.branch, `Merge ${agent} result from agentrace run ${runId}`);
	process.stdout.write(`Merged ${result.branch} into ${currentBranch(root)}\n`);
}

function cmdClean(argv: string[]): void {
	const { values } = parseArgs({
		args: argv,
		options: { run: { type: 'string' }, cwd: { type: 'string' } },
		allowPositionals: false
	});
	const root = repoRoot(values.cwd ?? process.cwd());
	const runs = values.run ? [values.run] : listRuns(root);
	for (const runId of runs) {
		const report = loadReport(root, runId);
		for (const r of report.results) {
			removeWorktree(root, r.worktree);
			deleteBranch(root, r.branch);
		}
	}
	process.stdout.write(`Cleaned ${runs.length} run(s). Reports are kept in .agentrace/runs/.\n`);
}

function cmdList(argv: string[]): void {
	const { values } = parseArgs({ args: argv, options: { cwd: { type: 'string' } }, allowPositionals: false });
	const root = repoRoot(values.cwd ?? process.cwd());
	const runs = listRuns(root);
	if (runs.length === 0) {
		process.stdout.write('No runs yet.\n');
		return;
	}
	for (const runId of runs) {
		const r = loadReport(root, runId);
		process.stdout.write(`${runId}  winner: ${r.winner ?? 'none'}  agents: ${r.results.map((x) => x.agent).join(', ')}  ${dim(r.prompt.slice(0, 60))}\n`);
	}
}

function cmdAgents(): void {
	for (const [name, spec] of Object.entries(PRESETS)) {
		const ok = isInstalled(spec.command[0]!);
		process.stdout.write(`${name.padEnd(8)} ${ok ? 'installed' : dim('not found')}   ${dim(spec.command.join(' '))}\n`);
	}
}

async function main(): Promise<void> {
	const [command, ...rest] = process.argv.slice(2);
	switch (command) {
		case 'run':
			return cmdRun(rest);
		case 'merge':
			return cmdMerge(rest);
		case 'clean':
			return cmdClean(rest);
		case 'list':
			return cmdList(rest);
		case 'agents':
			return cmdAgents();
		case undefined:
		case '-h':
		case '--help':
		case 'help':
			process.stdout.write(HELP);
			return;
		default:
			fail(`unknown command "${command}". Run agentrace --help`);
	}
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
