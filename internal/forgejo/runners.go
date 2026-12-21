package forgejo

import (
	"context"
	"log/slog"
	"net/http"
	"strconv"

	"code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// ReadRunners implements dashboard.RunnerReader from the repository's own
// Actions runners. Only the repository's owner may list them: a forge that
// refuses answers 401, 403 or 404, and that repository then has none. It never
// asks for a registration token.
func (c *Client) ReadRunners(ctx context.Context, owner, name string) ([]dashboard.Runner, error) {
	c = c.withContext(ctx)
	path := "/repos/" + owner + "/" + name + "/actions/runners"
	var opt gitea.ListActionRunnersOptions
	opt.PageSize = pageLimit
	out := []dashboard.Runner{}
	for {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.sdk.ListRepoActionRunners(owner, name, opt)
		if err != nil {
			if runnersRefused(resp) {
				c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)

				return []dashboard.Runner{}, nil
			}

			return nil, c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		out = appendRunners(out, batch.Runners)
		if resp.NextPage == 0 {
			return out, nil
		}
		opt.Page = resp.NextPage
	}
}

// runnersRefused reports whether the forge refused the listing, which for a
// repository you don't own is the normal answer.
func runnersRefused(resp *gitea.Response) bool {
	if resp == nil {
		return false
	}

	return resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusNotFound
}

func appendRunners(out []dashboard.Runner, batch []*gitea.ActionRunner) []dashboard.Runner {
	for _, r := range batch {
		if r == nil {
			continue
		}
		out = append(out, dashboard.Runner{
			ID: strconv.FormatInt(r.ID, 10), Name: r.Name, Online: r.Status == "online" && !r.Disabled, Ephemeral: r.Ephemeral,
		})
	}

	return out
}
