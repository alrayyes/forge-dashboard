package github_test

import (
	"encoding/json"
	"io/fs"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// recorded is a delivery GitHub sent, cut to the fields that matter here and
// renamed to o/r. Its file is named for the event and action.
func recorded(t *testing.T, name string, edit ...func(body map[string]any)) dashboard.Delivery {
	t.Helper()
	raw, err := fs.ReadFile(os.DirFS("testdata/deliveries"), name+".json")
	require.NoError(t, err)
	if len(edit) > 0 {
		var body map[string]any
		require.NoError(t, json.Unmarshal(raw, &body))
		for _, e := range edit {
			e(body)
		}
		raw, err = json.Marshal(body)
		require.NoError(t, err)
	}
	event, _, _ := strings.Cut(name, ".")

	return delivery(event, string(raw))
}

func unix(t *testing.T, at string) int64 {
	t.Helper()
	parsed, err := time.Parse(time.RFC3339, at)
	require.NoError(t, err)

	return parsed.Unix()
}

func recordedFact(kind dashboard.FactKind) dashboard.Fact {
	return dashboard.Fact{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: "o/r"}
}

func TestReadDelivery_RecordedAlertsRulesAndRepositoryChanges(t *testing.T) {
	t.Parallel()

	alert := func(number int, at string, severity dashboard.AdvisorySeverity) []dashboard.Fact {
		f := recordedFact(dashboard.FactAdvisory)
		f.Number, f.At, f.Severity = number, unix(t, at), severity

		return []dashboard.Fact{f}
	}
	rule := func(branch, at string, upToDate dashboard.UpToDateRule) []dashboard.Fact {
		f := recordedFact(dashboard.FactBranchRule)
		f.Branch, f.Rule, f.At, f.UpToDate = branch, "main", unix(t, at), upToDate

		return []dashboard.Fact{f}
	}
	ruleset := func(at string) []dashboard.Fact {
		f := recordedFact(dashboard.FactBranchRule)
		f.Ruleset, f.At = 1, unix(t, at)

		return []dashboard.Fact{f}
	}
	visibility := func(at string, v dashboard.Visibility) dashboard.Fact {
		f := recordedFact(dashboard.FactVisibility)
		f.At, f.Visibility = unix(t, at), v

		return f
	}

	for name, want := range map[string][]dashboard.Fact{
		"dependabot_alert.created":   alert(1, "2026-12-29T07:23:18Z", dashboard.SeverityHigh),
		"dependabot_alert.reopened":  alert(5, "2026-12-29T07:24:37Z", dashboard.SeverityHigh),
		"dependabot_alert.dismissed": alert(5, "2026-12-29T07:24:31Z", ""),
		"dependabot_alert.fixed":     alert(1, "2026-12-29T07:24:47Z", ""),
		// Checks not enforced yet: strictness says nothing.
		"branch_protection_rule.created": rule("main", "2026-12-29T08:23:25+01:00", ""),
		"branch_protection_rule.edited":  rule("", "2026-12-29T08:23:31+01:00", dashboard.UpToDateRequired),
		"branch_protection_rule.deleted": rule("main", "2026-12-29T08:23:31+01:00", ""),
		// None of the recorded rulesets requires status checks.
		"repository_ruleset.created": ruleset("2026-12-29T08:23:14+01:00"),
		"repository_ruleset.edited":  ruleset("2026-12-29T08:23:18+01:00"),
		"repository_ruleset.deleted": ruleset("2026-12-29T08:23:18+01:00"),
		"repository.privatized":      {visibility("2026-12-29T07:23:45Z", dashboard.VisibilityPrivate)},
		"repository.archived":        {recordedFact(dashboard.FactRepository), recordedFact(dashboard.FactArchived)},
		"repository.unarchived":      {recordedFact(dashboard.FactRepository), recordedFact(dashboard.FactUnarchived)},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := recorded(t, name)

			require.NotNil(t, d.Change)
			assert.Equal(t, want, d.Change.Facts)
		})
	}

	t.Run("repository.publicized", func(t *testing.T) {
		t.Parallel()
		d := recorded(t, "repository.publicized")

		require.NotNil(t, d.Change)
		assert.Contains(t, d.Change.Facts, visibility("2026-12-29T07:23:53Z", dashboard.VisibilityPublic))
	})
}

// strictChecks gives a recorded ruleset the rule none of the recorded ones had,
// in the shape GitHub documents and the rules read decodes.
func strictChecks(strict bool) func(map[string]any) {
	return func(body map[string]any) {
		rs := body["repository_ruleset"].(map[string]any)
		rs["rules"] = append(rs["rules"].([]any), map[string]any{
			"type": "required_status_checks",
			"parameters": map[string]any{
				"strict_required_status_checks_policy": strict,
				"required_status_checks":               []any{map[string]any{"context": "dummy-check"}},
			},
		})
	}
}

func rulesetField(name string, value any) func(map[string]any) {
	return func(body map[string]any) { body["repository_ruleset"].(map[string]any)[name] = value }
}

func covering(include, exclude []string) func(map[string]any) {
	return rulesetField("conditions", map[string]any{"ref_name": map[string]any{"include": include, "exclude": exclude}})
}

// A ruleset delivery carries the whole ruleset, so an active one that asks for
// an up to date branch states it for each branch it names outright. It can't
// state the opposite: classic protection or another ruleset may still ask.
func TestReadDelivery_ARulesetStatesTheBranchesItRequiresUpToDate(t *testing.T) {
	t.Parallel()

	none := []string{}
	for name, tc := range map[string]struct {
		file     string
		edits    []func(map[string]any)
		branches []string
	}{
		"named branches":                  {"edited", []func(map[string]any){strictChecks(true), covering([]string{"refs/heads/main", "refs/heads/release/1.0"}, none)}, []string{"main", "release/1.0"}},
		"the default branch, named twice": {"created", []func(map[string]any){strictChecks(true), covering([]string{"~DEFAULT_BRANCH", "refs/heads/main"}, none)}, []string{"main"}},
		"a pattern":                       {"edited", []func(map[string]any){strictChecks(true)}, nil},
		"every branch":                    {"edited", []func(map[string]any){strictChecks(true), covering([]string{"~ALL"}, none)}, nil},
		"an exclusion":                    {"edited", []func(map[string]any){strictChecks(true), covering([]string{"refs/heads/main"}, []string{"refs/heads/m*"})}, nil},
		"not strict":                      {"edited", []func(map[string]any){strictChecks(false), covering([]string{"refs/heads/main"}, none)}, nil},
		"disabled":                        {"edited", []func(map[string]any){strictChecks(true), covering([]string{"refs/heads/main"}, none), rulesetField("enforcement", "disabled")}, nil},
		"only evaluated":                  {"edited", []func(map[string]any){strictChecks(true), covering([]string{"refs/heads/main"}, none), rulesetField("enforcement", "evaluate")}, nil},
		"deleted":                         {"deleted", []func(map[string]any){strictChecks(true), covering([]string{"refs/heads/main"}, none)}, nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := recorded(t, "repository_ruleset."+tc.file, tc.edits...)

			require.NotNil(t, d.Change)
			require.NotEmpty(t, d.Change.Facts)
			assert.Empty(t, d.Change.Facts[0].Rule, "the ruleset itself names no branch")
			var branches []string
			for _, f := range d.Change.Facts[1:] {
				assert.Equal(t, dashboard.FactBranchRule, f.Kind)
				assert.Equal(t, int64(1), f.Ruleset)
				assert.Equal(t, dashboard.UpToDateRequired, f.UpToDate)
				assert.Equal(t, f.Rule, f.Branch)
				assert.Equal(t, d.Change.Facts[0].At, f.At)
				branches = append(branches, f.Rule)
			}
			assert.Equal(t, tc.branches, branches)
		})
	}
}
