package dbdsn_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/stretchr/testify/assert"
)

func TestFor_AppendsTheBusyTimeoutWALAndTxLockOptions(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "/data/forge-dashboard.db?_busy_timeout=30000&_journal_mode=WAL&_txlock=immediate", dbdsn.For("/data/forge-dashboard.db"))
}
