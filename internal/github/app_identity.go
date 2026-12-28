package github

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgereply"
	"github.com/bradleyfalzon/ghinstallation/v2"
	jwt "github.com/golang-jwt/jwt/v4"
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

var errUnexpectedClaims = errors.New("github: unexpected claims to sign")

// ErrAppNotFound is a 404: GitHub knows no such App. Verify answers it wrapped
// with ErrAppUnreachable, and VerifyClientID reads it as a refusal.
var ErrAppNotFound = errors.New("status 404")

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
	transport, err := appTransport(appID, privateKeyPEM)
	if err != nil {
		return AppIdentity{}, err
	}

	return v.identity(ctx, transport)
}

// VerifyClientID is Verify for an App known only by its client ID, which GitHub
// accepts as the token's issuer. The answer says what the App ID is. GitHub
// does not say whether an unknown issuer or a wrong key was the trouble, so
// both are ErrAppKeyRejected.
func (v *AppVerifier) VerifyClientID(ctx context.Context, clientID, privateKeyPEM string) (AppIdentity, error) {
	key, err := jwt.ParseRSAPrivateKeyFromPEM([]byte(privateKeyPEM))
	if err != nil {
		return AppIdentity{}, ErrAppKeyInvalid
	}

	signer := clientIDSigner{clientID: clientID, inner: ghinstallation.NewRSASigner(jwt.SigningMethodRS256, key)}

	transport, err := ghinstallation.NewAppsTransportWithOptions(http.DefaultTransport, 0, ghinstallation.WithSigner(signer))
	if err != nil {
		return AppIdentity{}, fmt.Errorf("%w: %w", ErrAppUnreachable, err)
	}

	got, err := v.identity(ctx, transport)

	switch {
	case errors.Is(err, ErrAppNotFound):
		return AppIdentity{}, ErrAppKeyRejected
	case err == nil && got.ID < 1:
		return AppIdentity{}, fmt.Errorf("%w: the answer has no App ID", ErrAppUnreachable)
	}

	return got, err
}

// clientIDSigner signs ghinstallation's claims with the client ID as issuer in
// place of the numeric App ID, the only one it writes itself.
type clientIDSigner struct {
	clientID string
	inner    ghinstallation.Signer
}

func (s clientIDSigner) Sign(claims jwt.Claims) (string, error) {
	registered, ok := claims.(*jwt.RegisteredClaims)
	if !ok {
		return "", errUnexpectedClaims
	}

	registered.Issuer = s.clientID

	return s.inner.Sign(registered) //nolint:wrapcheck // ghinstallation wraps it
}

func appTransport(appID int64, privateKeyPEM string) (http.RoundTripper, error) {
	transport, err := ghinstallation.NewAppsTransport(http.DefaultTransport, appID, []byte(privateKeyPEM))
	if err != nil {
		return nil, ErrAppKeyInvalid
	}

	return transport, nil
}

// identity reads GET /app over a transport that signs as the App.
func (v *AppVerifier) identity(ctx context.Context, transport http.RoundTripper) (AppIdentity, error) {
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

	if err := v.get(ctx, transport, "/app", &body); err != nil {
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
	// AccountType is GitHub's "User" or "Organization"; empty when unsaid.
	AccountType string
}

// InstallationPermissions reads what one installation of the App has
// accepted (GET /app/installations/{id}). It can be less than the App was
// granted: GitHub holds a permission the App gained later until an owner of
// the installation accepts it. Like Verify, it only reads.
func (v *AppVerifier) InstallationPermissions(ctx context.Context, appID int64, privateKeyPEM string, installationID int64) (InstallationGrant, error) {
	var body struct {
		HTMLURL     string            `json:"html_url"`
		Permissions map[string]string `json:"permissions"`
		Account     struct {
			Type string `json:"type"`
		} `json:"account"`
	}

	transport, err := appTransport(appID, privateKeyPEM)
	if err != nil {
		return InstallationGrant{}, err
	}

	if err := v.get(ctx, transport, "/app/installations/"+strconv.FormatInt(installationID, 10), &body); err != nil {
		return InstallationGrant{}, err
	}

	return InstallationGrant{Permissions: body.Permissions, SettingsURL: body.HTMLURL, AccountType: body.Account.Type}, nil
}

// AccountType reads GitHub's "User" or "Organization" for a login. The page is
// public, so nothing signs it: it answers when no App can.
func (v *AppVerifier) AccountType(ctx context.Context, login string) (string, error) {
	var body struct {
		Type string `json:"type"`
	}

	if err := v.get(ctx, http.DefaultTransport, "/users/"+url.PathEscape(login), &body); err != nil {
		return "", err
	}

	return body.Type, nil
}

// get asks GitHub for path over transport, which signs as the App if it signs at all, and decodes
// the answer into out.
func (v *AppVerifier) get(ctx context.Context, transport http.RoundTripper, path string, out any) error {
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
	case resp.StatusCode == http.StatusNotFound:
		return fmt.Errorf("%w: %w", ErrAppUnreachable, ErrAppNotFound)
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
