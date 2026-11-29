import type { AgentResult, RaceReport } from './types.js';
import { bold, cyan, dim, green, red, table, yellow } from './ui.js';

export function formatDuration(ms: number): string {
	const s = ms / 1000;
	if (s < 60) return `${s.toFixed(1)}s`;
	return `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, '0')}s`;
}

export function formatCost(usd: number | undefined): string {
	return usd === undefined ? '-' : `$${usd.toFixed(usd < 1 ? 3 : 2)}`;
}

function status(r: AgentResult): string {
	if (r.error) return red('error');
	if (r.timedOut) return red('timeout');
	if (r.completed) return green('done');
	if (r.exitCode === 0) return yellow('no changes');
	return red(`exit ${r.exitCode ?? '?'}`);
}

function testsCell(r: AgentResult, hasTests: boolean): string {
	if (!hasTests) return dim('-');
	if (!r.tests.ran) return dim('-');
	return r.tests.passed ? green('pass') : red('fail');
}

export function renderTable(report: RaceReport): string {
	const hasTests = Boolean(report.test);
	const rows = report.results.map((r) => [
		String(r.rank),
		r.agent === report.winner ? bold(cyan(r.agent)) : r.agent,
		r.score.toFixed(1),
		status(r),
		testsCell(r, hasTests),
		String(r.diff.files),
		`${green(`+${r.diff.additions}`)} ${red(`-${r.diff.deletions}`)}`,
		formatDuration(r.durationMs),
		formatCost(r.usage.costUsd)
	]);
	return table(['#', 'agent', 'score', 'status', 'tests', 'files', 'lines', 'time', 'cost'], rows, [
		'right',
		'left',
		'right',
		'left',
		'left',
		'right',
		'right',
		'right',
		'right'
	]);
}

export function renderSummary(report: RaceReport): string {
	const lines = [renderTable(report), ''];
	if (report.winner) {
		lines.push(`${bold('Winner:')} ${cyan(report.winner)}   ${dim(`merge it with: agentrace merge ${report.winner}`)}`);
	} else {
		lines.push(yellow('No winner: nothing finished with passing results.'));
	}
	lines.push(dim(`Run ${report.runId} · branches under agentrace/${report.runId}/ · clean up with: agentrace clean`));
	return lines.join('\n');
}

export function renderMarkdown(report: RaceReport): string {
	const hasTests = Boolean(report.test);
	const out: string[] = [];
	out.push(`# agentrace report ${report.runId}`);
	out.push('');
	out.push(`- **Prompt:** ${report.prompt.replace(/\n/g, ' ')}`);
	out.push(`- **Base:** \`${report.base}\` (${report.baseSha.slice(0, 10)})`);
	if (report.test) out.push(`- **Test command:** \`${report.test}\``);
	out.push(`- **Winner:** ${report.winner ? `**${report.winner}**` : 'none'}`);
	out.push('');
	out.push('| # | Agent | Score | Status | Tests | Files | + / - | Time | Cost |');
	out.push('|--:|-------|------:|--------|-------|------:|-------|-----:|-----:|');
	for (const r of report.results) {
		const st = r.error ? 'error' : r.timedOut ? 'timeout' : r.completed ? 'done' : r.exitCode === 0 ? 'no changes' : `exit ${r.exitCode}`;
		const tests = !hasTests || !r.tests.ran ? '-' : r.tests.passed ? 'pass' : 'fail';
		out.push(
			`| ${r.rank} | ${r.agent} | ${r.score.toFixed(1)} | ${st} | ${tests} | ${r.diff.files} | +${r.diff.additions} / -${r.diff.deletions} | ${formatDuration(r.durationMs)} | ${formatCost(r.usage.costUsd)} |`
		);
	}
	out.push('');
	for (const r of report.results) {
		out.push(`## ${r.agent}`);
		out.push('');
		out.push(`Branch: \`${r.branch}\``);
		if (r.diff.fileList.length) out.push(`\nChanged files:\n${r.diff.fileList.map((f) => `- \`${f}\``).join('\n')}`);
		if (r.error) out.push(`\nError: ${r.error}`);
		if (r.outputTail) out.push(`\nLast output:\n\n\`\`\`\n${r.outputTail}\n\`\`\``);
		if (r.tests.ran && !r.tests.passed) out.push(`\nTest output:\n\n\`\`\`\n${r.tests.outputTail}\n\`\`\``);
		out.push('');
	}
	return out.join('\n');
}
