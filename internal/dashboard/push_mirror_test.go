package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestMirrorHost_KeepsOnlyTheHost(t *testing.T) {
	t.Parallel()

	for address, want := range map[string]string{
		"https://mirror.example.net/demo-lab/infra.git":           "mirror.example.net",
		"https://user:hunter2@mirror.example.net:8443/demo/infra": "mirror.example.net",
		"ssh://git@mirror.example.net/demo/infra.git":             "mirror.example.net",
		"git@mirror.example.net:demo/infra.git":                   "mirror.example.net",
		"https://token-abc123@mirror.example.net/demo/infra":      "mirror.example.net",
		"":                                 "",
		"not an address":                   "",
		"https://user:hunter2@/demo/infra": "",
		"https://user:p%40ss@MIRROR.example.net/demo/infra.git/": "mirror.example.net",
	} {
		got := dashboard.MirrorHost(address)

		assert.Equal(t, want, got, address)
		assert.NotContains(t, got, "hunter2")
		assert.NotContains(t, got, "abc123")
	}
}

func TestMirrorError_SaysOnlyWhatItKnowsHowToSay(t *testing.T) {
	t.Parallel()

	for raw, want := range map[string]string{
		"fatal: Authentication failed for 'https://user:hunter2@mirror.example.net/demo/infra.git/'":              "Authentication failed.",
		"remote: Invalid username or password.\nfatal: bad":                                                       "Authentication failed.",
		"git@mirror.example.net: Permission denied (publickey).":                                                  "Permission denied.",
		"fatal: unable to access 'https://mirror.example.net/x.git/': Could not resolve host: mirror.example.net": "The host couldn't be found.",
		"dial tcp 10.0.0.1:443: connect: connection refused":                                                      "The connection was refused.",
		"context deadline exceeded (Client.Timeout exceeded) i/o timeout":                                         "The connection timed out.",
		"! [remote rejected] main -> main (protected branch hook declined)":                                       "The remote rejected the push.",
		"remote: Repository not found.":                                                                           "The remote repository wasn't found.",
		"x509: certificate signed by unknown authority":                                                           "The host's certificate wasn't accepted.",
	} {
		got := dashboard.MirrorError(raw)

		assert.Equal(t, want, got, raw)
		assert.NotContains(t, got, "hunter2")
	}
}

func TestMirrorError_APortOrPathWith401InItIsNotAnAuthenticationFailure(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "The connection was refused.", dashboard.MirrorError("dial tcp 10.0.0.1:4010: connect: connection refused"))
	assert.Equal(t, "The remote repository wasn't found.", dashboard.MirrorError("remote: Repository not found at /repos/4012/x.git"))
	assert.Equal(t, "Authentication failed.", dashboard.MirrorError("The requested URL returned error: 401 Unauthorized"))
	assert.Equal(t, "Authentication failed.", dashboard.MirrorError("unexpected status code: 401"))
}

func TestMirrorError_AnythingElseIsLeftUnsaid(t *testing.T) {
	t.Parallel()

	assert.Empty(t, dashboard.MirrorError(""))
	assert.Empty(t, dashboard.MirrorError("fatal: something odd with secret hunter2"))
}
