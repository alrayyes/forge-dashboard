package api

import (
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestOwedRebuild_IsOwedUntilOneWorks(t *testing.T) {
	t.Parallel()

	var owed owedRebuild
	runs := 0
	failing := errors.New("no")
	rebuild := func(err error) func() error {
		return func() error {
			runs++

			return err
		}
	}

	require.ErrorIs(t, owed.run(true, rebuild(failing)), failing)
	require.NoError(t, owed.run(false, rebuild(nil)))
	assert.Equal(t, 2, runs, "the failed one was owed")
	require.NoError(t, owed.run(false, rebuild(nil)))
	assert.Equal(t, 2, runs, "nothing is owed once one worked")
}
