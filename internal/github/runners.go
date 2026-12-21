package github

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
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
// self-hosted runners. Organization runners are not listed. GitHub answers 401,
// 403 or 404 where the account may not list them, and that is
// dashboard.ErrRunnersRefused. Any other failure is an error that says nothing of the reply.
func (c *Client) ReadRunners(ctx context.Context, owner, name string) ([]dashboard.Runner, error) {
	ctx = apistats.WithKind(ctx, apistats.KindAdvisories)
	query := url.Values{"per_page": {strconv.Itoa(perPage)}}
	path := "repos/" + url.PathEscape(owner) + "/" + url.PathEscape(name) + "/actions/runners?"

	out := []dashboard.Runner{}
	for range maxAlertPages {
		req, err := c.restClient.NewRequest(http.MethodGet, path+query.Encode(), nil)
		if err != nil {
			return nil, fmt.Errorf("%w of %s/%s", errRunnersNotRead, owner, name)
		}
		var page runnerPage
		resp, err := c.restClient.Do(ctx, req, &page)
		if err != nil {
			switch status := statusOf(resp); {
			case status == http.StatusUnauthorized, status == http.StatusForbidden && !throttled(err), status == http.StatusNotFound:
				return nil, fmt.Errorf("%w: %s/%s", dashboard.ErrRunnersRefused, owner, name)
			default:
				slog.WarnContext(ctx, "runners not read", slog.String("repo", owner+"/"+name), slog.Int("status", status))

				return nil, fmt.Errorf("%w of %s/%s", errRunnersNotRead, owner, name)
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
