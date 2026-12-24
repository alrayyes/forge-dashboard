package api_test

import (
	"bytes"
	"errors"
	"log/slog"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// logsOf runs fn with the default logger writing to a buffer and answers what
// was logged. Tests using it are not parallel: the logger is process-wide.
func logsOf(t *testing.T, fn func()) string {
	t.Helper()

	var buf bytes.Buffer

	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})))

	defer slog.SetDefault(prev)

	fn()

	return buf.String()
}

func TestGitHubApp_Secrets_NeverReachTheLogsOrErrorsOfPutDeleteOrApply(t *testing.T) {
	secrets := []string{"ENTERED-CLIENT-SECRET", "ENTERED-PRIVATE-KEY", "ENTERED-WEBHOOK-SECRET"}

	for name, scenario := range map[string]struct {
		verifier *fakeAppVerifier
		runtime  *fakeAppRuntime
		method   string
		body     string
	}{
		"put saved":         {&fakeAppVerifier{identity: enteredIdentity()}, &fakeAppRuntime{}, http.MethodPut, saveBody},
		"put key refused":   {&fakeAppVerifier{err: api.ErrGitHubAppKeyRejected}, &fakeAppRuntime{}, http.MethodPut, saveBody},
		"put unreachable":   {&fakeAppVerifier{err: api.ErrGitHubAppUnreachable}, &fakeAppRuntime{}, http.MethodPut, saveBody},
		"put apply fails":   {&fakeAppVerifier{identity: enteredIdentity()}, &fakeAppRuntime{err: errors.New("switch failed")}, http.MethodPut, saveBody},
		"delete":            {&fakeAppVerifier{}, &fakeAppRuntime{}, http.MethodDelete, ""},
		"delete and failed": {&fakeAppVerifier{}, &fakeAppRuntime{err: errors.New("remove failed")}, http.MethodDelete, ""},
	} {
		t.Run(name, func(t *testing.T) {
			f := newSaveFixture(t, scenario.verifier, scenario.runtime)
			scenario.runtime.store = f.store

			if scenario.method == http.MethodDelete {
				require.NoError(t, f.store.SaveGitHubApp(t.Context(), settingspkg.GitHubApp{
					ID: 222, ClientID: "Iv1.entered", ClientSecret: "ENTERED-CLIENT-SECRET",
					PrivateKeyPEM: "ENTERED-PRIVATE-KEY", WebhookSecret: "ENTERED-WEBHOOK-SECRET", Slug: "entered-app",
				}))
			}

			var answer string

			logs := logsOf(t, func() {
				resp := doJSON(t, scenario.method, f.srv+appURL, scenario.body, f.cookie)
				defer func() { _ = resp.Body.Close() }()

				answer = readAll(t, resp)
			})

			for _, secret := range secrets {
				assert.NotContains(t, logs, secret, "log")
				assert.NotContains(t, answer, secret, "answer")
			}
		})
	}
}
