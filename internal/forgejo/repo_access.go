package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// ReadRepoAccess implements dashboard.AccessReader: it lists owner/name's
// deploy keys and collaborators. Each key is reduced to its ID, title and
// write flag. The key and its fingerprint go no further than this function.
//
// Forgejo lists both to a repository's owner or admin only, so a refusal or a
// missing repository is dashboard.ErrAccessUnavailable: there is nothing to
// draw, and nothing wrong to report.
func (c *Client) ReadRepoAccess(ctx context.Context, owner, name string) (dashboard.RepoAccess, error) {
	c = c.withContext(ctx)
	var access dashboard.RepoAccess

	repoPath := fmt.Sprintf("/repos/%s/%s", owner, name)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", repoPath)
	repo, resp, err := c.sdk.GetRepo(owner, name)
	if err != nil {
		return dashboard.RepoAccess{}, c.accessReadError(ctx, repoPath, resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, repoPath, resp.StatusCode, requestlog.OutcomeSuccess)
	access.Visibility = repoVisibility(repo)

	keysPath := fmt.Sprintf("/repos/%s/%s/keys", owner, name)
	var opt gitea.ListDeployKeysOptions
	opt.PageSize = pageLimit
	for {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", keysPath)
		keys, resp, err := c.sdk.ListDeployKeys(owner, name, opt)
		if err != nil {
			return dashboard.RepoAccess{}, c.accessReadError(ctx, keysPath, resp, err)
		}
		c.recordRequest(ctx, http.MethodGet, keysPath, resp.StatusCode, requestlog.OutcomeSuccess)
		for _, k := range keys {
			access.Keys = append(access.Keys, dashboard.AccessKey{
				ID: strconv.FormatInt(k.ID, 10), Title: k.Title, CanWrite: !k.ReadOnly,
			})
		}
		if resp.NextPage == 0 {
			break
		}
		opt.Page = resp.NextPage
	}

	collabPath := fmt.Sprintf("/repos/%s/%s/collaborators", owner, name)
	var copt gitea.ListCollaboratorsOptions
	copt.PageSize = pageLimit
	for {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", collabPath)
		users, resp, err := c.sdk.ListCollaborators(owner, name, copt)
		if err != nil {
			return dashboard.RepoAccess{}, c.accessReadError(ctx, collabPath, resp, err)
		}
		c.recordRequest(ctx, http.MethodGet, collabPath, resp.StatusCode, requestlog.OutcomeSuccess)
		for _, u := range users {
			access.Collaborators = append(access.Collaborators, u.UserName)
		}
		if resp.NextPage == 0 {
			break
		}
		copt.Page = resp.NextPage
	}

	return access, nil
}

// accessReadError turns a refusal into ErrAccessUnavailable and anything else
// into the client's usual error.
func (c *Client) accessReadError(ctx context.Context, path string, resp *gitea.Response, err error) error {
	if resp != nil && refusedMirrorRead(resp.StatusCode) {
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, string(forgeErrorKind(resp.StatusCode)))

		return dashboard.ErrAccessUnavailable
	}

	return c.forgejoError(ctx, http.MethodGet, path, resp, err)
}
