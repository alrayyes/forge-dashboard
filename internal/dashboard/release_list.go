package dashboard

import (
	"cmp"
	"regexp"
	"slices"
	"strings"
	"time"
)

// PublishedRelease is one release or pre-release a forge has published. A
// draft is never one.
type PublishedRelease struct {
	Forge       Forge     `json:"forge"`
	Repo        string    `json:"repo"`
	ID          int64     `json:"id"`
	Tag         string    `json:"tag"`
	Name        string    `json:"name"`
	URL         string    `json:"url"`
	PublishedAt time.Time `json:"publishedAt"`
	Prerelease  bool      `json:"prerelease"`
	// Latest marks each repository's newest release that isn't a pre-release.
	Latest bool `json:"latest"`
	// Summary is the first line of the release's notes, as plain text.
	Summary string `json:"summary"`
	// Refs are the items the notes link or name, read when the notes were. Not
	// part of the releases list; the shipped index is built from them.
	Refs []IssueRef `json:"-"`
}

// The values of ReleaseQuery's Status and Sort, and its page sizes.
const (
	ReleaseStatusPublished  = "published"
	ReleaseStatusPrerelease = "prerelease"
	ReleaseSortNewest       = "newest"
	ReleaseSortRepository   = "repository"
	DefaultReleasesPerPage  = 25
	MaxReleasesPerPage      = 100
	// MaxReleaseSummary is the most runes a summary keeps.
	MaxReleaseSummary = 200
)

// ReleaseQuery narrows, orders and pages a list of releases. A zero field
// doesn't narrow. PublishedAfter is inclusive, PublishedBefore exclusive.
type ReleaseQuery struct {
	Status          string
	Forge           Forge
	Repo            string
	LatestOnly      bool
	PublishedAfter  time.Time
	PublishedBefore time.Time
	Search          string
	Sort            string
	Page            int
	PerPage         int
}

// RepoReleaseCount is how many releases one repository has under the other
// filters.
type RepoReleaseCount struct {
	Forge Forge  `json:"forge"`
	Repo  string `json:"repo"`
	Count int    `json:"count"`
}

// ReleaseCounts holds, for each filter, how many releases each of its choices
// would leave under all the other filters.
type ReleaseCounts struct {
	Published    int                `json:"published"`
	Prerelease   int                `json:"prerelease"`
	GitHub       int                `json:"github"`
	Forgejo      int                `json:"forgejo"`
	Latest       int                `json:"latest"`
	Repositories []RepoReleaseCount `json:"repositories"`
}

// ReleasePage is one page of the releases a query matches.
type ReleasePage struct {
	Releases []PublishedRelease `json:"releases"`
	// Total is how many releases match; All is how many there are.
	Total   int           `json:"total"`
	All     int           `json:"all"`
	Page    int           `json:"page"`
	PerPage int           `json:"perPage"`
	Counts  ReleaseCounts `json:"counts"`
}

// releaseFilter names one of the filters, so a count can leave its own out.
type releaseFilter int

const (
	noReleaseFilter releaseFilter = iota
	byStatus
	byForge
	byRepo
	byLatest
)

func (q ReleaseQuery) matches(r PublishedRelease, leftOut releaseFilter) bool {
	if leftOut != byStatus && q.Status != "" && q.Status != releaseStatus(r) {
		return false
	}
	if leftOut != byForge && q.Forge != "" && q.Forge != r.Forge {
		return false
	}
	if leftOut != byRepo && q.Repo != "" && !strings.EqualFold(q.Repo, r.Repo) {
		return false
	}
	if leftOut != byLatest && q.LatestOnly && !r.Latest {
		return false
	}

	return q.matchesDate(r) && q.matchesSearch(r)
}

func (q ReleaseQuery) matchesDate(r PublishedRelease) bool {
	if !q.PublishedAfter.IsZero() && r.PublishedAt.Before(q.PublishedAfter) {
		return false
	}

	return q.PublishedBefore.IsZero() || r.PublishedAt.Before(q.PublishedBefore)
}

func (q ReleaseQuery) matchesSearch(r PublishedRelease) bool {
	needle := strings.ToLower(strings.TrimSpace(q.Search))

	return needle == "" || strings.Contains(strings.ToLower(r.Repo), needle) ||
		strings.Contains(strings.ToLower(r.Tag), needle) || strings.Contains(strings.ToLower(r.Name), needle)
}

func releaseStatus(r PublishedRelease) string {
	if r.Prerelease {
		return ReleaseStatusPrerelease
	}

	return ReleaseStatusPublished
}

// QueryReleases filters, orders and pages every stored release, and counts the
// choices of each filter. It leaves all untouched.
func QueryReleases(all []PublishedRelease, q ReleaseQuery) ReleasePage {
	marked := markLatest(all)
	matched := []PublishedRelease{}
	for _, r := range marked {
		if q.matches(r, noReleaseFilter) {
			matched = append(matched, r)
		}
	}
	sortReleases(matched, q.Sort)

	page, perPage := max(q.Page, 1), q.PerPage
	if perPage < 1 {
		perPage = DefaultReleasesPerPage
	}
	perPage = min(perPage, MaxReleasesPerPage)
	// Divided before it is multiplied, so a huge page number can't overflow.
	start := len(matched)
	if page-1 <= len(matched)/perPage {
		start = min((page-1)*perPage, len(matched))
	}

	return ReleasePage{
		Releases: matched[start:min(start+perPage, len(matched))],
		Total:    len(matched),
		All:      len(marked),
		Page:     page,
		PerPage:  perPage,
		Counts:   countReleases(marked, q),
	}
}

type releaseRepo struct {
	forge Forge
	repo  string
}

// markLatest copies the releases and marks each repository's newest one that
// isn't a pre-release.
func markLatest(all []PublishedRelease) []PublishedRelease {
	marked := slices.Clone(all)
	latest := map[releaseRepo]int{}
	for i := range marked {
		marked[i].Latest = false
		if marked[i].Prerelease {
			continue
		}
		key := releaseRepo{marked[i].Forge, marked[i].Repo}
		if j, ok := latest[key]; !ok || newerRelease(marked[i], marked[j]) < 0 {
			latest[key] = i
		}
	}
	for _, i := range latest {
		marked[i].Latest = true
	}

	return marked
}

// newerRelease orders the newest first, and breaks a tie the same way every time.
func newerRelease(a, b PublishedRelease) int {
	return cmp.Or(b.PublishedAt.Compare(a.PublishedAt), cmp.Compare(a.Forge, b.Forge),
		cmp.Compare(a.Repo, b.Repo), cmp.Compare(b.ID, a.ID))
}

func sortReleases(releases []PublishedRelease, by string) {
	order := newerRelease
	if by == ReleaseSortRepository {
		order = func(a, b PublishedRelease) int {
			return cmp.Or(cmp.Compare(strings.ToLower(a.Repo), strings.ToLower(b.Repo)),
				cmp.Compare(a.Forge, b.Forge), newerRelease(a, b))
		}
	}
	slices.SortStableFunc(releases, order)
}

// add counts one release into each filter's choices: a choice counts what
// picking it would show under the other filters.
func (c *ReleaseCounts) add(r PublishedRelease, q ReleaseQuery) {
	if q.matches(r, byStatus) {
		if r.Prerelease {
			c.Prerelease++
		} else {
			c.Published++
		}
	}
	if q.matches(r, byForge) {
		switch r.Forge {
		case ForgeGitHub:
			c.GitHub++
		case ForgeForgejo:
			c.Forgejo++
		}
	}
	if r.Latest && q.matches(r, byLatest) {
		c.Latest++
	}
}

func countReleases(marked []PublishedRelease, q ReleaseQuery) ReleaseCounts {
	var counts ReleaseCounts
	repos := map[releaseRepo]int{}
	for _, r := range marked {
		counts.add(r, q)
		key := releaseRepo{r.Forge, r.Repo}
		if _, ok := repos[key]; !ok {
			repos[key] = 0
		}
		if q.matches(r, byRepo) {
			repos[key]++
		}
	}

	counts.Repositories = make([]RepoReleaseCount, 0, len(repos))
	for key, n := range repos {
		counts.Repositories = append(counts.Repositories, RepoReleaseCount{Forge: key.forge, Repo: key.repo, Count: n})
	}
	slices.SortFunc(counts.Repositories, func(a, b RepoReleaseCount) int {
		return cmp.Or(cmp.Compare(strings.ToLower(a.Repo), strings.ToLower(b.Repo)), cmp.Compare(a.Forge, b.Forge))
	})

	return counts
}

var (
	htmlComment  = regexp.MustCompile(`(?s)<!--.*?-->`)
	markdownLink = regexp.MustCompile(`!?\[([^\]]*)\]\([^)]*\)`)
	listMarker   = regexp.MustCompile(`^(?:[-*+]|\d+\.|>)\s+`)
	emphasis     = regexp.MustCompile("\\*\\*|`")
)

// ReleaseSummary is the first line of a release's notes that says something,
// without its Markdown marks. Headings and comments are passed over.
func ReleaseSummary(notes string) string {
	for line := range strings.Lines(htmlComment.ReplaceAllString(notes, "")) {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		line = listMarker.ReplaceAllString(line, "")
		line = markdownLink.ReplaceAllString(line, "$1")
		line = strings.TrimSpace(emphasis.ReplaceAllString(line, ""))
		if line == "" {
			continue
		}
		if runes := []rune(line); len(runes) > MaxReleaseSummary {
			return string(runes[:MaxReleaseSummary])
		}

		return line
	}

	return ""
}
