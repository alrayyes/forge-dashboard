package github

import (
	"context"
	"errors"
	"io"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A success status alone does not make a reply complete: one cut off or given
// up on while it was read stays a request with no response.
func TestRESTError_AReplyThatDidNotArriveWholeStaysUnreachable(t *testing.T) {
	t.Parallel()

	for name, err := range map[string]error{
		"cut off":   io.ErrUnexpectedEOF,
		"timed out": context.DeadlineExceeded,
		"canceled":  context.Canceled,
		"accepted":  &ghsdk.AcceptedError{},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			resp := &ghsdk.Response{Response: &http.Response{StatusCode: http.StatusOK, Header: http.Header{}}}
			got := NewClient("token", "", "").restError(t.Context(), http.MethodGet, "/x", resp, err)

			var apiErr *apiError
			require.ErrorAs(t, got, &apiErr)
			assert.Equal(t, dashboard.ForgeErrorUnreachable, apiErr.kind)
		})
	}
}

// Only a success reply counts: any other status is not one that could not be
// read, so what an unhandled one is filed under does not change here.
func TestRESTError_AnUnhandledStatusThatIsNotASuccessIsUnchanged(t *testing.T) {
	t.Parallel()

	resp := &ghsdk.Response{Response: &http.Response{StatusCode: http.StatusFound, Header: http.Header{}}}
	got := NewClient("token", "", "").restError(t.Context(), http.MethodGet, "/x", resp, errors.New("invalid location"))

	var apiErr *apiError
	require.ErrorAs(t, got, &apiErr)
	assert.Equal(t, dashboard.ForgeErrorUnreachable, apiErr.kind)
}
