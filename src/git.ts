import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DiffStat } from './types.js';

export function git(cwd: string, args: string[], opts: { allowFail?: boolean } = {}): string {
	try {
		return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
	} catch (err) {
		if (opts.allowFail) return '';
		const e = err as { stderr?: string; message: string };
		throw new Error(`git ${args.join(' ')} failed: ${(e.stderr || e.message).toString().trim()}`);
	}
}

export function repoRoot(cwd: string): string {
	return resolve(git(cwd, ['rev-parse', '--show-toplevel']).trim());
}

export function resolveSha(cwd: string, ref: string): string {
	return git(cwd, ['rev-parse', '--verify', `${ref}^{commit}`]).trim();
}

export function currentBranch(cwd: string): string {
	return git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
}

export function isDirty(cwd: string): boolean {
	return git(cwd, ['status', '--porcelain']).trim().length > 0;
}

/** Keep `.agentrace/` out of `git status` without touching the user's .gitignore. */
export function ensureExcluded(root: string): void {
	const commonDir = resolve(root, git(root, ['rev-parse', '--git-common-dir']).trim());
	const info = join(commonDir, 'info');
	const file = join(info, 'exclude');
	mkdirSync(info, { recursive: true });
	const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
	if (!current.split('\n').some((l) => l.trim() === '.agentrace/')) {
		if (!existsSync(file)) writeFileSync(file, '');
		appendFileSync(file, `${current && !current.endsWith('\n') ? '\n' : ''}.agentrace/\n`);
	}
}

export function addWorktree(root: string, path: string, branch: string, base: string): void {
	git(root, ['worktree', 'add', '-q', '-b', branch, path, base]);
}

export function removeWorktree(root: string, path: string): void {
	git(root, ['worktree', 'remove', '--force', path], { allowFail: true });
}

export function deleteBranch(root: string, branch: string): void {
	git(root, ['branch', '-D', branch], { allowFail: true });
}

const IDENTITY = ['-c', 'user.name=agentrace', '-c', 'user.email=agentrace@users.noreply.github.com', '-c', 'commit.gpgsign=false'];

/** Stage everything the agent produced and commit it so the branch is mergeable. */
export function commitAll(worktree: string, message: string): boolean {
	git(worktree, ['add', '-A']);
	const pending = git(worktree, ['status', '--porcelain']).trim();
	if (!pending) return false;
	git(worktree, [...IDENTITY, 'commit', '-q', '--no-verify', '-m', message]);
	return true;
}

export function parseNumstat(output: string): DiffStat {
	const stat: DiffStat = { files: 0, additions: 0, deletions: 0, fileList: [] };
	for (const line of output.split('\n')) {
		if (!line.trim()) continue;
		const [add, del, ...rest] = line.split('\t');
		const name = rest.join('\t');
		if (!name) continue;
		stat.files++;
		stat.fileList.push(name);
		// binary files show "-" for both counts
		if (add !== '-') stat.additions += Number(add) || 0;
		if (del !== '-') stat.deletions += Number(del) || 0;
	}
	return stat;
}

export function diffStat(worktree: string, base: string): DiffStat {
	return parseNumstat(git(worktree, ['diff', '--numstat', base, 'HEAD']));
}

export function mergeBranch(root: string, branch: string, message: string): void {
	git(root, [...IDENTITY, 'merge', '--no-ff', '-m', message, branch]);
}
