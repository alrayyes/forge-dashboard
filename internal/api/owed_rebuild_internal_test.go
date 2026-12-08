package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Whatever asked for the rebuild that failed (a disconnect, a sign-in, a
// changed App), the next save tries again though it changes no connection.
// HTTP alone can't make a rebuild fail and then work.
func TestSettingsPut_AfterAnotherCallersRebuildFailed_Rebuilds(t *testing.T) {
	t.Parallel()

	deps, built := rebuildFixture(t)
	late, stop := context.WithDeadline(t.Context(), time.Now().Add(-time.Second))
	defer stop()
	require.Error(t, rebuildSources(late, deps))
	save := func() int {
		w := httptest.NewRecorder()
		handleSettingsPut(deps)(w, httptest.NewRequest(http.MethodPut, "/api/v1/settings", strings.NewReader(`{}`)))

		return w.Code
	}

	require.Equal(t, http.StatusOK, save())
	require.NotNil(t, built.Load(), "the failed rebuild was owed")

	built.Store(nil)
	require.Equal(t, http.StatusOK, save())
	assert.Nil(t, built.Load(), "nothing is owed once one worked")
}
