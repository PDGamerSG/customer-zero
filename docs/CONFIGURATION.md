# Configuration

The tests, `plug-test` and `recount` need no settings. The variables below are only for a night on a real app. The crew does not read a `.env` file by itself, so export them in your shell. [.env.example](../.env.example) lists them.

| Variable | Needed | What it does | Read by |
| --- | --- | --- | --- |
| `AGENT_CMD` | Yes | Full path of the script that starts Tirion, or a JSON array of command parts | `src/crew/night-setup.ts` |
| `TARGET_NODE` | No, default `node` | Node.js program of the target app. documenso needs Node 24 | `src/target.ts` |
| `TARGET_REPO` | No | Folder of the target app's clone. Default: `repoPath` in the target file | `src/target.ts` |
| `TIRION_MODEL` | No, default `claude-sonnet-5-6` | Model that Tirion uses | `scripts/run-tirion.sh` |
| `TIRION_TIMEOUT` | No, default 900 | Seconds for one Tirion run | `scripts/run-tirion.sh` |
| `TIRION_MAX_REQUESTS` | No, default 60 | Model requests for one Tirion run | `scripts/run-tirion.sh` |

`scripts/run-tirion.sh` holds two paths from the author's machine: the folder of Node.js 22 and the `tirion` program in `~/.local/bin`. Change them if yours are elsewhere.

You also need Tirion signed in, and the GitHub command line tool `gh` signed in with access to your fork.

## Run it on your app

1. Describe the app in `targets/<app>.json`. Copy [targets/documenso.json](../targets/documenso.json).
2. Write an adapter that lists your emails and renders one with given values, like [adapters/documenso](../adapters/documenso).
3. Connect your fork to SonarQube Cloud, with a workflow that sends test coverage.
4. Start the night:

```bash
export AGENT_CMD="$PWD/scripts/run-tirion.sh"
npm run night -- --plug-after 10 -- --target targets/documenso.json --hours 6
```

The options before the second `--` are for the supervisor, which starts the crew again if it dies. `--plug-after 10` makes it kill the crew once, on purpose, from minute 10 on, in the middle of a fix. Leave it out for a normal night. `node src/night.ts --help` lists the options of the crew, such as `--dry-run`, `--once` and `--cases`.
