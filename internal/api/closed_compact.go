package api

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// The compact closed lists carry what the Insights cards and their filters
// read, and no more: each repository, author and label once, and one array for
// each field. They're built from the full replies, so both hold the same rows
// in the same order.

// closedCompactReply matches components.schemas.ClosedIssuesCompact and
// ClosedPullRequestsCompact, which differ only in their columns.
type closedCompactReply[C any] struct {
	WindowDays int               `json:"windowDays"`
	Filling    bool              `json:"filling"`
	Repos      []closedRepo      `json:"repos"`
	Authors    []closedAuthor    `json:"authors"`
	Labels     []dashboard.Label `json:"labels"`
	Items      C                 `json:"items"`
}

type closedRepo struct {
	Forge dashboard.Forge `json:"forge"`
	Repo  string          `json:"repo"`
}

type closedAuthor struct {
	Forge     dashboard.Forge `json:"forge"`
	Login     string          `json:"login"`
	AvatarURL string          `json:"avatarUrl"`
}

// closedColumns are the columns issues and pull requests share. Number and
// Title are nil, and so left out, unless titles were asked for.
type closedColumns struct {
	Repo      []int    `json:"repo"`
	Author    []int    `json:"author"`
	Labels    [][]int  `json:"labels"`
	CreatedAt []int64  `json:"createdAt"`
	ClosedAt  []int64  `json:"closedAt"`
	Number    []int    `json:"number,omitzero"`
	Title     []string `json:"title,omitzero"`
}

type closedIssueColumns struct {
	closedColumns
	CloseReason []dashboard.CloseReason `json:"closeReason"`
}

type closedPullColumns struct {
	closedColumns
	MergedAt []*int64 `json:"mergedAt"`
}

// closedRow is what an issue and a pull request both put in the columns.
type closedRow struct {
	forge                   dashboard.Forge
	repo, author, avatarURL string
	labels                  []dashboard.Label
	createdAt, closedAt     time.Time
	number                  int
	title                   string
}

// interned lists each distinct value once, in the order first seen.
type interned[K comparable, V any] struct {
	index map[K]int
	list  []V
}

func newInterned[K comparable, V any]() interned[K, V] {
	return interned[K, V]{index: map[K]int{}, list: []V{}}
}

func (i *interned[K, V]) at(key K, value V) int {
	n, ok := i.index[key]
	if !ok {
		n = len(i.list)
		i.index[key] = n
		i.list = append(i.list, value)
	}

	return n
}

// closedPacker turns rows into the shared columns and the lists they index.
type closedPacker struct {
	repos   interned[closedRepo, closedRepo]
	authors interned[closedAuthor, closedAuthor]
	labels  interned[dashboard.Label, dashboard.Label]
	columns closedColumns
}

func newClosedPacker(size int, titles bool) *closedPacker {
	p := &closedPacker{
		repos:   newInterned[closedRepo, closedRepo](),
		authors: newInterned[closedAuthor, closedAuthor](),
		labels:  newInterned[dashboard.Label, dashboard.Label](),
		columns: closedColumns{
			Repo: make([]int, 0, size), Author: make([]int, 0, size), Labels: make([][]int, 0, size),
			CreatedAt: make([]int64, 0, size), ClosedAt: make([]int64, 0, size),
		},
	}
	if titles {
		p.columns.Number, p.columns.Title = make([]int, 0, size), make([]string, 0, size)
	}

	return p
}

func (p *closedPacker) add(row closedRow) {
	c := &p.columns
	repo := closedRepo{Forge: row.forge, Repo: row.repo}
	c.Repo = append(c.Repo, p.repos.at(repo, repo))
	c.Author = append(c.Author, p.author(row))
	labels := make([]int, 0, len(row.labels))
	for _, l := range row.labels {
		labels = append(labels, p.labels.at(l, l))
	}
	c.Labels = append(c.Labels, labels)
	c.CreatedAt = append(c.CreatedAt, row.createdAt.Unix())
	c.ClosedAt = append(c.ClosedAt, row.closedAt.Unix())
	if c.Number != nil {
		c.Number = append(c.Number, row.number)
		c.Title = append(c.Title, row.title)
	}
}

// author lists an author once. Rows come newest first, so the avatar kept is
// the newest one an item of theirs carries.
func (p *closedPacker) author(row closedRow) int {
	key := closedAuthor{Forge: row.forge, Login: row.author}
	n := p.authors.at(key, key)
	if p.authors.list[n].AvatarURL == "" {
		p.authors.list[n].AvatarURL = row.avatarURL
	}

	return n
}

func packedReply[C any](p *closedPacker, windowDays int, filling bool, items C) closedCompactReply[C] {
	return closedCompactReply[C]{
		WindowDays: windowDays, Filling: filling,
		Repos: p.repos.list, Authors: p.authors.list, Labels: p.labels.list, Items: items,
	}
}

func compactClosedIssues(ctx context.Context, deps Deps, titles bool) closedCompactReply[closedIssueColumns] {
	full := resolveClosedIssuesFor(ctx, deps)
	p := newClosedPacker(len(full.Items), titles)
	reasons := make([]dashboard.CloseReason, 0, len(full.Items))
	for _, i := range full.Items {
		p.add(closedRow{
			forge: i.Forge, repo: i.Repo, author: i.Author, avatarURL: i.AuthorAvatarURL, labels: i.Labels,
			createdAt: i.CreatedAt, closedAt: i.ClosedAt, number: i.Number, title: i.Title,
		})
		reasons = append(reasons, i.CloseReason)
	}

	return packedReply(p, full.WindowDays, full.Filling, closedIssueColumns{p.columns, reasons})
}

func compactClosedPullRequests(ctx context.Context, deps Deps, titles bool) closedCompactReply[closedPullColumns] {
	full := resolveClosedPullRequestsFor(ctx, deps)
	p := newClosedPacker(len(full.Items), titles)
	merged := make([]*int64, 0, len(full.Items))
	for _, i := range full.Items {
		p.add(closedRow{
			forge: i.Forge, repo: i.Repo, author: i.Author, avatarURL: i.AuthorAvatarURL, labels: i.Labels,
			createdAt: i.CreatedAt, closedAt: i.ClosedAt, number: i.Number, title: i.Title,
		})
		var at *int64
		if i.MergedAt != nil {
			at = new(i.MergedAt.Unix())
		}
		merged = append(merged, at)
	}

	return packedReply(p, full.WindowDays, full.Filling, closedPullColumns{p.columns, merged})
}

// handleCompactClosed serves one compact closed list, with its titles and
// numbers when titles=true asks for them.
func handleCompactClosed[C any](deps Deps, resolve func(context.Context, Deps, bool) closedCompactReply[C]) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		titles := false
		if s := r.URL.Query().Get("titles"); s != "" {
			var err error
			if titles, err = strconv.ParseBool(s); err != nil {
				(&statusError{status: http.StatusBadRequest, message: "titles must be true or false"}).write(w, r)

				return
			}
		}
		writeJSONWithETag(w, r, resolve(r.Context(), deps, titles), "could not write closed items")
	}
}
