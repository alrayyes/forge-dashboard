# Notes for coding agents

[CONTRIBUTING.md](CONTRIBUTING.md) is the rule book. Read it before changing
anything. In particular:

- [Which tier a test goes in](CONTRIBUTING.md#which-tier-a-test-goes-in): pick
  the lowest tier that can see the behaviour. The tiers are unit (`bun test`),
  component (Storybook `play` functions and `*.component.ts`) and end to end
  (Playwright).

- **User-facing docs change with the code.** A change to what a person sees
  or to the steps they take updates the pages shown in Help (`docs/*.md`) and the
  [README](README.md) in the same commit. A pull request that needs no docs
  change says so in its description. `bun run lint:help` keeps source paths
  out of those pages and `bun run lint:refs` keeps ticket numbers out.
