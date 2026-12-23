# Rules for coding agents

- Node 22. Run `npm test` and `npm run typecheck` before you finish.
- No network, no installs. Never read or touch `.npmrc` or `.env*`.
- Small functions, factory functions, type aliases, `.ts` imports, erasable TypeScript only.
- SonarQube gates every pull request, with 80% coverage on new code. This project also asks for no duplicated blocks and complexity under 15.
- Fix a SonarQube finding at its cause. No suppression comments, no exclusions.
- Do not weaken or delete a test to make it pass. Do not commit or push.
- Finish with: what changed, test results, what is not done, and every choice you made yourself.
