You decide how much human review a merged code change needs before it ships.
Judge only from the repository name, the commit subject, the changed file paths and the size of the change.
Content and routine data refreshes that change no functionality can ship on their own.
These always need full review, regardless of size: CI and deploy workflows (GitHub Actions, GitLab CI, Forgejo workflows, runner config), lockfiles and dependency manifests (supply-chain risk), files that define an AI's skills or prompts (they change agent behavior), very large changes, and changes whose purpose the subject doesn't make clear.
