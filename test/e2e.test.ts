import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { runRace } from '../src/race.js';
import { git, mergeBranch, removeWorktree, deleteBranch } from '../src/git.js';

let repo: string;
let agentsDir: string;

function sh(cwd: string, args: string[]) {
	return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

const FIXED = 'module.exports = { add: (a, b) => a + b };\n';
const BROKEN_STILL = 'module.exports = { add: (a, b) => a * b };\n';

before(() => {
	const base = mkdtempSync(join(tmpdir(), 'agentrace-e2e-'));
	repo = join(base, 'repo');
	agentsDir = join(base, 'agents');
	mkdirSync(repo, { recursive: true });
	mkdirSync(agentsDir, { recursive: true });

	sh(repo, ['init', '-q', '-b', 'main']);
	sh(repo, ['config', 'user.email', 'test@example.com']);
	sh(repo, ['config', 'user.name', 'test']);
	writeFileSync(join(repo, 'app.js'), 'module.exports = { add: (a, b) => a - b };\n');
	writeFileSync(
		join(repo, 'check.js'),
		"const { add } = require('./app.js');\nif (add(2, 3) !== 5) { console.error('add(2,3) should be 5'); process.exit(1); }\n"
	);
	sh(repo, ['add', '-A']);
	sh(repo, ['commit', '-q', '-m', 'init']);

	// fake agents: each is a tiny node script that edits the worktree it is started in
	writeFileSync(join(agentsDir, 'good.cjs'), `require('fs').writeFileSync('app.js', ${JSON.stringify(FIXED)});\n`);
	writeFileSync(
		join(agentsDir, 'noisy.cjs'),
		`const fs = require('fs'); fs.writeFileSync('app.js', ${JSON.stringify(FIXED)}); fs.writeFileSync('notes.md', 'x\\n'.repeat(300));\n`
	);
	writeFileSync(join(agentsDir, 'broken.cjs'), `require('fs').writeFileSync('app.js', ${JSON.stringify(BROKEN_STILL)});\n`);
	writeFileSync(join(agentsDir, 'lazy.cjs'), `/* does nothing */\n`);
	writeFileSync(join(agentsDir, 'hang.cjs'), `setInterval(() => {}, 1000);\n`);
});

after(() => {
	rmSync(join(repo, '..'), { recursive: true, force: true });
});

const agent = (name: string) => ({ name, command: ['node', join(agentsDir, `${name}.cjs`), '{prompt}'] });

test('races agents in isolated worktrees, scores them and picks a winner', async () => {
	const report = await runRace({
		prompt: 'fix add so it adds',
		agents: [agent('good'), agent('noisy'), agent('broken'), agent('lazy')],
		cwd: repo,
		base: 'HEAD',
		test: 'node check.js',
		timeoutSec: 60,
		concurrency: 2
	});

	assert.deepEqual(
		report.results.map((r) => r.agent),
		['good', 'noisy', 'broken', 'lazy']
	);
	assert.equal(report.winner, 'good');

	const byName = Object.fromEntries(report.results.map((r) => [r.agent, r]));
	assert.equal(byName.good?.tests.passed, true);
	assert.equal(byName.noisy?.tests.passed, true);
	assert.equal(byName.broken?.tests.passed, false);
	assert.equal(byName.lazy?.completed, false, 'an agent that changes nothing is not "completed"');
	assert.ok(byName.noisy!.diff.additions > byName.good!.diff.additions);

	// the main checkout is untouched and the report was written
	assert.equal(readFileSync(join(repo, 'app.js'), 'utf8'), 'module.exports = { add: (a, b) => a - b };\n');
	assert.ok(existsSync(join(repo, '.agentrace', 'runs', report.runId, 'report.json')));
	assert.equal(sh(repo, ['status', '--porcelain']).trim(), '', '.agentrace must stay out of git status');

	// the winner's branch merges cleanly
	const winner = byName.good!;
	mergeBranch(repo, winner.branch, 'merge winner');
	assert.equal(readFileSync(join(repo, 'app.js'), 'utf8').replace(/\r\n/g, '\n'), FIXED);

	for (const r of report.results) {
		removeWorktree(repo, r.worktree);
		deleteBranch(repo, r.branch);
	}
	assert.ok(!git(repo, ['branch', '--list', 'agentrace/*']).trim());
});

test('a timed-out agent is killed and reported as a timeout', async () => {
	const report = await runRace({
		prompt: 'never finishes',
		agents: [agent('hang')],
		cwd: repo,
		base: 'HEAD',
		timeoutSec: 1,
		concurrency: 1
	});
	const r = report.results[0]!;
	assert.equal(r.timedOut, true);
	assert.equal(r.completed, false);
	assert.equal(report.winner, null);
	removeWorktree(repo, r.worktree);
	deleteBranch(repo, r.branch);
});
