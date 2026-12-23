package dashboard

import (
	"slices"
	"time"
)

// ShippedRelease is a release that names an issue or pull request in its
// notes: where that item shipped.
type ShippedRelease struct {
	Tag string `json:"tag"`
	// Name is the release's title, empty when the forge has none.
	Name        string    `json:"name"`
	URL         string    `json:"url"`
	PublishedAt time.Time `json:"publishedAt"`
	Prerelease  bool      `json:"prerelease"`
}

// ShippedIndex answers the reverse of a release's references: which releases
// name an item. It is built from the references stored with each release when
// its notes were read, so it costs no forge request.
type ShippedIndex map[string][]ShippedRelease

// ReleaseReferences lists the issues and pull requests a release's notes link
// or name, as the board reads a pull request's description. releaseURL gives
// the forge's address. Never nil.
func ReleaseReferences(forge Forge, repo, releaseURL, notes string) []IssueRef {
	return MentionedIssueRefs(forge, "", notes, repo, 0, WebBase(releaseURL, repo))
}

// IndexShipped groups releases by the items they reference, oldest first, so
// the first entry is where an item shipped and the rest are later releases
// that name it again (a backport).
func IndexShipped(releases []PublishedRelease) ShippedIndex {
	index := ShippedIndex{}
	for _, r := range releases {
		seen := map[string]struct{}{}
		for _, ref := range r.Refs {
			key := IssueKey(r.Forge, ref.Repo, ref.Number)
			if _, dup := seen[key]; dup {
				continue
			}
			seen[key] = struct{}{}
			index[key] = append(index[key], ShippedRelease{
				Tag: r.Tag, Name: r.Name, URL: r.URL, PublishedAt: r.PublishedAt, Prerelease: r.Prerelease,
			})
		}
	}
	for _, list := range index {
		slices.SortStableFunc(list, func(a, b ShippedRelease) int { return a.PublishedAt.Compare(b.PublishedAt) })
	}

	return index
}

// For lists the releases that name the item, oldest first. Never nil.
func (i ShippedIndex) For(forge Forge, repo string, number int) []ShippedRelease {
	if found := i[IssueKey(forge, repo, number)]; found != nil {
		return found
	}

	return []ShippedRelease{}
}
