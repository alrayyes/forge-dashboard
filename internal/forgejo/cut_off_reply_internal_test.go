package forgejo

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// cutOffAnswer is what a raw request makes of a reply of status whose body is
// cut off after its headers: the response with the read error beside it.
func cutOffAnswer(t *testing.T, status int) (*dashboard.ClientError, int) {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Length", "1000")
		w.Header().Set("Retry-After", "30")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(`{"mess`))
	}))
	t.Cleanup(srv.Close)

	c := NewClient(srv.URL, "token", "")
	_, resp, err := c.rawRequest(t.Context(), http.MethodGet, "/user/repos", nil)
	require.Error(t, err)
	require.NotNil(t, resp)

	return classifyForgejoError(http.MethodGet, "/user/repos", resp, err)
}

// An error status keeps what it said when its body is cut off too: the kind,
// the Retry-After wait and the forge's own 5xx. Only a reply that was going to
// succeed is a lost connection.
func TestClassifyForgejoError_AnErrorStatusWithACutOffBodyKeepsWhatItSaid(t *testing.T) {
	t.Parallel()

	for status, kind := range map[int]dashboard.ForgeErrorKind{
		http.StatusUnauthorized:       dashboard.ForgeErrorUnauthorized,
		http.StatusNotFound:           dashboard.ForgeErrorNotFound,
		http.StatusTooManyRequests:    dashboard.ForgeErrorRateLimited,
		http.StatusServiceUnavailable: dashboard.ForgeErrorUnknown,
	} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			t.Parallel()

			clientErr, logged := cutOffAnswer(t, status)

			assert.Equal(t, kind, clientErr.Kind)
			assert.Empty(t, clientErr.Fault)
			assert.Equal(t, status, logged)
		})
	}
}

func TestClassifyForgejoError_ARateLimitedCutOffBodyKeepsItsWait(t *testing.T) {
	t.Parallel()

	clientErr, _ := cutOffAnswer(t, http.StatusTooManyRequests)

	assert.NotNil(t, clientErr.RateLimit)
}

func TestClassifyForgejoError_AGatewayErrorWithACutOffBodyKeepsItsStatus(t *testing.T) {
	t.Parallel()

	clientErr, _ := cutOffAnswer(t, http.StatusServiceUnavailable)

	assert.Equal(t, http.StatusServiceUnavailable, clientErr.UpstreamStatus)
}

// A successful status with its body cut off is a lost connection.
func TestClassifyForgejoError_ASuccessfulStatusWithACutOffBodyIsAReset(t *testing.T) {
	t.Parallel()

	for _, status := range []int{http.StatusOK, http.StatusCreated, http.StatusAccepted} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			t.Parallel()

			clientErr, logged := cutOffAnswer(t, status)

			assert.Equal(t, dashboard.ForgeErrorUnreachable, clientErr.Kind)
			assert.Equal(t, dashboard.FaultReset, clientErr.Fault)
			assert.Zero(t, logged)
		})
	}
}
