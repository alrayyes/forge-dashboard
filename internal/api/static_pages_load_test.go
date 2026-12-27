package api_test

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"regexp"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var modulePreload = regexp.MustCompile(`<link href="\./([^"]+\.js)" rel="modulepreload">`)

// On a slow phone the first paint of the content waits for every script a page
// preloads, so both how many there are and what they weigh are held down. The
// limits sit a little above what the build ships; raise one only with a
// Lighthouse run to show for it (#8706).
func TestStaticPages_FirstLoadScriptsStayWithinBudget(t *testing.T) {
	t.Parallel()

	budgets := map[string]struct{ scripts, bytes int }{
		"index.html":     {scripts: 47, bytes: 680_000},
		"issues.html":    {scripts: 47, bytes: 860_000},
		"settings.html":  {scripts: 38, bytes: 650_000},
		"changelog.html": {scripts: 31, bytes: 420_000},
	}

	static, err := fs.Sub(api.StaticFiles, "static")
	require.NoError(t, err)

	for name, budget := range budgets {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			preloads := modulePreload.FindAllStringSubmatch(builtPage(t, name), -1)
			require.NotEmpty(t, preloads)

			total := 0
			for _, preload := range preloads {
				info, err := fs.Stat(static, preload[1])
				require.NoError(t, err)

				total += int(info.Size())
			}

			t.Run("scripts", func(t *testing.T) {
				t.Parallel()
				assert.LessOrEqual(t, len(preloads), budget.scripts)
			})
			t.Run("bytes", func(t *testing.T) {
				t.Parallel()
				assert.LessOrEqual(t, total, budget.bytes)
			})
		})
	}
}

// A new connection sends about ten packets, some 14,600 bytes, before it waits
// for the browser to answer. A page whose headers and body don't fit costs
// another round trip before first paint, so the body is held well under that.
// Inlined component CSS is what grows it (#8706).
func TestStaticPages_DocumentFitsTheFirstRoundTrip(t *testing.T) {
	t.Parallel()

	const budget = 13_500

	static, err := fs.Sub(api.StaticFiles, "static")
	require.NoError(t, err)

	handler := api.NewStaticHandler(static, false)

	// Overview and Settings are over it already, so they aren't listed.
	for _, path := range []string{"/issues.html", "/changelog.html"} {
		t.Run(path, func(t *testing.T) {
			t.Parallel()

			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, path, nil)
			req.Header.Set("Accept-Encoding", "br")

			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)

			require.Equal(t, http.StatusOK, rec.Code)
			require.Equal(t, "br", rec.Header().Get("Content-Encoding"))
			t.Log(path, rec.Body.Len())
			assert.LessOrEqual(t, rec.Body.Len(), budget)
		})
	}
}
