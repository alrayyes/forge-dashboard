package api_test

import (
	"net/http"
	"testing"

	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// forgejoChoices is forgejo.choices of the setup facts, which is always there.
func (f *setupFixture) forgejoChoices(t *testing.T) any {
	t.Helper()

	fj := section(t, f.read(t), "forgejo")
	require.Contains(t, fj, "choices")

	return fj["choices"]
}

func (f *setupFixture) ignoreRepo(t *testing.T, forge string) {
	t.Helper()

	require.NoError(t, f.fj.store.IgnoreRepo(t.Context(), forge, "octo-demo/widgets", true, true))
}

func (f *setupFixture) saveForgejoAddress(t *testing.T, address string) {
	t.Helper()

	resp := doJSON(t, http.MethodPut, f.fj.srv.URL+"/api/v1/settings", `{"forgejoUrl":"`+address+`"}`, f.fj.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
}

func choicesOf(instance string) map[string]any {
	return map[string]any{"instanceUrl": instance}
}

func TestSetupGet_WithNoForgejoChoices_ReportsNull(t *testing.T) {
	t.Parallel()

	f := newSetupFixture(t, "forge-board")
	f.linkForgejo(t)
	f.ignoreRepo(t, "github")

	assert.Nil(t, f.forgejoChoices(t))
}

func TestSetupGet_ForgejoChoices_NameTheirInstanceLinkedOrNot(t *testing.T) {
	t.Parallel()

	f := newSetupFixture(t, "forge-board")
	f.linkForgejo(t)
	f.ignoreRepo(t, "forgejo")
	instance := settingspkg.InstanceIdentity(f.fj.forge.server.URL)

	assert.Equal(t, choicesOf(instance), f.forgejoChoices(t), "linked")

	require.NoError(t, f.fj.store.DisconnectForge(t.Context(), "forgejo"))

	assert.Equal(t, choicesOf(instance), f.forgejoChoices(t), "disconnected")
}

func TestSetupGet_ForgejoChoices_AreDeletedBySavingAnotherIdentityOnly(t *testing.T) {
	t.Parallel()

	f := newSetupFixture(t, "forge-board")
	f.saveForgejoAddress(t, "HTTPS://Git.Example.com:443/Forge/")
	f.ignoreRepo(t, "forgejo")

	reported := choicesOf("https://git.example.com/Forge")
	assert.Equal(t, reported, f.forgejoChoices(t))

	f.saveForgejoAddress(t, "https://git.example.com/Forge")
	assert.Equal(t, reported, f.forgejoChoices(t), "the same identity")

	f.saveForgejoAddress(t, "")
	assert.Equal(t, reported, f.forgejoChoices(t), "a cleared address")

	f.saveForgejoAddress(t, "https://git.example.com/forge")
	assert.Nil(t, f.forgejoChoices(t), "another identity")
}

func TestSetupGet_ForgejoChoicesWithNoKnownOwner_AreDeletedByAnyAddress(t *testing.T) {
	t.Parallel()

	f := newSetupFixture(t, "forge-board")
	f.ignoreRepo(t, "forgejo")

	assert.Equal(t, choicesOf(""), f.forgejoChoices(t))

	f.saveForgejoAddress(t, "https://git.example.com")

	assert.Nil(t, f.forgejoChoices(t))
}
