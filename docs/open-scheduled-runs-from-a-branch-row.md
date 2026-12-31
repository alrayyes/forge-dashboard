# Open scheduled runs from a branch row

When a repository's scheduled runs need you, its
[Branches](read-the-branches-page.md) row carries one chip with a bell.
"Scheduled run failed", "2 scheduled runs missed" or "Scheduled run turned off"
says what kind, and "3 scheduled runs need you" covers a mix.

It is red when one of them failed, amber otherwise. Lines you hid don't count,
nor does a missed run that a [run by hand](run-a-workflow-by-hand.md) has since
passed.
"Turned off" means GitHub turned the workflow off because the repository was
inactive.

Press it to open the [Scheduled runs tab](read-the-scheduled-runs-tab.md)
narrowed to that repository. **Filters** counts the pick, and **Repository**
under **Narrow to** takes it off.
