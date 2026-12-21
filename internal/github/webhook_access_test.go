package github_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const accessRepo = `"repository":{"full_name":"demo-lab/portal","default_branch":"main","html_url":"https://github.com/demo-lab/portal"}`

func accessChangeOf(t *testing.T, body string) dashboard.RepoChange {
	t.Helper()
	got, ok := github.WebhookChange([]byte(body))
	require.True(t, ok)

	return got
}

func TestWebhookChange_ADeployKeyAdded_NamesItsTitleAndWhetherItCanWrite(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"created","key":{"id":7,"title":"build-server","read_only":false,"key":"ssh-ed25519 AAAAC3Nza","created_at":"2026-12-21T09:00:00Z"},`+accessRepo+`}`)

	require.NotNil(t, got.Access)
	assert.Equal(t, dashboard.AccessDeployKey, got.Access.Kind)
	assert.Equal(t, "build-server", got.Access.Subject)
	assert.True(t, got.Access.CanWrite)
	assert.Equal(t, "demo-lab/portal", got.Access.Repo)
	assert.Equal(t, "https://github.com/demo-lab/portal/settings/keys", got.Access.URL)
	assert.Equal(t, dashboard.AccessChangeID(dashboard.ForgeGitHub, "demo-lab/portal", dashboard.AccessDeployKey, "7"), got.Access.ID)
	assert.True(t, time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC).Equal(got.Access.At))
	assert.Equal(t, []dashboard.FactKind{dashboard.FactAccessChange}, factKinds(got))
}

func TestWebhookChange_AReadOnlyDeployKey_CannotWrite(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"created","key":{"id":8,"title":"ci","read_only":true},`+accessRepo+`}`)

	require.NotNil(t, got.Access)
	assert.False(t, got.Access.CanWrite)
}

func TestWebhookChange_ADeployKey_NeverCarriesItsKeyMaterialOrFingerprint(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"created","key":{"id":7,"title":"build-server","read_only":false,"key":"ssh-ed25519 SECRETMATERIAL","fingerprint":"SHA256:FPRINT"},`+accessRepo+`}`)

	assert.NotContains(t, fmtOf(got), "SECRETMATERIAL")
	assert.NotContains(t, fmtOf(got), "FPRINT")
}

func TestWebhookChange_ADeployKeyDeleted_NamesTheLineToDrop(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"deleted","key":{"id":7,"title":"build-server","read_only":false},`+accessRepo+`}`)

	assert.Nil(t, got.Access)
	assert.Equal(t, dashboard.AccessChangeID(dashboard.ForgeGitHub, "demo-lab/portal", dashboard.AccessDeployKey, "7"), got.AccessGone)
}

func TestWebhookChange_ACollaboratorAdded_NamesTheAccount(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"added","member":{"login":"demo-friend","id":42},`+accessRepo+`}`)

	require.NotNil(t, got.Access)
	assert.Equal(t, dashboard.AccessCollaborator, got.Access.Kind)
	assert.Equal(t, "demo-friend", got.Access.Subject)
	assert.Equal(t, "https://github.com/demo-lab/portal/settings/access", got.Access.URL)
	assert.Equal(t, dashboard.AccessChangeID(dashboard.ForgeGitHub, "demo-lab/portal", dashboard.AccessCollaborator, "demo-friend"), got.Access.ID)
}

func TestWebhookChange_ACollaboratorRemoved_NamesTheLineToDrop(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"removed","member":{"login":"demo-friend"},`+accessRepo+`}`)

	assert.Nil(t, got.Access)
	assert.Equal(t, dashboard.AccessChangeID(dashboard.ForgeGitHub, "demo-lab/portal", dashboard.AccessCollaborator, "demo-friend"), got.AccessGone)
}

func TestWebhookChange_ACollaboratorEdited_IsNotAnAdd(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"edited","member":{"login":"demo-friend"},"changes":{},`+accessRepo+`}`)

	assert.Nil(t, got.Access)
	assert.Empty(t, got.AccessGone)
	assert.Empty(t, got.Facts)
}

func TestWebhookChange_APrivateRepositoryMadePublic_NamesIt(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"publicized",`+accessRepo+`}`)

	require.NotNil(t, got.Access)
	assert.Equal(t, dashboard.AccessPublic, got.Access.Kind)
	assert.Empty(t, got.Access.Subject)
	assert.Equal(t, "https://github.com/demo-lab/portal/settings", got.Access.URL)
}

func TestWebhookChange_AReposiotryMadePrivateAgain_DropsThePublicLine(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"privatized",`+accessRepo+`}`)

	assert.Equal(t, dashboard.AccessChangeID(dashboard.ForgeGitHub, "demo-lab/portal", dashboard.AccessPublic, ""), got.AccessGone)
}

func factKinds(c dashboard.RepoChange) []dashboard.FactKind {
	var kinds []dashboard.FactKind
	for _, f := range c.Facts {
		kinds = append(kinds, f.Kind)
	}

	return kinds
}
