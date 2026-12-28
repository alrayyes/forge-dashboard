# Link to a filtered page

A link can set a page's filters. `/pull-requests.html?ci=failing&repo=github:acme/api`
is what the counts on Insights open. The page then shows those filters alone.
Your saved ones are left out for this visit and nothing is written over them.
Group by and sort stay as you saved them, and so does **Show drafts** unless
the address names `drafts`.

Releases reads a count link differently: see
[Follow a count from Insights](find-and-open-a-release.md#follow-a-count-from-insights).

Changing a filter on the page saves that one filter. The filters stay in the
address, so a reload applies them again.

| Name                 | Values                                                                |
| -------------------- | --------------------------------------------------------------------- |
| `forge`              | `github` or `forgejo`                                                 |
| `repo`               | the forge and repository, as in `github:acme/api`                     |
| `author`             | the forge and login, as in `github:ann`                               |
| `label`              | a label's name                                                        |
| `milestone`          | `t:` and the milestone's title, or `none`                             |
| `title`              | the text to search titles for                                         |
| `from`               | `outside`, for outside contributors                                   |
| `created`, `updated` | `60`, `1440`, `10080` or `43200` (minutes)                            |
| `ci`                 | `failing`, `running`, `queued`, `passing`, `cancelled` or `no-checks` |
| `merge`              | `conflicting`, `out-of-date` or `behind-base`                         |
| `review`             | `ready`, `needs-review` or `review-requested`                         |
| `auto-merge`         | `on` or `off`                                                         |
| `refs`               | `yes`, `no`, `closes` or `refs`                                       |

`repo`, `author`, `label` and `milestone` can repeat. A name or value that isn't
listed is ignored, and so is a repository, author, label or milestone the page
doesn't offer. `drafts=yes` or `drafts=no` sets **Show drafts**, and
`dependency-dashboard=show` or `dependency-dashboard=hide` sets **Hide
Dependency Dashboard** on Issues.
