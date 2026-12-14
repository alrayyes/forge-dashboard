package forgejo

import (
	"errors"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A token that could not be renewed fails the next job's read too, and asking
// again for each job would hit the token endpoint every time.
func TestRefusesEveryJob_ATokenThatCouldNotBeRenewed(t *testing.T) {
	t.Parallel()

	for _, kind := range []dashboard.ForgeErrorKind{dashboard.ForgeErrorSigninExpired, dashboard.ForgeErrorUnknown} {
		err := &dashboard.ClientError{Kind: kind, Err: errors.New("x"), TokenNotRenewed: true}

		assert.True(t, refusesEveryJob(err), kind)
	}
}
