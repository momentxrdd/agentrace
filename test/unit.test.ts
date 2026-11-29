import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fillPrompt, parseClaudeUsage, parseCodexUsage, parseCustomAgent, resolveAgents, splitCommand } from '../src/agents.js';
import { parseNumstat } from '../src/git.js';
import { pickWinner, scoreResults } from '../src/score.js';
import type { AgentResult } from '../src/types.js';

const result = (over: Partial<AgentResult> & { agent: string }): AgentResult => ({
	branch: `b/${over.agent}`,
	worktree: `/w/${over.agent}`,
	exitCode: 0,
	timedOut: false,
	durationMs: 10_000,
	completed: true,
	diff: { files: 1, additions: 10, deletions: 0, fileList: ['a.ts'] },
	tests: { ran: true, passed: true, durationMs: 100, outputTail: '' },
	usage: {},
	outputTail: '',
	score: 0,
	rank: 0,
	...over
});

test('splitCommand keeps quoted arguments together', () => {
	assert.deepEqual(splitCommand(`aider --yes --message "{prompt}"`), ['aider', '--yes', '--message', '{prompt}']);
	assert.deepEqual(splitCommand(`node -e 'console.log("hi there")'`), ['node', '-e', 'console.log("hi there")']);
	assert.deepEqual(splitCommand(`a "" b`), ['a', '', 'b']);
	assert.throws(() => splitCommand(`a "unterminated`));
});

test('parseCustomAgent requires a name and a {prompt} placeholder', () => {
	assert.deepEqual(parseCustomAgent('aider=aider --message {prompt}').command, ['aider', '--message', '{prompt}']);
	assert.throws(() => parseCustomAgent('noequals'));
	assert.throws(() => parseCustomAgent('x=just a command'));
});

test('resolveAgents rejects unknown and duplicate names', () => {
	assert.throws(() => resolveAgents(['nope'], []));
	assert.throws(() => resolveAgents(['claude'], ['claude=foo {prompt}']));
	assert.equal(resolveAgents(['claude', 'codex'], ['mine=run {prompt}']).length, 3);
});

test('fillPrompt substitutes inside larger arguments without a shell', () => {
	const out = fillPrompt(['tool', '--task={prompt}', '{prompt}'], 'fix it; rm -rf /');
	assert.deepEqual(out, ['tool', '--task=fix it; rm -rf /', 'fix it; rm -rf /']);
});

test('parseClaudeUsage reads cost and tokens from the json output', () => {
	const stdout = JSON.stringify({
		total_cost_usd: 0.0421,
		usage: { input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 50 }
	});
	assert.deepEqual(parseClaudeUsage(stdout), { costUsd: 0.0421, inputTokens: 1000, outputTokens: 50 });
	assert.deepEqual(parseClaudeUsage('not json'), {});
	assert.equal(parseClaudeUsage(`warming up\n${stdout}`).costUsd, 0.0421);
});

test('parseCodexUsage reads the tokens used line', () => {
	assert.deepEqual(parseCodexUsage('done\ntokens used: 12,345\n'), { outputTokens: 12345 });
	assert.deepEqual(parseCodexUsage('nothing here'), {});
});

test('parseNumstat sums lines and handles binary files', () => {
	const stat = parseNumstat('10\t2\tsrc/a.ts\n-\t-\tlogo.png\n3\t0\tREADME.md\n');
	assert.equal(stat.files, 3);
	assert.equal(stat.additions, 13);
	assert.equal(stat.deletions, 2);
	assert.deepEqual(stat.fileList, ['src/a.ts', 'logo.png', 'README.md']);
});

test('scoring ranks passing, small, fast results first', () => {
	const ranked = scoreResults(
		[
			result({ agent: 'big', diff: { files: 5, additions: 200, deletions: 0, fileList: [] } }),
			result({ agent: 'small' }),
			result({ agent: 'failing', tests: { ran: true, passed: false, durationMs: 1, outputTail: '' } }),
			result({ agent: 'idle', completed: false, exitCode: 0, diff: { files: 0, additions: 0, deletions: 0, fileList: [] } })
		],
		true
	);
	assert.deepEqual(
		ranked.map((r) => r.agent),
		['small', 'big', 'failing', 'idle']
	);
	assert.equal(ranked[0]?.rank, 1);
	assert.ok(ranked[0]!.score > ranked[1]!.score);
	assert.equal(ranked[3]?.score, 0);
});

test('scoring without a test command rescales to 100', () => {
	const [best] = scoreResults([result({ agent: 'a', tests: { ran: false, passed: false, durationMs: 0, outputTail: '' } })], false);
	assert.equal(best?.score, 100);
});

test('ties break on cost then time', () => {
	const ranked = scoreResults(
		[
			result({ agent: 'pricey', usage: { costUsd: 2 } }),
			result({ agent: 'cheap', usage: { costUsd: 0.5 } })
		],
		true
	);
	assert.equal(ranked[0]?.agent, 'cheap');
});

test('pickWinner needs a completed result with passing tests', () => {
	const failing = result({ agent: 'f', tests: { ran: true, passed: false, durationMs: 1, outputTail: '' } });
	assert.equal(pickWinner([failing], true), null);
	assert.equal(pickWinner([failing], false), 'f');
	assert.equal(pickWinner([result({ agent: 'x', completed: false })], false), null);
	assert.equal(pickWinner([], false), null);
});
