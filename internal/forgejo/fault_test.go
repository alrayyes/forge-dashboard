package forgejo_test

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The fault is read from the transport error before it becomes text (#4977).
func TestListRepos_RefusedConnectionCarriesItsFault(t *testing.T) {
	t.Parallel()

	// Nothing serves port 1, and no test server can be given it (#8538).
	_, err := forgejo.NewClient("http://127.0.0.1:1", "token").ListRepos(t.Context())

	clientErr, ok := errors.AsType[*dashboard.ClientError](err)
	require.True(t, ok)
	assert.Equal(t, dashboard.ForgeErrorUnreachable, clientErr.Kind)
	assert.Equal(t, dashboard.FaultRefused, clientErr.Fault)
}

func TestListRepos_AnAnswerHasNoFault(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadGateway) }))
	t.Cleanup(srv.Close)

	_, err := forgejo.NewClient(srv.URL, "token").ListRepos(t.Context())

	clientErr, ok := errors.AsType[*dashboard.ClientError](err)
	require.True(t, ok)
	assert.Empty(t, clientErr.Fault)
}
