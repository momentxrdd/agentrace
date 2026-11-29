export interface AgentSpec {
	/** Short name shown in the results table. */
	name: string;
	/** argv template. The literal token `{prompt}` (or a substring containing it) is replaced with the prompt. */
	command: string[];
	/** Optional extractor for cost/token numbers from the agent's stdout. */
	parseUsage?: (stdout: string) => Usage;
}

export interface Usage {
	costUsd?: number;
	inputTokens?: number;
	outputTokens?: number;
}

export interface RaceOptions {
	prompt: string;
	agents: AgentSpec[];
	/** Repository to race in. Defaults to the current directory. */
	cwd: string;
	/** Commit-ish every agent starts from. Defaults to HEAD. */
	base: string;
	/** Shell command run in each worktree before the agent starts (e.g. `npm ci`). */
	setup?: string;
	/** Shell command run in each worktree after the agent finishes. Exit code 0 = pass. */
	test?: string;
	/** Per-agent wall-clock limit in seconds. */
	timeoutSec: number;
	/** How many agents run at the same time. */
	concurrency: number;
	/** Called for progress lines. */
	log?: (line: string) => void;
}

export interface CommandResult {
	exitCode: number | null;
	timedOut: boolean;
	durationMs: number;
	stdout: string;
	stderr: string;
}

export interface DiffStat {
	files: number;
	additions: number;
	deletions: number;
	fileList: string[];
}

export interface AgentResult {
	agent: string;
	branch: string;
	worktree: string;
	exitCode: number | null;
	timedOut: boolean;
	durationMs: number;
	/** Agent exited 0 in time AND changed at least one file. */
	completed: boolean;
	diff: DiffStat;
	tests: { ran: boolean; passed: boolean; durationMs: number; outputTail: string };
	usage: Usage;
	outputTail: string;
	error?: string;
	score: number;
	rank: number;
}

export interface RaceReport {
	runId: string;
	createdAt: string;
	prompt: string;
	base: string;
	baseSha: string;
	repo: string;
	test?: string;
	results: AgentResult[];
	winner: string | null;
}
