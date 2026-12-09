package api_test

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"
)

// The kept copy, a live read and a miss each have one documented shape.
func TestContract_PullRequestChecks(t *testing.T) {
	t.Parallel()

	url := func(f *keptChecksFixture, query string) string {
		return f.srvURL + "/api/v1/pull-requests/checks?forge=github&fullName=" + keptChecksRepo + "&number=5" + query
	}

	t.Run("a miss validates against the spec", func(t *testing.T) {
		t.Parallel()

		f := newKeptChecksFixture(t)
		req, got := record(t, http.MethodGet, url(f, "&cached=true"), f.cookie)
		require.Equal(t, http.StatusNotFound, got.status, string(got.body))
		validateAgainstSpec(t, req, got)
	})
	t.Run("a live read validates against the spec", func(t *testing.T) {
		t.Parallel()

		f := newKeptChecksFixture(t)
		req, got := record(t, http.MethodGet, url(f, ""), f.cookie)
		require.Equal(t, http.StatusOK, got.status, string(got.body))
		validateAgainstSpec(t, req, got)
	})
	t.Run("the kept copy validates against the spec", func(t *testing.T) {
		t.Parallel()

		f := newKeptChecksFixture(t)
		f.get(false)
		req, got := record(t, http.MethodGet, url(f, "&cached=true"), f.cookie)
		require.Equal(t, http.StatusOK, got.status, string(got.body))
		validateAgainstSpec(t, req, got)
	})
}

// The kept details answer with `current` set validates against the spec.
func TestContract_PullRequestDetailsCurrent(t *testing.T) {
	t.Parallel()

	f := newKeptDetailsFixture(t)
	f.get(prDetailsPath, false)
	req, got := record(t, http.MethodGet, f.url+prDetailsPath+"?forge=github&fullName="+keptDetailsRepo+"&number=7&cached=true", f.cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	require.Contains(t, string(got.body), `"current":true`)
	validateAgainstSpec(t, req, got)
}
