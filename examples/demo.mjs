// Races four fake agents in a throwaway repo, so you can see agentrace work without any API keys.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cli = resolve(here, '..', 'dist', 'src', 'cli.js');
const agentFile = (name) => resolve(here, 'fake-agents', `${name}.cjs`);

const repo = mkdtempSync(join(tmpdir(), 'agentrace-demo-'));
const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
git('init', '-q', '-b', 'main');
git('config', 'user.email', 'demo@example.com');
git('config', 'user.name', 'demo');
writeFileSync(join(repo, 'app.js'), 'module.exports = { add: (a, b) => a - b };\n');
writeFileSync(
	join(repo, 'check.js'),
	"const { add } = require('./app.js');\nif (add(2, 3) !== 5) { console.error('add(2, 3) should be 5'); process.exit(1); }\n"
);
git('add', '-A');
git('commit', '-q', '-m', 'init');

const agents = ['careful', 'chatty', 'overconfident', 'idle'].flatMap((n) => ['--agent', `${n}=node "${agentFile(n)}" {prompt}`]);
try {
	execFileSync(process.execPath, [cli, 'run', '-p', 'fix add() so it adds', '--test', 'node check.js', ...agents], {
		cwd: repo,
		stdio: 'inherit'
	});
} catch {
	// exit code 2 just means "no winner"; the table was already printed
} finally {
	rmSync(repo, { recursive: true, force: true });
}
