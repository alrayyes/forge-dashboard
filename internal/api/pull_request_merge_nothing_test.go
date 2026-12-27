package api_test

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestPullRequestMerge_NothingToMerge_SaysToClose(t *testing.T) {
	t.Parallel()

	source := &fakePullRequestMergerSource{
		forge: dashboard.ForgeForgejo,
		mergeErr: fmt.Errorf("%w: %w", dashboard.ErrNothingToMerge, &dashboard.ClientError{
			Kind:           dashboard.ForgeErrorUpstream,
			Err:            assert.AnError,
			UpstreamStatus: http.StatusInternalServerError,
		}),
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, source)

	status, body := postAction(t, srvURL, cookie, actionEndpoint{path: "/api/v1/pull-requests/merge"}, "forgejo")

	assert.Equal(t, http.StatusConflict, status)
	assert.Equal(t, "already_up_to_date", body.Code)
	assert.Equal(t, "Nothing left to merge: the change is already on the base branch. Close this pull request.", body.Message)
	assert.Zero(t, body.UpstreamStatus)
}
