package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// decodeBody reads and closes resp's body.
func decodeBody(t *testing.T, resp *http.Response) map[string]any {
	t.Helper()
	defer func() { _ = resp.Body.Close() }()
	var body map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))

	return body
}

// A dialog read the forge then fails keeps what was read before, marked stale
// with the reason and the reset time (#5087). The marker says nothing of the
// forge it came from.
func TestDetails_ForgeUnreadable_AnswersTheLastReadMarkedStale(t *testing.T) {
	t.Parallel()

	reset := time.Date(2026, 3, 4, 15, 30, 0, 0, time.UTC)
	limited := &dashboard.ClientError{
		Kind: dashboard.ForgeErrorRateLimited, Err: assert.AnError,
		RateLimit: &dashboard.RateLimit{Limit: 5000, Remaining: 0, ResetsAt: reset},
	}

	prSource := &fakeDetailerSource{forge: dashboard.ForgeGitHub, details: sampleDetails()}
	issueSource := &fakeIssueDetailerSource{forge: dashboard.ForgeGitHub, details: sampleIssueDetails()}
	relSource := &fakeReleaseDetailerSource{forge: dashboard.ForgeGitHub, details: sampleReleaseDetails()}
	prURL, prCookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, prSource)
	issueURL, issueCookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, issueSource)
	relURL, relCookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, relSource)

	reads := map[string]struct {
		get  func() *http.Response
		fail func()
		keep string
	}{
		"pull request": {
			func() *http.Response { return getPullRequestDetails(t, prURL, prCookie, "github", "alrayyes/a", 1) },
			func() { prSource.detailsErr = limited },
			"description",
		},
		"issue": {
			func() *http.Response { return getIssueDetails(t, issueURL, issueCookie, "github", "alrayyes/a", 1) },
			func() { issueSource.detailsErr = limited },
			"description",
		},
		"release": {
			func() *http.Response {
				return getReleaseDetails(t, relURL, relCookie, "github", "alrayyes/a", "v1.2.3")
			},
			func() { relSource.detailsErr = limited },
			"notes",
		},
	}

	for name, tc := range reads {
		t.Run(name, func(t *testing.T) {
			first := tc.get()
			defer func() { _ = first.Body.Close() }()
			fresh := decodeBody(t, first)
			assert.Contains(t, fresh, "readAt", "a read says when it was made")
			assert.NotContains(t, fresh, "stale")

			tc.fail()
			resp := tc.get()
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusOK, resp.StatusCode)
			stale := decodeBody(t, resp)
			assert.Equal(t, fresh[tc.keep], stale[tc.keep])
			assert.Equal(t, fresh["readAt"], stale["readAt"], "the time of the read that is shown")
			assert.Equal(t, map[string]any{
				"reason":   assert.AnError.Error(),
				"resetsAt": "2026-03-04T15:30:00Z",
			}, stale["stale"])
		})
	}
}

// With nothing read before, a failed read stays the error it was.
func TestDetails_ForgeUnreadable_NothingCached_StaysAnError(t *testing.T) {
	t.Parallel()

	source := &fakeDetailerSource{forge: dashboard.ForgeGitHub, detailsErr: &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: assert.AnError}}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	resp := getPullRequestDetails(t, srvURL, cookie, "github", "alrayyes/a", 1)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusBadGateway, resp.StatusCode)
}

// A missing item is gone, not unreadable: its last read isn't served.
func TestDetails_NotFound_DropsNothingIntoStale(t *testing.T) {
	t.Parallel()

	source := &fakeDetailerSource{forge: dashboard.ForgeGitHub, details: sampleDetails()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	first := getPullRequestDetails(t, srvURL, cookie, "github", "alrayyes/a", 1)
	defer func() { _ = first.Body.Close() }()
	decodeBody(t, first)

	source.detailsErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorNotFound, Err: assert.AnError}
	resp := getPullRequestDetails(t, srvURL, cookie, "github", "alrayyes/a", 1)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
}

// After a reload the page asks for the kept read alone, to show it at once
// without spending the forge's budget.
func TestDetails_CachedOnly_AnswersTheKeptReadWithoutAskingTheForge(t *testing.T) {
	t.Parallel()

	source := &fakeDetailerSource{forge: dashboard.ForgeGitHub, details: sampleDetails()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	get := func() *http.Response {
		req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/pull-requests/details?forge=github&fullName=alrayyes/a&number=1&cached=true", nil)
		require.NoError(t, err)
		req.AddCookie(cookie)
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)

		return resp
	}

	none := get()
	assert.Equal(t, http.StatusNotFound, none.StatusCode)
	_ = none.Body.Close()
	assert.Zero(t, source.lastNumber, "the forge wasn't asked")

	first := getPullRequestDetails(t, srvURL, cookie, "github", "alrayyes/a", 1)
	defer func() { _ = first.Body.Close() }()
	fresh := decodeBody(t, first)
	source.lastNumber = 0
	source.detailsErr = assert.AnError

	resp := get()
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	kept := decodeBody(t, resp)
	assert.Equal(t, fresh["description"], kept["description"])
	assert.Equal(t, fresh["readAt"], kept["readAt"])
	assert.NotContains(t, kept, "stale")
	assert.Zero(t, source.lastNumber, "the forge wasn't asked")
}

// Which failures fall back to the kept read: a forge that can't be reached does,
// one that refuses the token doesn't.
func TestDetails_KeptRead_FallsBackOnlyForAForgeThatCantBeRead(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		kind   dashboard.ForgeErrorKind
		status int
		stale  bool
	}{
		"unreachable":  {dashboard.ForgeErrorUnreachable, http.StatusOK, true},
		"unauthorized": {dashboard.ForgeErrorUnauthorized, http.StatusForbidden, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			source := &fakeDetailerSource{forge: dashboard.ForgeGitHub, details: sampleDetails()}
			srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
			first := getPullRequestDetails(t, srvURL, cookie, "github", "alrayyes/a", 1)
			defer func() { _ = first.Body.Close() }()
			fresh := decodeBody(t, first)

			source.detailsErr = &dashboard.ClientError{Kind: tc.kind, Err: assert.AnError}
			resp := getPullRequestDetails(t, srvURL, cookie, "github", "alrayyes/a", 1)
			defer func() { _ = resp.Body.Close() }()

			require.Equal(t, tc.status, resp.StatusCode)
			body := decodeBody(t, resp)
			if !tc.stale {
				assert.NotContains(t, body, "description")

				return
			}
			assert.Equal(t, fresh["description"], body["description"])
			assert.Equal(t, map[string]any{"reason": assert.AnError.Error()}, body["stale"])
		})
	}
}
