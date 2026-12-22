package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"

	"code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// maxAccessPages bounds one read of a repository's keys or collaborators, as
// maxRunnerPages does for runners.
const maxAccessPages = 10

// ReadAccess implements dashboard.AccessReader: it lists owner/name's deploy
// keys and collaborators. A key is reduced to its id, title and write flag
// here; the key itself and its fingerprint go no further. Forgejo lists both
// to a repository's admin only, so a refusal or a missing repository is
// dashboard.ErrAccessRefused.
func (c *Client) ReadAccess(ctx context.Context, owner, name string) (dashboard.AccessState, error) {
	c = c.withContext(ctx)
	var state dashboard.AccessState
	var err error
	if state.Keys, err = c.readDeployKeys(ctx, owner, name); err != nil {
		return state, err
	}
	state.Collaborators, err = c.readCollaborators(ctx, owner, name)

	return state, err
}

func (c *Client) readDeployKeys(ctx context.Context, owner, name string) ([]dashboard.AccessKey, error) {
	var keys []dashboard.AccessKey
	path := "/repos/" + owner + "/" + name + "/keys"
	var opt gitea.ListDeployKeysOptions
	opt.PageSize = pageLimit
	for range maxAccessPages {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.sdk.ListDeployKeys(owner, name, opt)
		if err != nil {
			return keys, c.accessError(ctx, path, owner, name, resp, err)
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		for _, k := range batch {
			if k != nil {
				keys = append(keys, dashboard.AccessKey{
					ID: strconv.FormatInt(k.ID, 10), Title: k.Title, CanWrite: !k.ReadOnly, Added: k.Created,
				})
			}
		}
		if resp.NextPage == 0 {
			break
		}
		opt.Page = resp.NextPage
	}

	return keys, nil
}

func (c *Client) readCollaborators(ctx context.Context, owner, name string) ([]string, error) {
	var logins []string
	path := "/repos/" + owner + "/" + name + "/collaborators"
	var opt gitea.ListCollaboratorsOptions
	opt.PageSize = pageLimit
	for range maxAccessPages {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.sdk.ListCollaborators(owner, name, opt)
		if err != nil {
			return logins, c.accessError(ctx, path, owner, name, resp, err)
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		for _, u := range batch {
			if u != nil {
				logins = append(logins, u.UserName)
			}
		}
		if resp.NextPage == 0 {
			break
		}
		opt.Page = resp.NextPage
	}

	return logins, nil
}

// accessError is the error of a failed list: ErrAccessRefused where the forge
// refused this account, else the forge's own.
func (c *Client) accessError(ctx context.Context, path, owner, name string, resp *gitea.Response, err error) error {
	if runnersRefused(resp) {
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)

		return fmt.Errorf("%w: %s/%s", dashboard.ErrAccessRefused, owner, name)
	}

	return c.forgejoError(ctx, http.MethodGet, path, resp, err)
}
