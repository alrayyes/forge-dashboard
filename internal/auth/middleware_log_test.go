package auth_test

import (
	"bytes"
	"context"
	"database/sql"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A session lookup that fails for any reason but "no such session" answers 500
// and has to say why, or the visitor's report has nothing to match (#8174).
// Not parallel: it swaps the default logger.
func TestRequireAuth_ASessionLookupThatFails_LogsTheErrorWithTheRequestID(t *testing.T) {
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	// A store whose tables were never created fails every query.
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "empty.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	req := httptest.NewRequest(http.MethodGet, "/api/v1/settings", nil)
	// #nosec G124 -- a request Cookie header being simulated, not a response Set-Cookie.
	req.AddCookie(&http.Cookie{Name: auth.CookieName, Value: "a-session-token"})
	rec := httptest.NewRecorder()
	rec.Header().Set("X-Request-Id", "req-1234")

	auth.RequireAuth(auth.NewStore(db))(handlerEchoingUsername()).ServeHTTP(rec, req)

	require.Equal(t, http.StatusInternalServerError, rec.Code)
	assert.Contains(t, logs.String(), "level=ERROR")
	assert.Contains(t, logs.String(), "no such table")
	assert.Contains(t, logs.String(), "request_id=req-1234")
	assert.Contains(t, logs.String(), "path=/api/v1/settings")
	assert.NotContains(t, logs.String(), "a-session-token")
}

// The store's error can carry text a driver echoes back, and the access log
// masks that text, so the auth layer's own line has to as well.
func TestRequireAuth_ASecretInTheStoresError_NeverReachesTheLog(t *testing.T) {
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "odd.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	// A sessions view that names a table the driver then reports back.
	_, err = db.ExecContext(t.Context(), `CREATE VIEW sessions AS SELECT 1 AS token, 1 AS expires_at FROM "access_token=LEAKEDSECRET"`)
	require.NoError(t, err)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/settings", nil)
	// #nosec G124 -- a request Cookie header being simulated, not a response Set-Cookie.
	req.AddCookie(&http.Cookie{Name: auth.CookieName, Value: "a-session-token"})
	rec := httptest.NewRecorder()

	auth.RequireAuth(auth.NewStore(db))(handlerEchoingUsername()).ServeHTTP(rec, req)

	require.Equal(t, http.StatusInternalServerError, rec.Code)
	assert.Contains(t, logs.String(), "session or token lookup failed")
	assert.Contains(t, logs.String(), "no such table", "the cause is still said")
	assert.NotContains(t, logs.String(), "LEAKEDSECRET")
}

// A visitor who left mid-lookup makes the store return context.Canceled. That
// is not the store failing, so it doesn't log at error (#8424).
func TestRequireAuth_ALookupTheClientCancelled_IsNotLoggedAsAnError(t *testing.T) {
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(previous) })

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "empty.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/settings", nil).WithContext(ctx)
	// #nosec G124 -- a request Cookie header being simulated, not a response Set-Cookie.
	req.AddCookie(&http.Cookie{Name: auth.CookieName, Value: "a-session-token"})
	rec := httptest.NewRecorder()

	auth.RequireAuth(auth.NewStore(db))(handlerEchoingUsername()).ServeHTTP(rec, req)

	assert.NotContains(t, logs.String(), "level=ERROR")
}
