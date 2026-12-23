# Plan for the official night, 23 December 2026

This file was committed before the run started. Its commit time is the proof that everything below was fixed in advance.

- **Code:** tag `night-2026-12-23`, commit `5db832598d4cf84bc1b67ab82be36921ab9a0380`, from a clean checkout after `npm ci --ignore-scripts`.
- **Target:** the fork `PDGamerSG/documenso`, branch `main`. Nothing is sent to the upstream project.
- **Planned start:** 14:22 IST (08:52 UTC), or within a few minutes after this commit.
- **Command:**

  ```
  npm run night -- --plug-after 10 -- --target targets/documenso.json --hours 6.25
  ```

  Environment: Node 22 first on `PATH`, `TARGET_NODE` set to a Node 24 binary, `AGENT_CMD` set to the Tirion wrapper script.
- **Length:** 6 hours 15 minutes, so that six hours remain after the planned kill.
- **Planned kill:** one. The supervisor sends `kill -9` to the crew's driver process the first time a `fix` step is running after minute 10, and starts the driver again at once. If no `fix` is running by minute 50, it kills during whatever step is running and records that as the fallback. The supervisor writes the plan and the kill to `supervisor.jsonl` in the run folder.
- **Hands off:** nobody touches the machine, the crew, the fork or this repository's code between the start and the end time. Documents may be merged to `main` during the run; the run uses the tagged commit.

## Known before the run

- Two fixes were merged on the fork during trial runs earlier today: pull requests 2 (`access-auth-2fa`) and 6 (`document-cancel`). They are not results of this night and the night's report will not count them.
- Fork pull requests 3 and 5 are trial leftovers. They were refused by the quality gate because the workflow sent no coverage report then, and were closed before this run.
- The findings the crew is expected to meet were seen in trial renders. The queue holds about one to two hours of real fixes. After that the crew keeps checking every 15 minutes and says so in the log; it adds no filler work.
