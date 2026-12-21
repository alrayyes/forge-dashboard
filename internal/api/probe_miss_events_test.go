package api_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// requestEventFor is the one request event a call to path recorded.
func requestEventFor(t *testing.T, sink *eventSink, route string) serverevent.Event {
	t.Helper()

	var got []serverevent.Event
	for _, e := range sink.events() {
		if strings.HasSuffix(e.Subject, route) {
			got = append(got, e)
		}
	}
	require.Len(t, got, 1)

	return got[0]
}

// The dialog's first request asks for what is kept. Nothing kept is an
// expected answer, so it isn't a warning (#8117).
func TestServerEvents_ACachedProbeMissIsInfoAndSaysItWasAProbe(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		route, query string
		source       dashboard.Source
	}{
		"pull request details": {"/api/v1/pull-requests/details", "forge=github&fullName=alrayyes/a&number=1", &fakeDetailerSource{forge: dashboard.ForgeGitHub}},
		"issue details":        {"/api/v1/issues/details", "forge=github&fullName=alrayyes/a&number=1", &fakeIssueDetailerSource{forge: dashboard.ForgeGitHub}},
		"release details":      {"/api/v1/releases/details", "forge=github&fullName=alrayyes/a&tag=v1.0.0", &fakeReleaseDetailerSource{forge: dashboard.ForgeGitHub}},
		"pull request checks":  {"/api/v1/pull-requests/checks", "forge=github&fullName=alrayyes/a&number=1", &fakeDetailerSource{forge: dashboard.ForgeGitHub}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			sink := &eventSink{}
			srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, tc.source,
				func(d *api.Deps) { d.ServerEvents = sink })

			req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srvURL+tc.route+"?"+tc.query+"&cached=true", nil)
			require.NoError(t, err)
			req.AddCookie(cookie)
			res, err := testClient(t).Do(req)
			require.NoError(t, err)
			require.NoError(t, res.Body.Close())
			require.Equal(t, http.StatusNotFound, res.StatusCode)

			e := requestEventFor(t, sink, "GET "+tc.route)
			assert.Equal(t, serverevent.SeverityInfo, e.Severity)
			assert.Empty(t, e.Code, "it is no client error")
			assert.Equal(t, "true", e.Attrs["cached"])
		})
	}
}

// The same miss without cached=true is an item the forge doesn't have: a
// warning, with the attribute saying it wasn't a probe.
func TestServerEvents_ALiveReadThatFindsNothingStaysAWarning(t *testing.T) {
	t.Parallel()

	sink := &eventSink{}
	source := &fakeDetailerSource{
		forge:      dashboard.ForgeGitHub,
		detailsErr: &dashboard.ClientError{Kind: dashboard.ForgeErrorNotFound, Err: assert.AnError},
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source,
		func(d *api.Deps) { d.ServerEvents = sink })

	res := getPullRequestDetails(t, srvURL, cookie, "github", "alrayyes/a", 1)
	require.NoError(t, res.Body.Close())
	require.Equal(t, http.StatusNotFound, res.StatusCode)

	e := requestEventFor(t, sink, "GET /api/v1/pull-requests/details")
	assert.Equal(t, serverevent.SeverityWarn, e.Severity)
	assert.Equal(t, "client_error", e.Code)
	assert.Equal(t, "false", e.Attrs["cached"])
}
