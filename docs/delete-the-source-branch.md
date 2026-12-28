# Delete the source branch

The dashboard's **Merge** button merges the pull request and leaves its source
branch alone. Auto-merge leaves it alone too.

A program that merges through the dashboard's API can ask for more. It sends
`deleteBranch: true` with the merge, and the branch is deleted after the merge
succeeds, never before. The answer then says what happened to the branch:

- **deleted**: the branch is gone. A branch the forge had already removed
  counts.
- **skipped**: the branch was left alone on purpose. The answer gives the
  reason.
- **failed**: the forge refused or couldn't be reached.

## When it is left alone

A branch is skipped, never deleted, when:

- it lives in another repository, as the branch of a fork does,
- it is the repository's default branch,
- the forge protects it,
- another open pull request has it as its head or base, such as a stacked pull
  request that targets it, or
- the forge's client can't delete branches.

The last two matter most for stacks. Merging the bottom pull request leaves its
branch in place while the next one still targets it. See
[Merge stacked pull requests](merge-stacked-pull-requests.md).

A pull request added to a merge queue keeps its branch: it hasn't merged yet,
and deleting the branch would take it out of the queue.

A skipped or failed deletion never turns a merge into a failure. The pull
request is merged either way, so a caller reads the answer to decide what to
tell the person.
