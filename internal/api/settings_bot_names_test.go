package api_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSettingsPut_BotNeutralNamesSaveAndReadUnderBothNames(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	status, body := putSettings(t, srv.URL, `{"botRebaseLabel":"redo","botAuthors":[" renovator ","Renovator"]}`, cookie)

	require.Equal(t, http.StatusOK, status)
	for _, content := range []map[string]any{body, summaryOf(t, srv.URL, cookie)} {
		assert.Equal(t, "redo", content["botRebaseLabel"])
		assert.Equal(t, "redo", content["renovateRebaseLabel"])
		assert.Equal(t, []any{"renovator"}, content["botAuthors"])
		assert.Equal(t, []any{"renovator"}, content["renovateAuthors"])
	}
}

func TestSettingsPut_OldNamesShowUnderTheBotNeutralOnesToo(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	status, body := putSettings(t, srv.URL, `{"renovateRebaseLabel":"redo","renovateAuthors":["renovator"]}`, cookie)

	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "redo", body["botRebaseLabel"])
	assert.Equal(t, []any{"renovator"}, body["botAuthors"])
}

func TestSettingsPut_EmptyBotNeutralValuesClear(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL, `{"botRebaseLabel":"redo","botAuthors":["renovator"]}`, cookie)
	require.Equal(t, http.StatusOK, status)

	status, body := putSettings(t, srv.URL, `{"botRebaseLabel":"","botAuthors":[]}`, cookie)

	require.Equal(t, http.StatusOK, status)
	assert.Empty(t, body["renovateRebaseLabel"])
	assert.Equal(t, []any{}, body["renovateAuthors"])
}

func TestSettingsPut_BothNamesThatAgreeAreAccepted(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	status, body := putSettings(t, srv.URL,
		`{"botRebaseLabel":"redo","renovateRebaseLabel":"redo","botAuthors":["a"],"renovateAuthors":[" a "]}`, cookie)

	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "redo", body["botRebaseLabel"])
}

func TestSettingsPut_RefusesBadBotNeutralValuesAndSavesNothing(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct{ body, field string }{
		"labels that differ":  {`{"botRebaseLabel":"a","renovateRebaseLabel":"b"}`, "botRebaseLabel"},
		"authors that differ": {`{"botAuthors":["a"],"renovateAuthors":["b"]}`, "botAuthors"},
		"label too long":      {`{"botRebaseLabel":"` + strings.Repeat("a", 101) + `"}`, "botRebaseLabel"},
		"two logins in one":   {`{"botAuthors":["a,b"]}`, "botAuthors"},
		"too many logins":     {`{"botAuthors":[` + strings.Repeat(`"a",`, 20) + `"a"]}`, "botAuthors"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			srv := newTestServer(t)
			cookie, _, _ := registerViaRealCeremony(t, srv)

			status, body := putSettings(t, srv.URL, tc.body, cookie)

			assert.Equal(t, http.StatusBadRequest, status)
			assert.Equal(t, tc.field, body["field"])
			assert.Contains(t, body["error"], tc.field)
			assert.Empty(t, getSettings(t, srv.URL, cookie).RenovateRebaseLabel)
		})
	}
}

func summaryOf(t *testing.T, srvURL string, cookie *http.Cookie) map[string]any {
	t.Helper()

	return settingsContent(t, callSettingsTool(t, srvURL, cookie))
}
