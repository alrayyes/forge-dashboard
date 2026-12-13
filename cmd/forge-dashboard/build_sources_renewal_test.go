package main

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

// failingRenewal is a forge whose token endpoint answers with reply and whose
// every other request is an empty answer.
func failingRenewal(t *testing.T, reply http.HandlerFunc) *httptest.Server {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/login/oauth/access_token", reply)
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(`[]`)) })
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

// linkedSources builds the board's sources for one forge read as a linked
// account whose access token has expired. Not for parallel tests: GitHub's
// points the package's API address at the fake.
var linkedSources = map[dashboard.Forge]func(*testing.T, *httptest.Server, *pairStore) []dashboard.Source{
	dashboard.ForgeForgejo: func(t *testing.T, srv *httptest.Server, store *pairStore) []dashboard.Source {
		t.Helper()
		conn := oauth.NewForgejo(t.Context(), "id", "secret", "https://dash.example.com/cb", store)

		return buildSources(newTestAuthStore(t), nil, 0, nil, nil, conn, nil)(settings.Credentials{ForgejoURL: srv.URL, ForgejoUsername: "alice"})
	},
	dashboard.ForgeGitHub: func(t *testing.T, srv *httptest.Server, store *pairStore) []dashboard.Source {
		t.Helper()
		githubAPIBaseURL = srv.URL
		t.Cleanup(func() { githubAPIBaseURL = "" })
		conn := oauth.NewGitHubAt(t.Context(), "id", "secret", ghLinkedRedirect, store, oauth.GitHubURLs{Web: srv.URL, API: srv.URL})

		return buildSources(newTestAuthStore(t), nil, 0, nil, nil, nil, conn)(settings.Credentials{})
	},
}

func TestBuildSources_ALinkedAccountSaysWhyItsTokenCouldNotBeRenewed(t *testing.T) {
	cases := []struct {
		name  string
		reply http.HandlerFunc
		want  dashboard.ForgeErrorKind
	}{
		{
			name: "the refresh token is refused",
			reply: func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusBadRequest)
				_, _ = w.Write([]byte(`{"error":"invalid_grant"}`))
			},
			want: dashboard.ForgeErrorSigninExpired,
		},
		{
			name:  "the renewal gets no answer",
			reply: func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) },
			want:  dashboard.ForgeErrorUnreachable,
		},
		{
			name:  "the renewal gets a 5xx",
			reply: func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadGateway) },
			want:  dashboard.ForgeErrorUnreachable,
		},
	}

	for forge, build := range linkedSources {
		for _, tc := range cases {
			t.Run(string(forge)+"/"+tc.name, func(t *testing.T) {
				srv := failingRenewal(t, tc.reply)
				store := &pairStore{instance: srv.URL, token: &oauth2.Token{AccessToken: "old", RefreshToken: "r", Expiry: time.Now().Add(-time.Minute)}}

				sources := build(t, srv, store)
				require.Len(t, sources, 1)
				health := sources[0].Fetch(t.Context()).Health

				assert.False(t, health.Reachable)
				assert.Equal(t, tc.want, health.ErrorKind)
				assert.Equal(t, dashboard.HumanizeForgeError(tc.want), health.Error)
			})
		}
	}
}

// The background writes go by the mark, so it has to survive each forge
// client, whatever stopped the renewal.
func TestBuildSources_AWriteWhoseTokenCouldNotBeRenewedSaysNothingWasSent(t *testing.T) {
	granted := func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"access_token":"new","refresh_token":"r2","token_type":"bearer","expires_in":3600}`))
	}

	for forge, build := range linkedSources {
		t.Run(string(forge), func(t *testing.T) {
			srv := failingRenewal(t, granted)
			store := &pairStore{instance: srv.URL, token: &oauth2.Token{AccessToken: "old", RefreshToken: "r", Expiry: time.Now().Add(-time.Minute)}, saveErr: errors.New("disk full")}
			sources := build(t, srv, store)
			require.Len(t, sources, 1)
			merger, ok := sources[0].(dashboard.PullRequestMerger)
			require.True(t, ok)

			err := merger.MergePullRequest(t.Context(), "alice", "repo", 1, "sha")

			clientErr, ok := errors.AsType[*dashboard.ClientError](err)
			require.True(t, ok, "%v", err)
			assert.True(t, clientErr.TokenNotRenewed)
			assert.Equal(t, dashboard.ForgeErrorUnknown, clientErr.Kind)
		})
	}
}
