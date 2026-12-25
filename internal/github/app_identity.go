package github

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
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
	// OwnerType is GitHub's "User" or "Organization"; empty when unsaid.
	OwnerType string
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
	var body struct {
		ID       int64  `json:"id"`
		ClientID string `json:"client_id"`
		Slug     string `json:"slug"`
		Name     string `json:"name"`
		Owner    struct {
			Login string `json:"login"`
			Type  string `json:"type"`
		} `json:"owner"`
		Permissions map[string]string `json:"permissions"`
	}

	if err := v.get(ctx, appID, privateKeyPEM, "/app", &body); err != nil {
		return AppIdentity{}, err
	}

	return AppIdentity{ID: body.ID, ClientID: body.ClientID, Slug: body.Slug, Name: body.Name, Owner: body.Owner.Login, OwnerType: body.Owner.Type, Permissions: body.Permissions}, nil
}

// InstallationGrant is what GitHub says about one installation of the App.
type InstallationGrant struct {
	// Permissions are the levels the installation has accepted.
	Permissions map[string]string
	// SettingsURL is the installation's own settings page; empty when unsaid.
	SettingsURL string
}

// InstallationPermissions reads what one installation of the App has
// accepted (GET /app/installations/{id}). It can be less than the App was
// granted: GitHub holds a permission the App gained later until an owner of
// the installation accepts it. Like Verify, it only reads.
func (v *AppVerifier) InstallationPermissions(ctx context.Context, appID int64, privateKeyPEM string, installationID int64) (InstallationGrant, error) {
	var body struct {
		HTMLURL     string            `json:"html_url"`
		Permissions map[string]string `json:"permissions"`
	}

	if err := v.get(ctx, appID, privateKeyPEM, "/app/installations/"+strconv.FormatInt(installationID, 10), &body); err != nil {
		return InstallationGrant{}, err
	}

	return InstallationGrant{Permissions: body.Permissions, SettingsURL: body.HTMLURL}, nil
}

// get signs as the App, asks GitHub for path and decodes the answer into out.
func (v *AppVerifier) get(ctx context.Context, appID int64, privateKeyPEM, path string, out any) error {
	transport, err := ghinstallation.NewAppsTransport(http.DefaultTransport, appID, []byte(privateKeyPEM))
	if err != nil {
		return ErrAppKeyInvalid
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.baseURL+path, nil)
	if err != nil {
		return fmt.Errorf("%w: %w", ErrAppUnreachable, err)
	}

	req.Header.Set("Accept", "application/vnd.github+json")

	resp, err := (&http.Client{Timeout: v.client.Timeout, Transport: forgereply.DrainingTransport(transport)}).Do(req)
	if err != nil {
		return fmt.Errorf("%w: %w", ErrAppUnreachable, err)
	}
	defer func() { _ = resp.Body.Close() }()

	switch {
	case resp.StatusCode == http.StatusUnauthorized:
		return ErrAppKeyRejected
	case resp.StatusCode != http.StatusOK:
		return fmt.Errorf("%w: status %d", ErrAppUnreachable, resp.StatusCode)
	}

	if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
		_ = resp.Body.Close() // reads the rest, so the length is the whole of it
		forgereply.Warn(ctx, dashboard.ForgeGitHub, http.MethodGet, path, resp, err)

		return fmt.Errorf("%w: %w", ErrAppUnreachable, err)
	}

	return nil
}
