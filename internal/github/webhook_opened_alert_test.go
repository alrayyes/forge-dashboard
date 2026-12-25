package github_test

import (
	"fmt"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func openedAlertBody(action, ref, alert string) []byte {
	return []byte(`{"action":"` + action + `","ref":"` + ref + `","alert":` + alert +
		`,"repository":{"full_name":"o/r","default_branch":"main"}}`)
}

const (
	rawFoundAlert = `{"number":4,"secret_type":"github_personal_access_token","secret_type_display_name":"GitHub PAT","secret":"ghp_value"}`
	rawCodeAlert  = `{"number":3,"rule":{"id":"go/xss","description":"Cross-site scripting"}}`
)

// A newly created alert is marked as opened, by kind and number alone (#8595).
func TestWebhookChange_ACreatedAlertIsMarkedAsOpened(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		ref, alert string
		want       dashboard.OpenedAlert
	}{
		"secret":                 {"", rawFoundAlert, dashboard.OpenedAlert{Kind: dashboard.SecurityAlertSecret, Number: 4}},
		"code on default branch": {"refs/heads/main", rawCodeAlert, dashboard.OpenedAlert{Kind: dashboard.SecurityAlertCodeScanning, Number: 3}},
		"code that names no ref": {"", rawCodeAlert, dashboard.OpenedAlert{Kind: dashboard.SecurityAlertCodeScanning, Number: 3}},
	} {
		got, ok := github.WebhookChange(openedAlertBody("created", tc.ref, tc.alert))

		require.True(t, ok, name)
		require.NotNil(t, got.Opened, name)
		assert.Equal(t, tc.want, *got.Opened, name)
		for _, leak := range []string{"ghp_value", "github_personal", "GitHub PAT", "go/xss", "Cross-site"} {
			assert.NotContains(t, fmt.Sprintf("%+v %+v", got, *got.Opened), leak, name)
		}
	}
}

func TestWebhookChange_OnlyACreatedAlertIsMarkedAsOpened(t *testing.T) {
	t.Parallel()

	for _, action := range []string{"reopened", "resolved", "publicly_leaked", "validated", "assigned"} {
		got, ok := github.WebhookChange(openedAlertBody(action, "", rawFoundAlert))

		require.True(t, ok, action)
		assert.Nil(t, got.Opened, action)
	}
	for _, action := range []string{"reopened", "closed_by_user", "fixed", "appeared_in_branch", "reopened_by_user"} {
		got, ok := github.WebhookChange(openedAlertBody(action, "refs/heads/main", rawCodeAlert))

		require.True(t, ok, action)
		assert.Nil(t, got.Opened, action)
	}
}

// The board lists the default branch's findings, so one raised on a pull
// request's ref is not an alert the owner can see there.
func TestWebhookChange_ACodeScanningAlertOffTheDefaultBranchIsNotOpened(t *testing.T) {
	t.Parallel()

	for _, ref := range []string{"refs/pull/7/merge", "refs/heads/feature"} {
		got, ok := github.WebhookChange(openedAlertBody("created", ref, rawCodeAlert))

		require.True(t, ok, ref)
		assert.Nil(t, got.Opened, ref)
	}
}
