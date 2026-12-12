package api_test

import (
	"errors"
	"log/slog"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// secondInstallation routes every repository to a second installation, as a
// source made of several installations does for the ones that one reported.
type secondInstallation struct{}

func (secondInstallation) RouteOf(string, string) (int64, string, bool) {
	return 9, "second-org", true
}

type routedJobLogSource struct {
	*fakeJobLogSource
	secondInstallation
}

type routedExcerptSource struct {
	*fakeExcerptSource
	secondInstallation
}

type routedReleaseSource struct {
	*fakeReleaseDetailerSource
	secondInstallation
}

type routedAdvisorySource struct {
	*fakeAdvisoryListerSource
	secondInstallation
}

// Not parallel: it swaps the default logger.
func TestFailedOnDemandReads_LogTheInstallation(t *testing.T) {
	failed := errors.New("GET https://blob.example/log?sig=sekret: Not Found")
	plain := errors.New("Not Found")

	cases := map[string]struct {
		forge   dashboard.Forge
		source  dashboard.Source
		read    func(t *testing.T, srvURL string, cookie *http.Cookie) *http.Response
		warning string
	}{
		"job log": {
			forge:  dashboard.ForgeGitHub,
			source: routedJobLogSource{fakeJobLogSource: &fakeJobLogSource{forge: dashboard.ForgeGitHub, repos: []string{"a/b"}, err: failed}},
			read: func(t *testing.T, srvURL string, c *http.Cookie) *http.Response {
				t.Helper()

				return getJobLog(t, srvURL, c, "github", "a/b", "1")
			},
			warning: "job log fetch failed",
		},
		"job log excerpt": {
			forge:  dashboard.ForgeForgejo,
			source: routedExcerptSource{fakeExcerptSource: newExcerptSource("", failed)},
			read: func(t *testing.T, srvURL string, c *http.Cookie) *http.Response {
				t.Helper()

				return getJobExcerpt(t, srvURL, c, "forgejo", "a/b", "true")
			},
			warning: "job log excerpt fetch failed",
		},
		"release details": {
			forge:  dashboard.ForgeGitHub,
			source: routedReleaseSource{fakeReleaseDetailerSource: &fakeReleaseDetailerSource{forge: dashboard.ForgeGitHub, detailsErr: plain}},
			read: func(t *testing.T, srvURL string, c *http.Cookie) *http.Response {
				t.Helper()

				return getReleaseDetails(t, srvURL, c, "github", "a/b", "v1")
			},
			warning: "release details fetch failed",
		},
		"advisory list": {
			forge:  dashboard.ForgeGitHub,
			source: routedAdvisorySource{fakeAdvisoryListerSource: &fakeAdvisoryListerSource{forge: dashboard.ForgeGitHub, err: plain}},
			read: func(t *testing.T, srvURL string, c *http.Cookie) *http.Response {
				t.Helper()

				return getAdvisoryList(t, srvURL, c, "github", "a/b")
			},
			warning: "advisory list fetch failed",
		},
	}

	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			srvURL, cookie := newTestServerWithForgeSource(t, tc.forge, tc.source)
			logs := &syncBuffer{}
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
			t.Cleanup(func() { slog.SetDefault(previous) })

			resp := tc.read(t, srvURL, cookie)
			_ = resp.Body.Close()

			assert.Contains(t, logs.String(), tc.warning)
			assert.Contains(t, logs.String(), "installation=9 account=second-org routed=true")
			assert.NotContains(t, logs.String(), "sekret")
		})
	}
}
