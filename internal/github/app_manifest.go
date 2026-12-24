package github

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgereply"
	"github.com/bradleyfalzon/ghinstallation/v2"
)

// maxManifestResponse bounds what Convert reads: the answer holds a PEM and a
// few short fields, well under this.
const maxManifestResponse = 1 << 20

// ErrManifestCodeRejected is what Convert answers when GitHub refuses the
// temporary code: unknown, already used or older than an hour (404 or 422).
var ErrManifestCodeRejected = errors.New("github: the manifest code was refused")

// ErrManifestUnreachable is what Convert and SetHookConfig answer when GitHub
// could not be asked, answered something unexpected, or refused. The cause is
// left out on purpose: a request error names the URL, and the URL holds the code.
var ErrManifestUnreachable = errors.New("github: the app manifest call failed")

// HookConfigError is what SetHookConfig answers when GitHub did not take the
// hook: the status GitHub answered, or 0 when it never answered. It carries
// nothing else on purpose, since a body or a request error can echo the key.
type HookConfigError struct {
	Status int
}

func (e *HookConfigError) Error() string { return ErrManifestUnreachable.Error() }

// Is lets callers keep matching ErrManifestUnreachable.
func (e *HookConfigError) Is(target error) bool { return target == ErrManifestUnreachable }

// CreatedApp is the app GitHub made from a manifest. The three secrets are
// write-only: callers store them and never log or return them.
type CreatedApp struct {
	ID       int64
	ClientID string
	Slug     string
	Name     string
	Owner    string

	ClientSecret  string
	PrivateKeyPEM string
	// WebhookSecret is empty when GitHub made none.
	WebhookSecret string
}

// AppManifests finishes creating an app from a manifest and sets its webhook.
type AppManifests struct {
	baseURL string
	timeout time.Duration
}

// NewAppManifests returns a client for baseURL, GitHub's API when empty.
func NewAppManifests(baseURL string) *AppManifests {
	if baseURL == "" {
		baseURL = defaultBaseURL
	}

	return &AppManifests{baseURL: strings.TrimSuffix(baseURL, "/"), timeout: 15 * time.Second}
}

// Convert exchanges the temporary code GitHub sent back for the app it made
// (POST /app-manifests/{code}/conversions). The call takes no credentials: the
// code is the proof, and it works once.
func (m *AppManifests) Convert(ctx context.Context, code string) (CreatedApp, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, m.baseURL+"/app-manifests/"+url.PathEscape(code)+"/conversions", nil)
	if err != nil {
		return CreatedApp{}, ErrManifestUnreachable
	}

	req.Header.Set("Accept", "application/vnd.github+json")

	resp, err := (&http.Client{Timeout: m.timeout, Transport: forgereply.DrainingTransport(http.DefaultTransport)}).Do(req)
	if err != nil {
		return CreatedApp{}, ErrManifestUnreachable
	}
	defer func() { _ = resp.Body.Close() }()

	switch resp.StatusCode {
	case http.StatusOK, http.StatusCreated:
	case http.StatusNotFound, http.StatusUnprocessableEntity:
		return CreatedApp{}, ErrManifestCodeRejected
	default:
		return CreatedApp{}, ErrManifestUnreachable
	}

	var body struct {
		ID            int64   `json:"id"`
		ClientID      string  `json:"client_id"`
		ClientSecret  string  `json:"client_secret"`
		WebhookSecret *string `json:"webhook_secret"`
		PEM           string  `json:"pem"`
		Slug          string  `json:"slug"`
		Name          string  `json:"name"`
		Owner         struct {
			Login string `json:"login"`
		} `json:"owner"`
	}

	if err := json.NewDecoder(io.LimitReader(resp.Body, maxManifestResponse)).Decode(&body); err != nil {
		_ = resp.Body.Close() // reads the rest, so the length is the whole of it
		// Not the code in the path: it is a credential.
		forgereply.Warn(ctx, dashboard.ForgeGitHub, http.MethodPost, "/app-manifests/{code}/conversions", resp, err)

		return CreatedApp{}, ErrManifestUnreachable
	}

	if body.ID < 1 || body.ClientID == "" || body.ClientSecret == "" || body.PEM == "" {
		return CreatedApp{}, ErrManifestUnreachable
	}

	created := CreatedApp{
		ID: body.ID, ClientID: body.ClientID, Slug: body.Slug, Name: body.Name, Owner: body.Owner.Login,
		ClientSecret: body.ClientSecret, PrivateKeyPEM: body.PEM,
	}
	if body.WebhookSecret != nil {
		created.WebhookSecret = *body.WebhookSecret
	}

	return created, nil
}

// SetHookConfig sets where the app's own webhook is delivered and the secret it
// is signed with (PATCH /app/hook/config), signed as the app. Whether the
// webhook is active is not part of this API.
func (m *AppManifests) SetHookConfig(ctx context.Context, appID int64, privateKeyPEM, hookURL, secret string) error {
	transport, err := ghinstallation.NewAppsTransport(http.DefaultTransport, appID, []byte(privateKeyPEM))
	if err != nil {
		return ErrAppKeyInvalid
	}

	payload, err := json.Marshal(map[string]string{"url": hookURL, "content_type": "json", "secret": secret, "insecure_ssl": "0"})
	if err != nil {
		return fmt.Errorf("github: encode the hook config: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPatch, m.baseURL+"/app/hook/config", bytes.NewReader(payload))
	if err != nil {
		return &HookConfigError{}
	}

	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("Content-Type", "application/json")

	resp, err := (&http.Client{Timeout: m.timeout, Transport: transport}).Do(req)
	if err != nil {
		return &HookConfigError{}
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return &HookConfigError{Status: resp.StatusCode}
	}

	return nil
}
