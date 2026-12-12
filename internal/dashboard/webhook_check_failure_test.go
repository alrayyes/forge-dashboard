package dashboard_test

import (
	"context"
	"errors"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func checkRecording(errs map[string]error) (*fakeWebhookCheckerClient, *dashboard.Aggregator, *hookFailures) {
	client := &fakeWebhookCheckerClient{
		repos:         []dashboard.RepoRef{{FullName: "me/a", Owner: "me", Name: "a"}},
		errByFullName: errs,
	}
	got := &hookFailures{}
	src := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 4)

	return client, dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithHookFailureRecorder(got)), got
}

func checkError(kind dashboard.ForgeErrorKind) map[string]error {
	return map[string]error{"me/a": &dashboard.ClientError{Kind: kind, Err: errors.New("token abc")}}
}

func TestHookCheckFailures(t *testing.T) {
	t.Parallel()

	t.Run("a failed check during a refresh is recorded", func(t *testing.T) {
		t.Parallel()
		_, agg, got := checkRecording(checkError(dashboard.ForgeErrorUnauthorized))

		agg.Refresh(t.Context())

		assert.Equal(t, []dashboard.HookFailure{{
			Forge: dashboard.ForgeForgejo, Repo: "me/a", Operation: dashboard.HookVerify,
			Outcome: dashboard.HookRefused, ErrorKind: dashboard.ForgeErrorUnauthorized,
		}}, got.recorded(t))
	})

	t.Run("a repeat is left out and a changed outcome is not", func(t *testing.T) {
		t.Parallel()
		client, agg, got := checkRecording(checkError(dashboard.ForgeErrorUnreachable))

		agg.Refresh(t.Context())
		agg.Refresh(t.Context())
		client.errByFullName = checkError(dashboard.ForgeErrorUnauthorized)
		agg.Refresh(t.Context())

		assert.Equal(t, []dashboard.HookOutcome{dashboard.HookUnavailable, dashboard.HookRefused}, outcomes(got.recorded(t)))
	})

	t.Run("a success makes the next failure news again", func(t *testing.T) {
		t.Parallel()
		client, agg, got := checkRecording(checkError(dashboard.ForgeErrorUnreachable))

		agg.Refresh(t.Context())
		client.errByFullName = nil
		agg.Refresh(t.Context())
		client.errByFullName = checkError(dashboard.ForgeErrorUnreachable)
		agg.Refresh(t.Context())

		assert.Len(t, got.recorded(t), 2)
	})

	t.Run("a call cut off records nothing", func(t *testing.T) {
		t.Parallel()
		_, agg, got := checkRecording(map[string]error{"me/a": context.Canceled})

		agg.Refresh(t.Context())

		assert.Empty(t, got.recorded(t))
	})
}
