import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fillPrompt } from './agents.js';
import { runArgv, runShell, tail } from './exec.js';
import {
	addWorktree,
	commitAll,
	diffStat,
	ensureExcluded,
	repoRoot,
	resolveSha
} from './git.js';
import { pickWinner, scoreResults } from './score.js';
import type { AgentResult, AgentSpec, RaceOptions, RaceReport } from './types.js';

export function newRunId(now = new Date()): string {
	const stamp = now.toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
	return `${stamp}-${Math.random().toString(36).slice(2, 6)}`;
}

export function runsDir(root: string): string {
	return join(root, '.agentrace', 'runs');
}

export function branchName(runId: string, agent: string): string {
	return `agentrace/${runId}/${agent.replace(/[^A-Za-z0-9._-]/g, '-')}`;
}

async function runOne(
	spec: AgentSpec,
	opts: RaceOptions,
	root: string,
	runId: string,
	baseSha: string
): Promise<Omit<AgentResult, 'score' | 'rank'>> {
	const log = opts.log ?? (() => {});
	const branch = branchName(runId, spec.name);
	const worktree = join(runsDir(root), runId, spec.name.replace(/[^A-Za-z0-9._-]/g, '-'));
	const empty = { files: 0, additions: 0, deletions: 0, fileList: [] as string[] };
	const base = {
		agent: spec.name,
		branch,
		worktree,
		exitCode: null as number | null,
		timedOut: false,
		durationMs: 0,
		completed: false,
		diff: empty,
		tests: { ran: false, passed: false, durationMs: 0, outputTail: '' },
		usage: {},
		outputTail: ''
	};

	try {
		addWorktree(root, worktree, branch, baseSha);
	} catch (err) {
		return { ...base, error: (err as Error).message };
	}

	if (opts.setup) {
		log(`[${spec.name}] setup: ${opts.setup}`);
		const setup = await runShell(opts.setup, { cwd: worktree, timeoutMs: opts.timeoutSec * 1000 });
		if (setup.exitCode !== 0) {
			return { ...base, error: `setup failed (exit ${setup.exitCode}): ${tail(setup.stderr || setup.stdout, 6)}` };
		}
	}

	log(`[${spec.name}] running...`);
	const argv = fillPrompt(spec.command, opts.prompt);
	const res = await runArgv(argv, {
		cwd: worktree,
		timeoutMs: opts.timeoutSec * 1000,
		env: { AGENTRACE_PROMPT: opts.prompt, AGENTRACE_AGENT: spec.name }
	});

	let committed = false;
	try {
		committed = commitAll(worktree, `agentrace: ${spec.name}`);
	} catch (err) {
		return { ...base, exitCode: res.exitCode, timedOut: res.timedOut, durationMs: res.durationMs, error: (err as Error).message };
	}
	const diff = committed ? diffStat(worktree, baseSha) : empty;
	const completed = res.exitCode === 0 && !res.timedOut && diff.files > 0;
	log(`[${spec.name}] ${res.timedOut ? 'timed out' : `exit ${res.exitCode}`} in ${(res.durationMs / 1000).toFixed(1)}s, ${diff.files} file(s) changed`);

	let tests = base.tests;
	if (opts.test) {
		log(`[${spec.name}] tests: ${opts.test}`);
		const t = await runShell(opts.test, { cwd: worktree, timeoutMs: opts.timeoutSec * 1000 });
		tests = {
			ran: true,
			passed: t.exitCode === 0 && !t.timedOut,
			durationMs: t.durationMs,
			outputTail: tail(t.stdout + (t.stderr ? `\n${t.stderr}` : ''), 15)
		};
		log(`[${spec.name}] tests ${tests.passed ? 'passed' : 'failed'}`);
	}

	const usage = spec.parseUsage ? spec.parseUsage(res.stdout) : {};
	return {
		...base,
		exitCode: res.exitCode,
		timedOut: res.timedOut,
		durationMs: res.durationMs,
		completed,
		diff,
		tests,
		usage,
		outputTail: tail(res.stdout || res.stderr, 15)
	};
}

export async function runRace(opts: RaceOptions): Promise<RaceReport> {
	if (opts.agents.length === 0) throw new Error('No agents to race.');
	const root = repoRoot(opts.cwd);
	const baseSha = resolveSha(root, opts.base);
	ensureExcluded(root);

	const runId = newRunId();
	mkdirSync(join(runsDir(root), runId), { recursive: true });

	const queue = [...opts.agents];
	const raw: Array<Omit<AgentResult, 'score' | 'rank'>> = [];
	const workers = Array.from({ length: Math.max(1, Math.min(opts.concurrency, queue.length)) }, async () => {
		for (let next = queue.shift(); next; next = queue.shift()) {
			raw.push(await runOne(next, opts, root, runId, baseSha));
		}
	});
	await Promise.all(workers);

	const hasTests = Boolean(opts.test);
	const results = scoreResults(raw, hasTests);
	const report: RaceReport = {
		runId,
		createdAt: new Date().toISOString(),
		prompt: opts.prompt,
		base: opts.base,
		baseSha,
		repo: root,
		test: opts.test,
		results,
		winner: pickWinner(results, hasTests)
	};
	writeFileSync(join(runsDir(root), runId, 'report.json'), JSON.stringify(report, null, 2));
	return report;
}
