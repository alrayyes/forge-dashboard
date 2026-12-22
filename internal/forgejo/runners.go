package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strconv"

	"code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// maxRunnerPages bounds one read of a repository's runners, as the GitHub
// reader's maxAlertPages does.
const maxRunnerPages = 10

// ReadRunners implements dashboard.RunnerReader from the repository's own
// Actions runners. Only the repository's owner may list them: a forge that
// refuses answers 401, 403 or 404, which is dashboard.ErrRunnersRefused. When
// none of them is online and an organization owns the repository, the
// organization's online runners are added, since they can take its runs. Where
// those can't be listed the error wraps dashboard.ErrOrgRunnersUnknown, with
// the repository's own runners. It never asks for a registration token. At most
// maxRunnerPages pages of each are read.
func (c *Client) ReadRunners(ctx context.Context, owner, name string) ([]dashboard.Runner, error) {
	c = c.withContext(ctx)
	out, resp, err := c.listRunners(ctx, "/repos/"+owner+"/"+name+"/actions/runners", func(opt gitea.ListActionRunnersOptions) (*gitea.ActionRunnersResponse, *gitea.Response, error) {
		return c.sdk.ListRepoActionRunners(owner, name, opt)
	})
	if err != nil {
		if runnersRefused(resp) {
			return nil, fmt.Errorf("%w: %s/%s", dashboard.ErrRunnersRefused, owner, name)
		}

		return nil, err
	}
	if slices.ContainsFunc(out, func(r dashboard.Runner) bool { return r.Online }) {
		return out, nil
	}
	isOrg, err := c.ownedByOrganization(ctx, owner)
	if err == nil && !isOrg {
		return out, nil
	}
	if err == nil {
		var org []dashboard.Runner
		org, _, err = c.listRunners(ctx, "/orgs/"+owner+"/actions/runners", func(opt gitea.ListActionRunnersOptions) (*gitea.ActionRunnersResponse, *gitea.Response, error) {
			return c.sdk.ListOrgActionRunners(owner, opt)
		})
		if err == nil {
			// An offline one may belong to another repository, so only the
			// online ones are kept.
			return append(out, slices.DeleteFunc(org, func(r dashboard.Runner) bool { return !r.Online })...), nil
		}
	}

	return out, fmt.Errorf("%w: %s", dashboard.ErrOrgRunnersUnknown, owner)
}

// ownedByOrganization reports whether owner is an organization, as opposed to a
// person, whom no organization runner can serve. The forge answers 404 for a
// person.
func (c *Client) ownedByOrganization(ctx context.Context, owner string) (bool, error) {
	path := "/orgs/" + owner
	slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
	_, resp, err := c.sdk.GetOrg(owner)
	if err != nil {
		if resp != nil && resp.StatusCode == http.StatusNotFound {
			c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)

			return false, nil
		}

		return false, c.forgejoError(ctx, http.MethodGet, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)

	return true, nil
}

// listRunners reads every page, up to maxRunnerPages, of the runners list reads.
// The response it returns is the last one the forge gave, for telling a refusal.
func (c *Client) listRunners(ctx context.Context, path string, list func(gitea.ListActionRunnersOptions) (*gitea.ActionRunnersResponse, *gitea.Response, error)) ([]dashboard.Runner, *gitea.Response, error) {
	var opt gitea.ListActionRunnersOptions
	opt.PageSize = pageLimit
	out := []dashboard.Runner{}
	var resp *gitea.Response
	for range maxRunnerPages {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		var batch *gitea.ActionRunnersResponse
		var err error
		batch, resp, err = list(opt)
		if err != nil {
			if runnersRefused(resp) {
				c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)

				return nil, resp, err
			}

			return nil, resp, c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		out = appendRunners(out, batch.Runners)
		if resp.NextPage == 0 {
			return out, resp, nil
		}
		opt.Page = resp.NextPage
	}

	return out, resp, nil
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
