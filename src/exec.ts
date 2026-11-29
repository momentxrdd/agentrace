import spawn from 'cross-spawn';
import { execFileSync, spawn as nodeSpawn } from 'node:child_process';
import type { CommandResult } from './types.js';

const MAX_CAPTURE = 2_000_000;

function killTree(pid: number | undefined): void {
	if (!pid) return;
	try {
		if (process.platform === 'win32') {
			execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
		} else {
			process.kill(-pid, 'SIGKILL');
		}
	} catch {
		/* already gone */
	}
}

function append(buf: string, chunk: Buffer): string {
	const next = buf + chunk.toString('utf8');
	return next.length > MAX_CAPTURE ? next.slice(next.length - MAX_CAPTURE) : next;
}

export interface RunOptions {
	cwd: string;
	timeoutMs: number;
	env?: Record<string, string>;
}

/** Run argv (no shell) with a wall-clock timeout. Resolves, never rejects. */
export function runArgv(argv: string[], opts: RunOptions): Promise<CommandResult> {
	const started = Date.now();
	return new Promise((resolve) => {
		let stdout = '';
		let stderr = '';
		let timedOut = false;
		let settled = false;
		const [cmd, ...args] = argv;
		if (!cmd) {
			resolve({ exitCode: null, timedOut: false, durationMs: 0, stdout: '', stderr: 'empty command' });
			return;
		}
		const child = spawn(cmd, args, {
			cwd: opts.cwd,
			env: { ...process.env, ...opts.env },
			stdio: ['ignore', 'pipe', 'pipe'],
			detached: process.platform !== 'win32'
		});
		const finish = (exitCode: number | null) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve({ exitCode, timedOut, durationMs: Date.now() - started, stdout, stderr });
		};
		const timer = setTimeout(() => {
			timedOut = true;
			killTree(child.pid);
		}, opts.timeoutMs);
		child.stdout?.on('data', (c: Buffer) => (stdout = append(stdout, c)));
		child.stderr?.on('data', (c: Buffer) => (stderr = append(stderr, c)));
		child.on('error', (err) => {
			stderr += `\n${err.message}`;
			finish(null);
		});
		child.on('close', (code) => finish(code));
	});
}

/** Run a command line through the platform shell (for user-supplied --setup / --test strings). */
export function runShell(command: string, opts: RunOptions): Promise<CommandResult> {
	const started = Date.now();
	return new Promise((resolve) => {
		let stdout = '';
		let stderr = '';
		let timedOut = false;
		let settled = false;
		const child = nodeSpawn(command, {
			cwd: opts.cwd,
			env: { ...process.env, ...opts.env },
			shell: true,
			stdio: ['ignore', 'pipe', 'pipe'],
			detached: process.platform !== 'win32'
		});
		const finish = (exitCode: number | null) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve({ exitCode, timedOut, durationMs: Date.now() - started, stdout, stderr });
		};
		const timer = setTimeout(() => {
			timedOut = true;
			killTree(child.pid);
		}, opts.timeoutMs);
		child.stdout?.on('data', (c: Buffer) => (stdout = append(stdout, c)));
		child.stderr?.on('data', (c: Buffer) => (stderr = append(stderr, c)));
		child.on('error', (err) => {
			stderr += `\n${err.message}`;
			finish(null);
		});
		child.on('close', (code) => finish(code));
	});
}

export function tail(text: string, lines = 12): string {
	const all = text.trimEnd().split('\n');
	return all.slice(-lines).join('\n');
}
