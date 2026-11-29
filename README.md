# agentrace

**Race coding agents on the same task, then see who actually did the job.**

`agentrace` gives the same prompt to several coding agents (Claude Code, Codex, or any CLI), each in its own isolated git worktree, runs your tests on every result, and ranks them by correctness, diff size, speed and cost. The winner is one command away from being merged.

```text
#  agent          score  status      tests  files    lines  time  cost
-  -------------  -----  ----------  -----  -----  -------  ----  ----
1  careful        100.0  done        pass       1    +1 -1  0.1s     -
2  chatty          76.8  done        pass       2  +121 -1  0.2s     -
3  overconfident   58.9  done        fail       1    +1 -1  0.1s     -
4  idle             0.0  no changes  fail       0    +0 -0  0.2s     -

Winner: careful   merge it with: agentrace merge careful
```

*(Output of `npm run demo`, which races four fake agents so you can try it without any API keys.)*

## Why

Everyone has an opinion about which agent is "best", usually based on one lucky run. Agents also fail in different ways: one fixes the bug with a one-line change, another fixes it and rewrites half the repo, a third declares victory without fixing anything. `agentrace` makes those differences visible on *your* code and *your* tasks.

- **Isolated.** Every agent gets its own `git worktree` and branch, started from the same commit. They cannot step on each other or on your working copy.
- **Tested.** Your own test command decides who passed, not the agent's confidence.
- **Comparable.** Files changed, lines added and removed, wall-clock time and (when the agent reports it) cost, side by side.
- **Mergeable.** Every result is a normal branch. `agentrace merge <agent>` merges the one you pick.
- **Agent-agnostic.** Built-ins for Claude Code and Codex, plus a one-liner to add any CLI.

## Install

Requires Node 20+ and git.

```bash
git clone https://github.com/momentxrdd/agentrace.git
cd agentrace
npm install        # also builds
npm link           # puts `agentrace` on your PATH
```

Try it with fake agents first (no API keys needed):

```bash
npm run demo
```

## Usage

Run it from inside the repository you want the agents to work on.

```bash
# race every installed built-in agent, judge with your test suite
agentrace run -p "add input validation to the signup form" --test "npm test"

# pick agents and prepare each worktree first (fresh worktrees have no node_modules)
agentrace run -p "fix the flaky date parsing" -a claude,codex --setup "npm ci" --test "npm test"

# add any CLI; {prompt} is replaced with the task
agentrace run -p "refactor utils.py" --agent aider="aider --yes --message {prompt}" --test "pytest -q"

# look at the outcome, merge the winner, clean up
agentrace list
agentrace merge claude
agentrace clean
```

### Options

| Option | Meaning |
|---|---|
| `-p, --prompt <text>` | The task every agent receives. Or `--prompt-file <path>`. |
| `-a, --agents <a,b>` | Built-in agents to race. Default: every one that is installed. |
| `--agent name="cmd"` | Add a custom agent. `{prompt}` is replaced with the task. Repeatable. |
| `--test <cmd>` | Run in each worktree afterwards. Exit code 0 means pass. |
| `--setup <cmd>` | Run in each worktree before the agent (for example `npm ci`). |
| `--base <ref>` | Commit every agent starts from. Default: `HEAD`. |
| `--timeout <sec>` | Per-agent limit. Default: 900. Timed-out agents are killed (process tree included). |
| `--concurrency <n>` | Agents running at once. Default: 2. Use 1 to run them one by one. |
| `--json` | Print the full report as JSON. |
| `--cwd <dir>` | Repository to race in. |

The exit code is `0` when there is a winner and `2` when there is not, so it works in scripts.

### Built-in agents

| Name | Command |
|---|---|
| `claude` | `claude -p {prompt} --permission-mode acceptEdits --output-format json` |
| `codex` | `codex exec --full-auto {prompt}` |

`agentrace agents` shows which are installed. Cost and token usage are read from Claude's JSON output; other agents show `-` unless you extend them (see `src/agents.ts`).

The prompt is passed as an argument without going through a shell, so quotes and `;` in it are safe. It is also available to custom agents as `$AGENTRACE_PROMPT`.

## How results are scored

Each result gets 0 to 100 points:

| Component | Points | Rule |
|---|---:|---|
| Completed | 30 | Agent exited 0 in time **and** changed at least one file. |
| Tests | 40 | Your `--test` command passed (only for agents that completed). |
| Small diff | 20 | Smallest change among finishers gets the full 20, bigger ones get less (`smallest / yours`). |
| Speed | 10 | Fastest finisher gets the full 10, slower ones get less. |

Without `--test`, the test weight is dropped and the rest is scaled to 100. Ties break on lower cost, then faster time.

A **winner** is only named when the top result completed and, if you gave a test command, passed it. An agent that does nothing never wins, even if your tests were already green.

The scoring is deliberately simple and lives in `src/score.ts`, so it is easy to change to what you care about.

## Output

Every run writes to `.agentrace/runs/<id>/` inside your repo (excluded from `git status` automatically):

- `report.json` with the full structured results
- `report.md` with a table, changed files and the tail of each agent's output
- one worktree per agent, on the branch `agentrace/<id>/<agent>`

## Safety

Agents run with the permissions their preset gives them (`acceptEdits` for Claude, `--full-auto` for Codex) inside a **separate worktree, not a sandbox**. They can still run commands and reach the network as your user. Only race repositories and prompts you trust, and read the diff before you merge.

Uncommitted changes in your working copy are not part of a race. Agents start from the commit given by `--base`, and `agentrace` warns you if your tree is dirty.

## Development

```bash
npm install
npm test         # builds, then runs unit tests and an end-to-end race against a temporary repo
npm run typecheck
```

## License

MIT
