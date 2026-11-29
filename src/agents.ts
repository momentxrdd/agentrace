import type { AgentSpec, Usage } from './types.js';

/** `claude -p --output-format json` prints one JSON object that includes cost and token usage. */
export function parseClaudeUsage(stdout: string): Usage {
	const json = lastJsonObject(stdout);
	if (!json) return {};
	const usage = (json.usage ?? {}) as Record<string, unknown>;
	const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
	const input =
		(num(usage.input_tokens) ?? 0) +
		(num(usage.cache_creation_input_tokens) ?? 0) +
		(num(usage.cache_read_input_tokens) ?? 0);
	return {
		costUsd: num(json.total_cost_usd) ?? num(json.cost_usd),
		inputTokens: input > 0 ? input : undefined,
		outputTokens: num(usage.output_tokens)
	};
}

/** Codex prints a "tokens used" line at the end of a run. */
export function parseCodexUsage(stdout: string): Usage {
	const m = /tokens used\D{0,5}([\d,]+)/i.exec(stdout);
	if (!m || !m[1]) return {};
	return { outputTokens: Number(m[1].replace(/,/g, '')) };
}

function lastJsonObject(text: string): Record<string, unknown> | null {
	const trimmed = text.trim();
	try {
		const v = JSON.parse(trimmed);
		return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
	} catch {
		// the CLI may print other lines first - try the last line that looks like JSON
		const lines = trimmed.split('\n').reverse();
		for (const line of lines) {
			const l = line.trim();
			if (!l.startsWith('{')) continue;
			try {
				const v = JSON.parse(l);
				if (v && typeof v === 'object') return v as Record<string, unknown>;
			} catch {
				/* keep looking */
			}
		}
		return null;
	}
}

export const PRESETS: Record<string, AgentSpec> = {
	claude: {
		name: 'claude',
		command: ['claude', '-p', '{prompt}', '--permission-mode', 'acceptEdits', '--output-format', 'json'],
		parseUsage: parseClaudeUsage
	},
	codex: {
		name: 'codex',
		command: ['codex', 'exec', '--full-auto', '{prompt}'],
		parseUsage: parseCodexUsage
	}
};

/** Split a command line into argv, honouring single and double quotes. No shell expansion. */
export function splitCommand(input: string): string[] {
	const out: string[] = [];
	let cur = '';
	let quote: '"' | "'" | null = null;
	let started = false;
	for (let i = 0; i < input.length; i++) {
		const ch = input[i]!;
		if (quote) {
			if (ch === quote) quote = null;
			else if (ch === '\\' && quote === '"' && i + 1 < input.length && '"\\'.includes(input[i + 1]!)) cur += input[++i];
			else cur += ch;
		} else if (ch === '"' || ch === "'") {
			quote = ch;
			started = true;
		} else if (/\s/.test(ch)) {
			if (started || cur) out.push(cur);
			cur = '';
			started = false;
		} else {
			cur += ch;
			started = true;
		}
	}
	if (quote) throw new Error(`Unterminated quote in command: ${input}`);
	if (started || cur) out.push(cur);
	return out;
}

/** Parse `--agent name="cmd args {prompt}"` into an AgentSpec. */
export function parseCustomAgent(spec: string): AgentSpec {
	const eq = spec.indexOf('=');
	if (eq <= 0) throw new Error(`Invalid --agent "${spec}". Expected name="command with {prompt}"`);
	const name = spec.slice(0, eq).trim();
	const command = splitCommand(spec.slice(eq + 1));
	if (!name || command.length === 0) throw new Error(`Invalid --agent "${spec}". Expected name="command with {prompt}"`);
	if (!command.some((part) => part.includes('{prompt}'))) {
		throw new Error(`--agent "${name}" must contain {prompt} somewhere in its command`);
	}
	return { name, command };
}

export function resolveAgents(names: string[], custom: string[]): AgentSpec[] {
	const agents: AgentSpec[] = [];
	for (const raw of names) {
		const name = raw.trim();
		if (!name) continue;
		const preset = PRESETS[name];
		if (!preset) {
			throw new Error(`Unknown agent "${name}". Built-in: ${Object.keys(PRESETS).join(', ')}. Add your own with --agent name="cmd {prompt}".`);
		}
		agents.push(preset);
	}
	for (const c of custom) agents.push(parseCustomAgent(c));
	const seen = new Set<string>();
	for (const a of agents) {
		if (seen.has(a.name)) throw new Error(`Duplicate agent name "${a.name}"`);
		seen.add(a.name);
	}
	return agents;
}

export function fillPrompt(command: string[], prompt: string): string[] {
	return command.map((part) => part.split('{prompt}').join(prompt));
}
