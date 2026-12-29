package github

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"time"

	"github.com/bradleyfalzon/ghinstallation/v2"
)

// installationGrant keeps what GitHub grants an installation, as said by the
// answer that mints its token, so knowing it costs no request of its own. It
// sits under the ghinstallation transport, which mints through it.
type installationGrant struct {
	next      http.RoundTripper
	transport *ghinstallation.Transport
	// deployments is the granted Deployments level, nil until GitHub says.
	deployments atomic.Pointer[string]
	// wait bounds the mint a read waits for.
	wait time.Duration
}

// grantWait is how long a read waits to learn what an installation holds.
const grantWait = 5 * time.Second

// RoundTrip implements http.RoundTripper.
func (g *installationGrant) RoundTrip(req *http.Request) (*http.Response, error) {
	resp, err := g.next.RoundTrip(req)
	if err != nil || resp.StatusCode/100 != 2 || !strings.HasSuffix(req.URL.Path, "/access_tokens") {
		return resp, err //nolint:wrapcheck // a RoundTripper passes errors on
	}
	body, err := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if err != nil {
		return nil, fmt.Errorf("github: read installation token: %w", err)
	}
	resp.Body = io.NopCloser(bytes.NewReader(body))
	var token struct {
		Permissions map[string]string `json:"permissions"`
	}
	if json.Unmarshal(body, &token) == nil && len(token.Permissions) > 0 {
		level := token.Permissions["deployments"]
		g.deployments.Store(&level)
	}

	return resp, nil
}

// lacksDeploymentsWrite is true only where GitHub has said what the
// installation holds and Deployments write isn't in it. A nil g, a Client that
// is no installation's, lacks nothing known.
func (g *installationGrant) lacksDeploymentsWrite(ctx context.Context) bool {
	if g == nil {
		return false
	}
	// Mints only when no token is kept, as before the first read.
	ctx, cancel := context.WithTimeout(ctx, g.wait)
	defer cancel()
	_, _ = g.transport.Token(ctx)
	level := g.deployments.Load()

	return level != nil && *level != "write"
}
