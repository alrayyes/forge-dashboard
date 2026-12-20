package github_test

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// htmlServer answers every request in full with a page that is not JSON.
func htmlServer(t *testing.T) string {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("<html>not json</html>"))
	}))
	t.Cleanup(srv.Close)

	return srv.URL
}

func TestClosePullRequest_AReplyThatIsNotJSONIsRecordedWithItsStatus(t *testing.T) {
	t.Parallel()

	rec := &fakeRecorder{}
	require.Error(t, github.NewClient("token", htmlServer(t), rec).ClosePullRequest(t.Context(), "o", "r", 1))

	entries := rec.all()
	require.NotEmpty(t, entries)
	assert.Equal(t, http.StatusOK, entries[0].StatusCode)
	assert.Equal(t, string(dashboard.ForgeErrorUnknown), entries[0].Outcome)
}

// The decoder's own text is for the server, not for the person who clicked.
func TestClosePullRequest_AReplyThatIsNotJSONDoesNotShowTheDecodersText(t *testing.T) {
	t.Parallel()

	err := github.NewClient("token", htmlServer(t)).ClosePullRequest(t.Context(), "o", "r", 1)

	clientErr, ok := errors.AsType[*dashboard.ClientError](err)
	require.True(t, ok, "%v", err)
	assert.Equal(t, dashboard.ForgeErrorUnknown, clientErr.Kind)
	assert.NotContains(t, dashboard.ClassifyForgeRefusal(err).Message, "invalid character")
}
