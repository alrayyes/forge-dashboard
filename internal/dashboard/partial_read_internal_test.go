package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestStaleAutoUpdateChoices_KeepsTheChoiceWhileAnInstallationIsUnread(t *testing.T) {
	t.Parallel()
	snap := Snapshot{Forges: []ForgeHealth{{
		Forge: ForgeGitHub, Reachable: true, FailedInstallations: []FailedInstallation{{InstallationID: 1}},
	}}}

	got := staleAutoUpdateChoices(snap, nil, map[string]bool{"github/o/r#7": true}, nil, nil)

	assert.Empty(t, got)
}
