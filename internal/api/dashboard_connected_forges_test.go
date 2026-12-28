package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type connectedForgesBody struct {
	Forges []struct {
		Forge string `json:"forge"`
	} `json:"forges"`
	ConnectedForges []struct {
		Forge        string `json:"forge"`
		Capabilities struct {
			BrandMark string `json:"brandMark"`
		} `json:"capabilities"`
	} `json:"connectedForges"`
}

// Rows of a forge can reach the board before its first full read, from a
// webhook or a stored list, while `forges` says nothing about it. The answer
// still has to say how to draw them (#8921).
func TestDashboard_DescribesAConnectedForgeBeforeItsFirstRead(t *testing.T) {
	t.Parallel()

	held := &holdSource{release: make(chan struct{})}
	t.Cleanup(func() { close(held.release) })
	url, cookie, _ := firstRefreshServer(t, held)

	resp := doJSON(t, http.MethodGet, url+"/api/v1/dashboard", "", cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var body connectedForgesBody
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))

	require.Empty(t, body.Forges, "the forge has no health yet")
	require.Len(t, body.ConnectedForges, 1)
	assert.Equal(t, "github", body.ConnectedForges[0].Forge)
	assert.Equal(t, "github", body.ConnectedForges[0].Capabilities.BrandMark)
}
