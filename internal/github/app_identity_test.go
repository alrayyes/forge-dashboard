package github_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func appServer(t *testing.T, status int, body string) *httptest.Server {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/app" || !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
			http.Error(w, "unexpected request", http.StatusTeapot)

			return
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)

	return srv
}

func TestAppVerifier_ReadsTheAppFromGetApp(t *testing.T) {
	t.Parallel()

	srv := appServer(t, http.StatusOK, `{"id":222,"slug":"my-app","name":"My app","client_id":"Iv1.abc","owner":{"login":"octo"}}`)

	got, err := github.NewAppVerifier(srv.URL).Verify(t.Context(), 222, string(testAppPrivateKeyPEM))

	require.NoError(t, err)
	assert.Equal(t, github.AppIdentity{ID: 222, Slug: "my-app", Name: "My app", ClientID: "Iv1.abc", Owner: "octo"}, got)
}

func TestAppVerifier_ReadsTheGrantedPermissions(t *testing.T) {
	t.Parallel()

	srv := appServer(t, http.StatusOK, `{"id":222,"slug":"a","name":"A","client_id":"Iv1.a","owner":{"login":"o"},"permissions":{"metadata":"read","contents":"write"}}`)

	got, err := github.NewAppVerifier(srv.URL).Verify(t.Context(), 222, string(testAppPrivateKeyPEM))

	require.NoError(t, err)
	assert.Equal(t, map[string]string{"metadata": "read", "contents": "write"}, got.Permissions)
}

func TestAppVerifier_ReadsWhetherTheOwnerIsAnOrganization(t *testing.T) {
	t.Parallel()

	srv := appServer(t, http.StatusOK, `{"id":222,"owner":{"login":"acme","type":"Organization"}}`)

	got, err := github.NewAppVerifier(srv.URL).Verify(t.Context(), 222, string(testAppPrivateKeyPEM))

	require.NoError(t, err)
	assert.Equal(t, "Organization", got.OwnerType)
}

func TestAppVerifier_Errors(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name   string
		status int
		key    string
		want   error
	}{
		{"a key GitHub refuses", http.StatusUnauthorized, string(testAppPrivateKeyPEM), github.ErrAppKeyRejected},
		{"a key that is not a key", http.StatusOK, "not a pem", github.ErrAppKeyInvalid},
		{"GitHub failing", http.StatusBadGateway, string(testAppPrivateKeyPEM), github.ErrAppUnreachable},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			srv := appServer(t, tc.status, `{}`)

			_, err := github.NewAppVerifier(srv.URL).Verify(t.Context(), 222, tc.key)

			require.ErrorIs(t, err, tc.want)
		})
	}
}

func TestAppVerifier_NoAnswerIsUnreachable(t *testing.T) {
	t.Parallel()

	_, err := github.NewAppVerifier(unreachableURL).Verify(t.Context(), 222, string(testAppPrivateKeyPEM))

	require.ErrorIs(t, err, github.ErrAppUnreachable)
}

func TestAppVerifier_InstallationPermissions_ReadsWhatTheInstallationAccepted(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/app/installations/77" || !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
			http.Error(w, "unexpected request", http.StatusTeapot)

			return
		}
		_, _ = w.Write([]byte(`{"id":77,"account":{"login":"acme"},"html_url":"https://github.com/organizations/acme/settings/installations/77","permissions":{"metadata":"read","contents":"read"}}`))
	}))
	t.Cleanup(srv.Close)

	got, err := github.NewAppVerifier(srv.URL).InstallationPermissions(t.Context(), 222, string(testAppPrivateKeyPEM), 77)

	require.NoError(t, err)
	assert.Equal(t, map[string]string{"metadata": "read", "contents": "read"}, got.Permissions)
	assert.Equal(t, "https://github.com/organizations/acme/settings/installations/77", got.SettingsURL)
}

func TestAppVerifier_InstallationPermissions_AnUnknownInstallationIsUnreachableNotEmpty(t *testing.T) {
	t.Parallel()

	srv := appServer(t, http.StatusNotFound, `{}`)

	_, err := github.NewAppVerifier(srv.URL).InstallationPermissions(t.Context(), 222, string(testAppPrivateKeyPEM), 77)

	require.ErrorIs(t, err, github.ErrAppUnreachable)
}

func TestAppVerifier_AccountType_ReadsThePublicAccountWithoutSigning(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.EscapedPath() != "/users/acme" || r.Header.Get("Authorization") != "" {
			http.Error(w, "unexpected request", http.StatusTeapot)

			return
		}
		_, _ = w.Write([]byte(`{"login":"acme","type":"Organization"}`))
	}))
	t.Cleanup(srv.Close)

	got, err := github.NewAppVerifier(srv.URL).AccountType(t.Context(), "acme")

	require.NoError(t, err)
	assert.Equal(t, "Organization", got)
}
