# Troubleshooting

| Problem | Cause | Fix |
| --- | --- | --- |
| `node` stops at a `.ts` file with a syntax error | Node.js is older than 22.18 | Install Node.js 22.18 or later |
| `plug-test` fails with "You have not agreed to the Xcode license agreements" | On a Mac, Apple's `git` waits for the Xcode licence | Accept the licence, or set `DEVELOPER_DIR=/Library/Developer/CommandLineTools` |
| `npm ci` reports 4 moderate vulnerabilities | They are in the coverage tool, which only the developer uses. `npm audit --omit=dev` finds 0 | Nothing to fix |
| `AGENT_CMD is not set` | The night needs a command that starts Tirion | See [Configuration](CONFIGURATION.md) |
| `recount` refuses a path | It only reads run folders inside the project, its parent folder or the temporary folder | Copy the run folder there |
| `recount` says the span check failed | The run was shorter than 6 hours. This is expected for the runs in `runs/followup` | Nothing to fix |
| The gate refuses every fix with 0% coverage | The fork's workflow does not send test coverage to SonarQube | Add the coverage report to the scan. It happened here too: see [SonarQube](sonarqube.md) |
| Tirion ends with exit code 1, but the work looks complete | One command was refused, and Tirion reports `permission_fail` | Read `exit_classification` in the result file, then run the tests |
