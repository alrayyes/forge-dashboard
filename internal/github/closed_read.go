package github

import (
	"context"
	"fmt"
	"slices"
	"strings"
)

type closedConnection[N any] struct {
	PageInfo struct {
		HasNextPage bool   `json:"hasNextPage"`
		EndCursor   string `json:"endCursor"`
	} `json:"pageInfo"`
	Nodes []N `json:"nodes"`
}

// next is where the following page starts, empty after the last one.
func (c closedConnection[N]) next() string {
	if !c.PageInfo.HasNextPage {
		return ""
	}

	return c.PageInfo.EndCursor
}

// closedRepo is one repository's read in flight: where to resume, once its
// first page said there is more.
type closedRepo struct {
	owner, name, full string
	after             string
}

// closedPageReader turns one repository's page into what closed, and says
// where its next page starts, empty when there is no more to read.
type closedPageReader[P, T any] func(repo string, page *P) (found []T, next string)

// readClosed pages through something that closed, across repos. A batch of
// appRepoBatchSize repositories shares one request, so a read with nothing new
// costs one request per batch. A repository GitHub cannot find, or will not
// show, is skipped; any other failure fails the read, so the caller's cursor
// stays where it was.
func readClosed[P, T any](ctx context.Context, c *Client, repos []string, build func([]closedRepo) (string, map[string]any), read closedPageReader[P, T]) ([]T, error) {
	var out []T
	pending := make([]closedRepo, 0, len(repos))
	for _, full := range repos {
		owner, name, ok := strings.Cut(full, "/")
		if ok {
			pending = append(pending, closedRepo{owner: owner, name: name, full: full})
		}
	}

	for len(pending) > 0 {
		batch := pending[:min(appRepoBatchSize, len(pending))]
		rest := pending[len(batch):]
		more, found, err := readClosedBatch(ctx, c, batch, build, read)
		if err != nil {
			return nil, err
		}
		out = append(out, found...)
		pending = append(slices.Clone(more), rest...)
	}

	return out, nil
}

// readClosedBatch reads one page of each repository in the batch, and returns
// the repositories that have another page.
func readClosedBatch[P, T any](ctx context.Context, c *Client, batch []closedRepo, build func([]closedRepo) (string, map[string]any), read closedPageReader[P, T]) (more []closedRepo, found []T, err error) {
	query, vars := build(batch)
	aliases := make([]string, len(batch))
	for i := range batch {
		aliases[i] = fmt.Sprintf("r%d", i)
	}
	var resp map[string]*P
	failed, err := c.graphqlDoPartial(withOnlyPermanentPartial(ctx), query, vars, aliases, &resp)
	if err != nil {
		return nil, nil, err
	}

	for i, repo := range batch {
		page := resp[aliases[i]]
		if _, bad := failed[aliases[i]]; bad || page == nil {
			continue
		}
		got, next := read(repo.full, page)
		found = append(found, got...)
		if next != "" {
			repo.after = next
			more = append(more, repo)
		}
	}

	return more, found, nil
}

// writeClosedVars declares each aliased repository's owner, name and cursor in
// the query text and puts their values in vars, never in the text.
func writeClosedVars(query *strings.Builder, vars map[string]any, batch []closedRepo) {
	for i, repo := range batch {
		fmt.Fprintf(query, "$owner%[1]d: String!, $name%[1]d: String!, $after%[1]d: String, ", i)
		vars[fmt.Sprintf("owner%d", i)] = repo.owner
		vars[fmt.Sprintf("name%d", i)] = repo.name
		if repo.after != "" {
			vars[fmt.Sprintf("after%d", i)] = repo.after
		}
	}
}
