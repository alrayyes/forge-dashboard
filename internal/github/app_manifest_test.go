package github_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const convertedBody = `{"id":333,"slug":"made-app","name":"Made app","client_id":"Iv1.made",` +
	`"client_secret":"CLIENT-SECRET-VALUE","webhook_secret":"HOOK-SECRET-VALUE","pem":"PEM-VALUE","owner":{"login":"octo"}}`

func manifestServer(t *testing.T, status int, body string) *httptest.Server {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)

	return srv
}

func TestAppManifests_ConvertsTheCodeWithoutCredentials(t *testing.T) {
	t.Parallel()

	var gotPath, gotAuth, gotMethod string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath, gotAuth, gotMethod = r.URL.EscapedPath(), r.Header.Get("Authorization"), r.Method
		_, _ = w.Write([]byte(convertedBody))
	}))
	t.Cleanup(srv.Close)

	got, err := github.NewAppManifests(srv.URL).Convert(t.Context(), "a1B2/../c3")

	require.NoError(t, err)
	assert.Equal(t, http.MethodPost, gotMethod)
	assert.Equal(t, "/app-manifests/a1B2%2F..%2Fc3/conversions", gotPath)
	assert.Empty(t, gotAuth)
	assert.Equal(t, github.CreatedApp{
		ID: 333, Slug: "made-app", Name: "Made app", ClientID: "Iv1.made", Owner: "octo",
		ClientSecret: "CLIENT-SECRET-VALUE", WebhookSecret: "HOOK-SECRET-VALUE", PrivateKeyPEM: "PEM-VALUE",
	}, got)
}

func TestAppManifests_AWebhookSecretOfNullIsEmpty(t *testing.T) {
	t.Parallel()

	srv := manifestServer(t, http.StatusCreated, `{"id":3,"client_id":"c","client_secret":"s","pem":"p","webhook_secret":null,"owner":{"login":"o"}}`)

	got, err := github.NewAppManifests(srv.URL).Convert(t.Context(), "code")

	require.NoError(t, err)
	assert.Empty(t, got.WebhookSecret)
}

func TestAppManifests_ARefusedCodeIsRejected(t *testing.T) {
	t.Parallel()

	for _, status := range []int{http.StatusNotFound, http.StatusUnprocessableEntity} {
		srv := manifestServer(t, status, `{"message":"Not Found"}`)

		_, err := github.NewAppManifests(srv.URL).Convert(t.Context(), "code")

		require.ErrorIs(t, err, github.ErrManifestCodeRejected, status)
	}
}

func TestAppManifests_OtherFailuresAreUnreachableAndNameNoCode(t *testing.T) {
	t.Parallel()

	srv := manifestServer(t, http.StatusBadGateway, `{}`)
	_, err := github.NewAppManifests(srv.URL).Convert(t.Context(), "SECRET-CODE")
	require.ErrorIs(t, err, github.ErrManifestUnreachable)

	srv.Close()

	_, err = github.NewAppManifests(srv.URL).Convert(t.Context(), "SECRET-CODE")
	require.ErrorIs(t, err, github.ErrManifestUnreachable)
	assert.NotContains(t, err.Error(), "SECRET-CODE")

	incomplete := manifestServer(t, http.StatusCreated, `{"id":3}`)
	_, err = github.NewAppManifests(incomplete.URL).Convert(t.Context(), "SECRET-CODE")
	require.ErrorIs(t, err, github.ErrManifestUnreachable)
}

func TestAppManifests_SetsTheHookConfigSignedAsTheApp(t *testing.T) {
	t.Parallel()

	var (
		gotAuth, gotMethod, gotPath string
		gotBody                     map[string]string
	)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth, gotMethod, gotPath = r.Header.Get("Authorization"), r.Method, r.URL.Path
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &gotBody)
		_, _ = w.Write([]byte(`{}`))
	}))
	t.Cleanup(srv.Close)

	err := github.NewAppManifests(srv.URL).SetHookConfig(t.Context(), 333, string(testAppPrivateKeyPEM), "https://board.example.com/api/webhooks/github/tok", "HOOK")

	require.NoError(t, err)
	assert.Equal(t, http.MethodPatch, gotMethod)
	assert.Equal(t, "/app/hook/config", gotPath)
	assert.Contains(t, gotAuth, "Bearer ")
	assert.Equal(t, map[string]string{
		"url": "https://board.example.com/api/webhooks/github/tok", "content_type": "json", "secret": "HOOK", "insecure_ssl": "0",
	}, gotBody)
}

func TestAppManifests_AHookConfigGitHubRefusesIsAnError(t *testing.T) {
	t.Parallel()

	srv := manifestServer(t, http.StatusForbidden, `{}`)

	err := github.NewAppManifests(srv.URL).SetHookConfig(t.Context(), 333, string(testAppPrivateKeyPEM), "https://x", "s")
	require.ErrorIs(t, err, github.ErrManifestUnreachable)

	err = github.NewAppManifests(srv.URL).SetHookConfig(t.Context(), 333, "not a pem", "https://x", "s")
	require.ErrorIs(t, err, github.ErrAppKeyInvalid)
}
