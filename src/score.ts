import type { AgentResult } from './types.js';

export const WEIGHTS = {
	completed: 30,
	tests: 40,
	diff: 20,
	speed: 10
} as const;

type Scorable = Pick<AgentResult, 'agent' | 'completed' | 'durationMs' | 'diff' | 'tests' | 'usage'>;

/**
 * Score every result from 0 to 100 and rank them.
 *
 * - completed: exited 0 in time AND changed at least one file.
 * - tests:     the --test command passed, for agents that completed (only counted when a test command was given).
 * - diff:      among agents that completed, the smallest change scores 1, bigger ones less (min/size).
 * - speed:     among agents that completed, the fastest scores 1, slower ones less (min/time).
 *
 * When there is no test command its weight is dropped and the rest is rescaled to 100.
 * Ties break on lower cost, then faster time.
 */
export function scoreResults<T extends Scorable>(results: T[], hasTests: boolean): Array<T & { score: number; rank: number }> {
	const done = results.filter((r) => r.completed);
	const size = (r: Scorable) => Math.max(1, r.diff.additions + r.diff.deletions);
	const smallest = done.length ? Math.min(...done.map(size)) : 1;
	const fastest = done.length ? Math.min(...done.map((r) => Math.max(1, r.durationMs))) : 1;

	const maxPoints = WEIGHTS.completed + WEIGHTS.diff + WEIGHTS.speed + (hasTests ? WEIGHTS.tests : 0);

	const scored = results.map((r) => {
		let points = 0;
		if (r.completed) {
			points += WEIGHTS.completed;
			points += WEIGHTS.diff * (smallest / size(r));
			points += WEIGHTS.speed * (fastest / Math.max(1, r.durationMs));
		}
		// tests only count for agents that actually changed something, otherwise a no-op would pass an already-green suite
		if (hasTests && r.completed && r.tests.ran && r.tests.passed) points += WEIGHTS.tests;
		return { ...r, score: Math.round((points / maxPoints) * 1000) / 10, rank: 0 };
	});

	scored.sort((a, b) => {
		if (b.score !== a.score) return b.score - a.score;
		const ca = a.usage.costUsd ?? Infinity;
		const cb = b.usage.costUsd ?? Infinity;
		if (ca !== cb) return ca - cb;
		return a.durationMs - b.durationMs;
	});
	scored.forEach((r, i) => (r.rank = i + 1));
	return scored;
}

/** A winner needs to have produced something that works: tests passed (if any) or at least completed. */
export function pickWinner(results: AgentResult[], hasTests: boolean): string | null {
	const best = results[0];
	if (!best) return null;
	if (!best.completed) return null;
	if (hasTests && !best.tests.passed) return null;
	return best.agent;
}
