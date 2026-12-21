package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// pushMirrorPage is how many push mirrors one read asks for. A repository has a
// handful at most.
const pushMirrorPage = 50

// ReadPushMirrors implements dashboard.PushMirrorReader: it lists owner/name's
// push mirrors, each reduced to its host and the cleaned words of its last
// error. The address and the forge's own error text go no further than this
// function, since both can carry the name and password the mirror signs in
// with, and neither is logged.
//
// Forgejo lists push mirrors to a repository's admin only, so a refusal or a
// missing repository is dashboard.ErrMirrorsUnavailable: there is nothing to
// draw, and nothing wrong to report.
func (c *Client) ReadPushMirrors(ctx context.Context, owner, name string) ([]dashboard.PushMirrorState, error) {
	c = c.withContext(ctx)

	path := fmt.Sprintf("/repos/%s/%s/push_mirrors", owner, name)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
	mirrors, resp, err := c.sdk.ListPushMirrors(owner, name, gitea.ListOptions{Page: 1, PageSize: pushMirrorPage})
	if err != nil {
		if resp != nil && refusedMirrorRead(resp.StatusCode) {
			c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, string(forgeErrorKind(resp.StatusCode)))

			return nil, dashboard.ErrMirrorsUnavailable
		}

		return nil, c.forgejoError(ctx, http.MethodGet, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)

	states := make([]dashboard.PushMirrorState, 0, len(mirrors))
	for _, m := range mirrors {
		states = append(states, mirrorState(m))
	}

	return states, nil
}

func refusedMirrorRead(status int) bool {
	return status == http.StatusUnauthorized || status == http.StatusForbidden || status == http.StatusNotFound
}

func mirrorState(m *gitea.PushMirrorResponse) dashboard.PushMirrorState {
	state := dashboard.PushMirrorState{Name: m.RemoteName, Host: dashboard.MirrorHost(m.RemoteAddress)}
	if m.LastError != "" {
		state.Error = dashboard.MirrorError(m.LastError)
		if state.Error == "" {
			state.Error = dashboard.MirrorErrorFallback
		}
	}
	if at, err := time.Parse(time.RFC3339, m.LastUpdate); err == nil {
		state.LastUpdate = at
	}

	return state
}

// SyncPushMirrors implements dashboard.PushMirrorSyncer: it asks Forgejo to
// sync every push mirror of owner/name. Forgejo does it in the background, so
// success says only that it was asked. A token without write access to the
// repository gets dashboard.ErrMirrorSyncNotAllowed.
func (c *Client) SyncPushMirrors(ctx context.Context, owner, name string) error {
	c = c.withContext(ctx)

	path := fmt.Sprintf("/repos/%s/%s/push_mirrors-sync", owner, name)
	slog.Debug("forgejo request", "method", http.MethodPost, "url", path)
	resp, err := c.sdk.TriggerPushMirrorsSync(owner, name)
	if err != nil {
		if resp != nil && (resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusUnauthorized) {
			c.recordRequest(ctx, http.MethodPost, path, resp.StatusCode, string(forgeErrorKind(resp.StatusCode)))

			return dashboard.ErrMirrorSyncNotAllowed
		}

		return c.forgejoError(ctx, http.MethodPost, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodPost, path, resp.StatusCode, requestlog.OutcomeSuccess)

	return nil
}
