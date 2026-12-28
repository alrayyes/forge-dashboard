package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"

	"code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// The most pages of changed files, and of a tree, the check after a failed
// merge reads. A bigger one is left unanswered.
const (
	maxMergeFilePages = 10
	maxMergeTreePages = 20
)

// nothingToMerge says whether owner/name#number's change is already on its
// base branch: every file it changes is the same, content and mode, at the
// head and at the tip of the base. Forgejo answers a squash merge of such a
// pull request with a 500, since its git commit has nothing to commit. Any
// read that fails or is incomplete answers false, which leaves the forge's
// own error standing.
func (c *Client) nothingToMerge(ctx context.Context, owner, name string, number int) bool {
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
	pr, resp, err := c.sdk.GetPullRequest(owner, name, int64(number))
	if err != nil || pr.Base == nil || pr.Head == nil || pr.Base.Sha == "" || pr.Head.Sha == "" {
		warnUnreadable(ctx, path, resp, err)

		return false
	}
	c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
	if pr.HasMerged || pr.State != gitea.StateOpen {
		return false
	}

	paths, ok := c.changedPaths(ctx, owner, name, number)
	if !ok {
		return false
	}
	base, ok := c.treeEntries(ctx, owner, name, pr.Base.Sha, paths)
	if !ok {
		return false
	}
	head, ok := c.treeEntries(ctx, owner, name, pr.Head.Sha, paths)
	if !ok {
		return false
	}
	for p, mayBeGone := range paths {
		// A path missing from both only matches if the pull request
		// removed it. Otherwise the list and the head disagree.
		if _, inHead := head[p]; base[p] != head[p] || (!inHead && !mayBeGone) {
			return false
		}
	}

	return true
}

// changedPaths is every path the pull request touches, a rename's old name
// included, and whether the pull request leaves it out of its head. An empty
// list, or one that doesn't match the forge's own count, answers false.
func (c *Client) changedPaths(ctx context.Context, owner, name string, number int) (map[string]bool, bool) {
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d/files", owner, name, number)
	paths := map[string]bool{}
	listed := 0
	for page := 1; page <= maxMergeFilePages; {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path, "page", page)
		files, resp, err := c.sdk.ListPullRequestFiles(owner, name, int64(number), gitea.ListPullRequestFilesOptions{Page: page})
		if err != nil {
			warnUnreadable(ctx, path, resp, err)

			return nil, false
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		listed += len(files)
		for _, f := range files {
			paths[f.Filename] = paths[f.Filename] || f.Status == "deleted"
			if f.PreviousFilename != "" {
				paths[f.PreviousFilename] = paths[f.PreviousFilename] || f.Status == "renamed"
			}
		}
		if resp.NextPage <= page {
			total, err := strconv.Atoi(resp.Header.Get("X-Total-Count"))

			return paths, err == nil && listed > 0 && total == listed
		}
		page = resp.NextPage
	}

	return nil, false
}

// treeEntry is what two commits must share for a path to be unchanged.
type treeEntry struct{ mode, sha string }

// treeEntries reads the whole tree of commit sha and keeps the wanted paths.
func (c *Client) treeEntries(ctx context.Context, owner, name, sha string, wanted map[string]bool) (map[string]treeEntry, bool) {
	path := fmt.Sprintf("/repos/%s/%s/git/trees/%s", owner, name, sha)
	entries := map[string]treeEntry{}
	for page := 1; page <= maxMergeTreePages; page++ {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path, "page", page)
		tree, resp, err := c.sdk.GetTrees(owner, name, gitea.ListTreeOptions{Page: page, Ref: sha, Recursive: true})
		if err != nil {
			warnUnreadable(ctx, path, resp, err)

			return nil, false
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		for _, e := range tree.Entries {
			if _, ok := wanted[e.Path]; ok {
				entries[e.Path] = treeEntry{mode: e.Mode, sha: e.SHA}
			}
		}
		if !tree.Truncated {
			return entries, true
		}
	}

	return nil, false
}
