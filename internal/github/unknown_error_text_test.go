package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestFetch_UnclassifiedPublicListingFailure_ServesMappedWordingNotRawText(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		writeJSON(t, w, map[string]string{"message": "Invalid request for alrayyes."})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	result := github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.Equal(t, dashboard.ForgeErrorUnknown, result.Health.ErrorKind)
	assert.Equal(t, dashboard.HumanizeForgeError(dashboard.ForgeErrorUnknown), result.Health.Error)
	assert.NotContains(t, result.Health.Error, srv.URL)
	assert.NotContains(t, result.Health.Error, "alrayyes")
}
