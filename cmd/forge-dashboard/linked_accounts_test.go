package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"golang.org/x/oauth2"
)

func freshPair(instance string) *pairStore {
	return &pairStore{instance: instance, token: &oauth2.Token{AccessToken: "linked", RefreshToken: "r", Expiry: time.Now().Add(time.Hour)}}
}

// signedInGitHub is a linked GitHub account named octocat. It answers for the
// account on its own server, so a test's fake API counts only what it was
// asked to read.
func signedInGitHub(t *testing.T) *oauth.GitHub {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"login":"octocat","id":1001}`))
	}))
	t.Cleanup(srv.Close)

	return oauth.NewGitHubAt(t.Context(), "id", "secret", ghLinkedRedirect, freshPair(srv.URL), oauth.GitHubURLs{Web: srv.URL, API: srv.URL})
}

// signedInForgejo is an account linked on instance.
func signedInForgejo(t *testing.T, instance string) *oauth.Forgejo {
	t.Helper()

	return oauth.NewForgejo(t.Context(), "id", "secret", "https://dash.example.com/cb", freshPair(instance))
}
