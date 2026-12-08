package github

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgereply"
	"github.com/bradleyfalzon/ghinstallation/v2"
)

// ErrAppKeyInvalid is what Verify answers for a private key that is not a PEM
// key.
var ErrAppKeyInvalid = errors.New("github: the app private key could not be read")

// ErrAppKeyRejected is what Verify answers when GitHub refuses the key as the
// App ID's.
var ErrAppKeyRejected = errors.New("github: the app private key was refused for this App ID")

// ErrAppUnreachable is what Verify answers when GitHub could not be asked or
// answered something unexpected.
var ErrAppUnreachable = errors.New("github: the app could not be checked")

// AppIdentity is what GitHub says about an App.
type AppIdentity struct {
	ID       int64
	ClientID string
	Slug     string
	Name     string
	Owner    string
	// Permissions are the levels the App has been granted, by GitHub's name.
	Permissions map[string]string
}

// AppVerifier asks GitHub who an App is, signing as the App with its key
// (GET /app).
type AppVerifier struct {
	baseURL string
	client  *http.Client
}

// NewAppVerifier returns a verifier for baseURL, GitHub's API when empty.
func NewAppVerifier(baseURL string) *AppVerifier {
	if baseURL == "" {
		baseURL = defaultBaseURL
	}

	return &AppVerifier{baseURL: strings.TrimSuffix(baseURL, "/"), client: &http.Client{Timeout: 15 * time.Second}}
}

// Verify reads the App appID is, with the key as proof. It sends nothing to
// GitHub that changes anything, and the key never leaves this process: only a
// short-lived signed token does.
func (v *AppVerifier) Verify(ctx context.Context, appID int64, privateKeyPEM string) (AppIdentity, error) {
	transport, err := ghinstallation.NewAppsTransport(http.DefaultTransport, appID, []byte(privateKeyPEM))
	if err != nil {
		return AppIdentity{}, ErrAppKeyInvalid
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.baseURL+"/app", nil)
	if err != nil {
		return AppIdentity{}, fmt.Errorf("%w: %w", ErrAppUnreachable, err)
	}

	req.Header.Set("Accept", "application/vnd.github+json")

	resp, err := (&http.Client{Timeout: v.client.Timeout, Transport: forgereply.DrainingTransport(transport)}).Do(req)
	if err != nil {
		return AppIdentity{}, fmt.Errorf("%w: %w", ErrAppUnreachable, err)
	}
	defer func() { _ = resp.Body.Close() }()

	switch {
	case resp.StatusCode == http.StatusUnauthorized:
		return AppIdentity{}, ErrAppKeyRejected
	case resp.StatusCode != http.StatusOK:
		return AppIdentity{}, fmt.Errorf("%w: status %d", ErrAppUnreachable, resp.StatusCode)
	}

	var body struct {
		ID       int64  `json:"id"`
		ClientID string `json:"client_id"`
		Slug     string `json:"slug"`
		Name     string `json:"name"`
		Owner    struct {
			Login string `json:"login"`
		} `json:"owner"`
		Permissions map[string]string `json:"permissions"`
	}

	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		_ = resp.Body.Close() // reads the rest, so the length is the whole of it
		forgereply.Warn(ctx, dashboard.ForgeGitHub, http.MethodGet, "/app", resp, err)

		return AppIdentity{}, fmt.Errorf("%w: %w", ErrAppUnreachable, err)
	}

	return AppIdentity{ID: body.ID, ClientID: body.ClientID, Slug: body.Slug, Name: body.Name, Owner: body.Owner.Login, Permissions: body.Permissions}, nil
}
