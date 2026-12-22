package github

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strconv"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// errRunnersNotRead is all a failed read says: nothing of the reply.
var errRunnersNotRead = errors.New("read runners")

// runnerItem is the part of a repository runner that is read. Nothing here can
// hold a registration token, and none is ever requested.
type runnerItem struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Status    string `json:"status"`
	Ephemeral bool   `json:"ephemeral"`
}

type runnerPage struct {
	Runners []runnerItem `json:"runners"`
}

// ReadRunners implements dashboard.RunnerReader from the repository's own
// self-hosted runners. GitHub answers 401, 403 or 404 where the account may not
// list them, and that is dashboard.ErrRunnersRefused. When none of them is
// online and an organization owns the repository, the organization's online
// runners are added, since they can take its runs. Where those can't be listed
// the error wraps dashboard.ErrOrgRunnersUnknown, with the repository's own
// runners. Any other failure is an error that says nothing of the reply.
func (c *Client) ReadRunners(ctx context.Context, owner, name string) ([]dashboard.Runner, error) {
	ctx = apistats.WithKind(ctx, apistats.KindAdvisories)
	out, err := c.listRunners(ctx, "repos/"+url.PathEscape(owner)+"/"+url.PathEscape(name)+"/actions/runners")
	if err != nil {
		if errors.Is(err, errRunnersRefusedRead) {
			return nil, fmt.Errorf("%w: %s/%s", dashboard.ErrRunnersRefused, owner, name)
		}

		return nil, fmt.Errorf("%w of %s/%s", errRunnersNotRead, owner, name)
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
		if org, err = c.listRunners(ctx, "orgs/"+url.PathEscape(owner)+"/actions/runners"); err == nil {
			// An offline one may belong to another repository, so only the
			// online ones are kept.
			return append(out, slices.DeleteFunc(org, func(r dashboard.Runner) bool { return !r.Online })...), nil
		}
	}

	return out, fmt.Errorf("%w: %s", dashboard.ErrOrgRunnersUnknown, owner)
}

// ownedByOrganization reports whether owner is an organization, as opposed to a
// person, whom no organization runner can serve.
func (c *Client) ownedByOrganization(ctx context.Context, owner string) (bool, error) {
	req, err := c.restClient.NewRequest(http.MethodGet, "users/"+url.PathEscape(owner), nil)
	if err != nil {
		return false, errRunnersNotRead
	}
	var account struct {
		Type string `json:"type"`
	}
	if _, err := c.restClient.Do(ctx, req, &account); err != nil {
		return false, errRunnersNotRead
	}

	return account.Type == "Organization", nil
}

// errRunnersRefusedRead marks a listing the forge refused to this account.
var errRunnersRefusedRead = errors.New("runners refused")

// listRunners reads every page of the runners at path, which has no query.
func (c *Client) listRunners(ctx context.Context, path string) ([]dashboard.Runner, error) {
	query := url.Values{"per_page": {strconv.Itoa(perPage)}}
	out := []dashboard.Runner{}
	for range maxAlertPages {
		req, err := c.restClient.NewRequest(http.MethodGet, path+"?"+query.Encode(), nil)
		if err != nil {
			return nil, errRunnersNotRead
		}
		var page runnerPage
		resp, err := c.restClient.Do(ctx, req, &page)
		if err != nil {
			switch status := statusOf(resp); {
			case status == http.StatusUnauthorized, status == http.StatusForbidden && !throttled(err), status == http.StatusNotFound:
				return nil, errRunnersRefusedRead
			default:
				slog.WarnContext(ctx, "runners not read", slog.String("path", path), slog.Int("status", status))

				return nil, errRunnersNotRead
			}
		}
		for _, r := range page.Runners {
			out = append(out, dashboard.Runner{
				ID: strconv.FormatInt(r.ID, 10), Name: r.Name, Online: r.Status == "online", Ephemeral: r.Ephemeral,
			})
		}
		switch {
		case resp.After != "":
			query.Set("after", resp.After)
		case resp.NextPage != 0:
			query.Set("page", strconv.Itoa(resp.NextPage))
		default:
			return out, nil
		}
	}

	return out, nil
}
