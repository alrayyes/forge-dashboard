package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A protection rule that enforces its required checks states whether it asks
// for a branch up to date with its base, and the name and time it was stated
// at, in no forge's words. An edited rule still states its own name, though
// the fact keeps no branch for it, since what it covered before isn't said.
func TestReadDelivery_AProtectionRuleStatesWhetherItAsksForAnUpToDateBranch(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"default_branch":"main"}`
	rule := func(name, level, strict string) string {
		return `"rule":{"name":"` + name + `","updated_at":"` + when + `","required_status_checks_enforcement_level":"` + level +
			`","strict_required_status_checks_policy":` + strict + `}`
	}
	for name, tc := range map[string]struct {
		action, rule string
		branch, rn   string
		upToDate     dashboard.UpToDateRule
		at           int64
	}{
		"created, strict":        {"created", rule("main", "everyone", "true"), "main", "main", dashboard.UpToDateRequired, whenUnix},
		"created, not strict":    {"created", rule("main", "non_admins", "false"), "main", "main", dashboard.UpToDateNotRequired, whenUnix},
		"edited, strict":         {"edited", rule("main", "everyone", "true"), "", "main", dashboard.UpToDateRequired, whenUnix},
		"checks not enforced":    {"created", rule("main", "off", "true"), "main", "main", "", whenUnix},
		"enforcement not stated": {"created", `"rule":{"name":"main","updated_at":"` + when + `","strict_required_status_checks_policy":true}`, "main", "main", "", whenUnix},
		"strictness not stated": {
			"created", `"rule":{"name":"main","updated_at":"` + when + `","required_status_checks_enforcement_level":"everyone"}`,
			"main", "main", "", whenUnix,
		},
		"deleted": {"deleted", rule("main", "everyone", "true"), "main", "main", "", whenUnix},
		"time that can't be read": {
			"created", `"rule":{"name":"main","updated_at":"soon","required_status_checks_enforcement_level":"everyone","strict_required_status_checks_policy":true}`,
			"main", "main", dashboard.UpToDateRequired, 0,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := delivery("branch_protection_rule", `{"action":"`+tc.action+`",`+tc.rule+`,`+repo+`}`)

			require.NotNil(t, d.Change)
			require.Len(t, d.Change.Facts, 1)
			f := d.Change.Facts[0]
			assert.Equal(t, dashboard.FactBranchRule, f.Kind)
			assert.Equal(t, tc.branch, f.Branch)
			assert.Equal(t, tc.rn, f.Rule)
			assert.Equal(t, tc.upToDate, f.UpToDate)
			assert.Equal(t, tc.at, f.At)
		})
	}
}

// A ruleset states no such thing in its delivery, so it is not compared.
func TestReadDelivery_ARulesetStatesNothingToCompare(t *testing.T) {
	t.Parallel()

	d := delivery("repository_ruleset", `{"action":"edited","repository_ruleset":{"target":"branch"},"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"default_branch":"main"}}`)

	require.NotNil(t, d.Change)
	require.Len(t, d.Change.Facts, 1)
	assert.Empty(t, d.Change.Facts[0].Rule)
	assert.Empty(t, d.Change.Facts[0].UpToDate)
}
