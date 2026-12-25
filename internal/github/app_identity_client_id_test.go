package github_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	jwt "github.com/golang-jwt/jwt/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAppVerifier_VerifyClientID_SignsAsTheClientID(t *testing.T) {
	t.Parallel()

	issuers := make(chan string, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		claims := jwt.RegisteredClaims{}
		key, err := jwt.ParseRSAPrivateKeyFromPEM(testAppPrivateKeyPEM)
		if err == nil {
			_, err = jwt.ParseWithClaims(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "), &claims,
				func(*jwt.Token) (any, error) { return &key.PublicKey, nil })
		}
		if err != nil || r.URL.Path != "/app" {
			http.Error(w, "unexpected request", http.StatusTeapot)

			return
		}
		issuers <- claims.Issuer
		_, _ = w.Write([]byte(`{"id":222,"slug":"my-app","client_id":"Iv1.abc","permissions":{"metadata":"read"}}`))
	}))
	t.Cleanup(srv.Close)

	got, err := github.NewAppVerifier(srv.URL).VerifyClientID(t.Context(), "Iv1.abc", string(testAppPrivateKeyPEM))

	require.NoError(t, err)
	assert.Equal(t, "Iv1.abc", <-issuers)
	assert.EqualValues(t, 222, got.ID)
	assert.Equal(t, "my-app", got.Slug)
	assert.Equal(t, map[string]string{"metadata": "read"}, got.Permissions)
}

func TestAppVerifier_VerifyClientID_Errors(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name   string
		status int
		key    string
		want   error
	}{
		{"a key GitHub refuses", http.StatusUnauthorized, string(testAppPrivateKeyPEM), github.ErrAppKeyRejected},
		{"a client ID GitHub does not know", http.StatusNotFound, string(testAppPrivateKeyPEM), github.ErrAppKeyRejected},
		{"a key that is not a key", http.StatusOK, "not a pem", github.ErrAppKeyInvalid},
		{"GitHub failing", http.StatusBadGateway, string(testAppPrivateKeyPEM), github.ErrAppUnreachable},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			srv := appServer(t, tc.status, `{}`)

			_, err := github.NewAppVerifier(srv.URL).VerifyClientID(t.Context(), "Iv1.abc", tc.key)

			require.ErrorIs(t, err, tc.want)
		})
	}
}
