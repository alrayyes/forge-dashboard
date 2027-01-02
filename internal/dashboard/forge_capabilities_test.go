package dashboard_test

import (
	"encoding/json"
	"reflect"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCapabilitiesOf_EveryForgeAnswersEveryCapability(t *testing.T) {
	t.Parallel()

	tests := []struct {
		forge dashboard.Forge
		want  dashboard.ForgeCapabilities
	}{
		{dashboard.ForgeGitHub, dashboard.ForgeCapabilities{
			AutoMergeManager:           "forge",
			ChecksViaWebhook:           true,
			RunsViaWebhook:             true,
			DetailsViaWebhook:          true,
			ServesRunningLog:           false,
			ServerLogExcerpts:          false,
			DependabotCommands:         true,
			IssueCloseReasons:          true,
			AdvisorySource:             "dependabot",
			AdvisorySourceLabel:        "Dependabot",
			AdvisoryUnknownNeedsReason: false,
			StatusPageURL:              "https://www.githubstatus.com/",
			RateLimitDocsURL:           "https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api",
			IssueRefSyntax:             "hash_or_gh_prefix",
			PullRequestPathSegment:     "pull",
			Label:                      "GitHub",
			ShortLabel:                 "GH",
			BrandMark:                  new("github"),
			ImageHosts: []string{
				"github.com",
				"user-images.githubusercontent.com",
				"private-user-images.githubusercontent.com",
				"github-production-user-asset-6210df.s3.amazonaws.com",
				"raw.githubusercontent.com",
				"gist.githubusercontent.com",
			},
			AvatarHosts:            []string{"avatars.githubusercontent.com", "repository-images.githubusercontent.com"},
			SignedAttachmentPrefix: "https://github.com/user-attachments/",
			RawFileURL:             "https://raw.githubusercontent.com/",
			RepoFileURL:            "https://github.com/",
			BadgeTone:              "slate",
			RateLimitKind:          "limited",
			NotificationMarks:      false,
			ActionsAllowance:       true,
			Deployments:            true,
			MilestonesViaWebhook:   true,
			BotLoginSuffix:         "[bot]",
			BotProfilePages:        map[string]string{"dependabot": "dependabot", "renovate": "apps/renovate"},
		}},
		{dashboard.ForgeForgejo, dashboard.ForgeCapabilities{
			AutoMergeManager:           "app",
			ChecksViaWebhook:           false,
			ServesRunningLog:           true,
			ServerLogExcerpts:          true,
			DependabotCommands:         false,
			IssueCloseReasons:          false,
			AdvisorySource:             "osv",
			AdvisorySourceLabel:        "OSV",
			AdvisoryUnknownNeedsReason: true,
			StatusPageURL:              "",
			RateLimitDocsURL:           "",
			IssueRefSyntax:             "hash",
			PullRequestPathSegment:     "pulls",
			Label:                      "Forgejo",
			ShortLabel:                 "FJ",
			BadgeTone:                  "orange",
			RateLimitKind:              "unlimited",
			NotificationMarks:          true,
			ActionsAllowance:           false,
			Deployments:                false,
			BrandMark:                  new("forgejo"),
			ImageHosts:                 []string{},
			AvatarHosts:                []string{},
		}},
	}

	for _, tc := range tests {
		t.Run(string(tc.forge), func(t *testing.T) {
			t.Parallel()

			got, ok := dashboard.CapabilitiesOf(tc.forge)
			require.True(t, ok)
			assert.Equal(t, tc.want, got)

			// Every text capability is filled in. The status page, the rate limit
			// docs and the bot suffix may be empty: the forge has no such page,
			// or no bot accounts.
			v := reflect.ValueOf(got)
			for i := range v.NumField() {
				name := v.Type().Field(i).Name
				if v.Field(i).Kind() == reflect.String && name != "StatusPageURL" && name != "RateLimitDocsURL" && name != "SignedAttachmentPrefix" && name != "RawFileURL" && name != "RepoFileURL" && name != "BotLoginSuffix" {
					assert.NotEmpty(t, v.Field(i).String(), name)
				}
			}
		})
	}
}

// A forge with no known mark sends null, not an empty slug, and the rest of
// its capabilities are unchanged. An unknown forge in a response gets the zero
// value, which must read as no mark too.
func TestForgeCapabilities_NoKnownBrandMarkIsNull(t *testing.T) {
	t.Parallel()

	out := dashboard.WithCapabilities([]dashboard.ForgeHealth{{Forge: dashboard.Forge("gitlab")}})
	assert.Nil(t, out[0].Capabilities.BrandMark)

	raw, err := json.Marshal(out[0].Capabilities)
	require.NoError(t, err)

	var fields map[string]any
	require.NoError(t, json.Unmarshal(raw, &fields))
	assert.Contains(t, fields, "brandMark")
	assert.Nil(t, fields["brandMark"])
}

func TestForgeCapabilities_BrandMarkIsASlugInTheJSON(t *testing.T) {
	t.Parallel()

	for forge, want := range map[dashboard.Forge]string{dashboard.ForgeGitHub: "github", dashboard.ForgeForgejo: "forgejo"} {
		caps, ok := dashboard.CapabilitiesOf(forge)
		require.True(t, ok)

		raw, err := json.Marshal(caps)
		require.NoError(t, err)

		var fields map[string]any
		require.NoError(t, json.Unmarshal(raw, &fields))
		assert.Equal(t, want, fields["brandMark"], forge)
	}
}

func TestCapabilitiesOf_UnknownForge(t *testing.T) {
	t.Parallel()

	_, ok := dashboard.CapabilitiesOf(dashboard.Forge("gitea"))
	assert.False(t, ok)
}

func TestWithCapabilities_FillsEachForgeAndLeavesTheInputAlone(t *testing.T) {
	t.Parallel()

	in := []dashboard.ForgeHealth{{Forge: dashboard.ForgeGitHub}, {Forge: dashboard.ForgeForgejo}}
	out := dashboard.WithCapabilities(in)

	assert.Equal(t, "GitHub", out[0].Capabilities.Label)
	assert.Equal(t, "Forgejo", out[1].Capabilities.Label)
	assert.Empty(t, in[0].Capabilities.Label)
}

// The badge tone is the answer the page paints with, so a forge the table has
// no entry for is "unknown", never "none" (which says the forge has no tone).
func TestWithCapabilities_BadgeToneIsKnownPerForgeAndUnknownOtherwise(t *testing.T) {
	t.Parallel()

	out := dashboard.WithCapabilities([]dashboard.ForgeHealth{
		{Forge: dashboard.ForgeGitHub},
		{Forge: dashboard.ForgeForgejo},
		{Forge: dashboard.Forge("gitea")},
	})

	assert.Equal(t, dashboard.BadgeToneSlate, out[0].Capabilities.BadgeTone)
	assert.Equal(t, dashboard.BadgeToneOrange, out[1].Capabilities.BadgeTone)
	assert.Equal(t, dashboard.BadgeToneUnknown, out[2].Capabilities.BadgeTone)
}

// The short label is the abbreviation a tight header uses, so it comes from the
// server per forge. A forge the table has no entry for sends none (empty), and
// the client falls back to its label rather than guessing from the id.
func TestWithCapabilities_ShortLabelIsKnownPerForgeAndEmptyOtherwise(t *testing.T) {
	t.Parallel()

	out := dashboard.WithCapabilities([]dashboard.ForgeHealth{
		{Forge: dashboard.ForgeGitHub},
		{Forge: dashboard.ForgeForgejo},
		{Forge: dashboard.Forge("gitea")},
	})

	assert.Equal(t, "GH", out[0].Capabilities.ShortLabel)
	assert.Equal(t, "FJ", out[1].Capabilities.ShortLabel)
	assert.Empty(t, out[2].Capabilities.ShortLabel)
}

// Whether a forge counts requests is a fact per forge, so the page says "No
// limit" for one that doesn't without testing its name. A forge the table has
// no entry for is "unreported", never "unlimited".
func TestWithCapabilities_RateLimitKindIsKnownPerForgeAndUnreportedOtherwise(t *testing.T) {
	t.Parallel()

	out := dashboard.WithCapabilities([]dashboard.ForgeHealth{
		{Forge: dashboard.ForgeGitHub},
		{Forge: dashboard.ForgeForgejo},
		{Forge: dashboard.Forge("gitea")},
	})

	assert.Equal(t, dashboard.RateLimitKindLimited, out[0].Capabilities.RateLimitKind)
	assert.Equal(t, dashboard.RateLimitKindUnlimited, out[1].Capabilities.RateLimitKind)
	assert.Equal(t, dashboard.RateLimitKindUnreported, out[2].Capabilities.RateLimitKind)
}

// Who manages auto-merge is a fact per forge, so the page words its callout and
// cards from it. A forge the table has no entry for is "unknown", never "forge".
func TestWithCapabilities_AutoMergeManagerIsKnownPerForgeAndUnknownOtherwise(t *testing.T) {
	t.Parallel()

	out := dashboard.WithCapabilities([]dashboard.ForgeHealth{
		{Forge: dashboard.ForgeGitHub},
		{Forge: dashboard.ForgeForgejo},
		{Forge: dashboard.Forge("gitea")},
	})

	assert.Equal(t, dashboard.AutoMergeManagerForge, out[0].Capabilities.AutoMergeManager)
	assert.Equal(t, dashboard.AutoMergeManagerApp, out[1].Capabilities.AutoMergeManager)
	assert.Equal(t, dashboard.AutoMergeManagerUnknown, out[2].Capabilities.AutoMergeManager)
}

// A forge the table has no entry for sends no advisory source name, so a page
// names no source for it and never reads it as having no advisories.
func TestWithCapabilities_AdvisorySourceLabelIsEmptyForAnUnknownForge(t *testing.T) {
	t.Parallel()

	out := dashboard.WithCapabilities([]dashboard.ForgeHealth{{Forge: dashboard.Forge("gitea")}})

	assert.Empty(t, out[0].Capabilities.AdvisorySourceLabel)
	assert.Empty(t, out[0].Capabilities.AdvisorySource)
}

func TestForgeValid_IsTrueOnlyForAForgeWithCapabilities(t *testing.T) {
	t.Parallel()

	assert.True(t, dashboard.ForgeGitHub.Valid())
	assert.True(t, dashboard.ForgeForgejo.Valid())
	assert.False(t, dashboard.Forge("gitlab").Valid())
	assert.False(t, dashboard.Forge("").Valid())
}

func TestForges_ListsEveryKnownForgeInOrder(t *testing.T) {
	t.Parallel()

	assert.Equal(t, []dashboard.Forge{dashboard.ForgeGitHub, dashboard.ForgeForgejo}, dashboard.Forges())
}

// A forge with no fixed hosts takes its images from its own instance, and has
// no signed attachment link: both read as empty, not as GitHub's.
func TestCapabilitiesOf_ForgejoImagesComeFromItsOwnInstance(t *testing.T) {
	t.Parallel()

	got, ok := dashboard.CapabilitiesOf(dashboard.ForgeForgejo)
	require.True(t, ok)
	assert.Empty(t, got.ImageHosts)
	assert.Empty(t, got.AvatarHosts)
	assert.Empty(t, got.SignedAttachmentPrefix)
}

// An unlisted forge says "unknown" on the wire, not an empty string or "forge".
func TestWithCapabilities_UnknownManagerIsOnTheWire(t *testing.T) {
	t.Parallel()

	out := dashboard.WithCapabilities([]dashboard.ForgeHealth{{Forge: dashboard.Forge("gitea")}})
	raw, err := json.Marshal(out[0].Capabilities)
	require.NoError(t, err)

	var fields map[string]any
	require.NoError(t, json.Unmarshal(raw, &fields))
	assert.Equal(t, "unknown", fields["autoMergeManager"])
	assert.NotContains(t, fields, "autoMergeHeldByApp")
}

// The log flags steer the server's own log links. No client reads them, so
// they stay out of the response.
func TestForgeCapabilities_LogFlagsStayOutOfTheJSON(t *testing.T) {
	t.Parallel()

	for _, forge := range []dashboard.Forge{dashboard.ForgeGitHub, dashboard.ForgeForgejo} {
		caps, ok := dashboard.CapabilitiesOf(forge)
		require.True(t, ok)

		raw, err := json.Marshal(caps)
		require.NoError(t, err)

		var fields map[string]any
		require.NoError(t, json.Unmarshal(raw, &fields))
		assert.NotContains(t, fields, "servesRunningLog", forge)
		assert.NotContains(t, fields, "serverLogExcerpts", forge)
	}
}

// The server reads the image rules itself and no client does, so they stay out
// of the response while CapabilitiesOf still returns them.
func TestForgeCapabilities_ImageRulesStayOutOfTheJSONButStayEnforced(t *testing.T) {
	t.Parallel()

	caps, ok := dashboard.CapabilitiesOf(dashboard.ForgeGitHub)
	require.True(t, ok)
	require.NotEmpty(t, caps.ImageHosts)

	raw, err := json.Marshal(caps)
	require.NoError(t, err)

	var fields map[string]any
	require.NoError(t, json.Unmarshal(raw, &fields))
	assert.NotContains(t, fields, "imageHosts")
	assert.NotContains(t, fields, "avatarHosts")
	assert.NotContains(t, fields, "signedAttachmentPrefix")
}
