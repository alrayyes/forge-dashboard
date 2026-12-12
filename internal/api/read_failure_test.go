package api

import (
	"context"
	"errors"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
)

type quietSource struct{}

func (quietSource) Fetch(context.Context) dashboard.Result { return dashboard.Result{} }
func (quietSource) Forge() dashboard.Forge                 { return dashboard.ForgeGitHub }

func TestReadFailureAttrs_NamesTheInstallationOfAMulti(t *testing.T) {
	m := github.NewMulti([]github.Member{{ID: 7, Account: "acme", Source: quietSource{}}})

	assert.Equal(t, []any{"installation", int64(7), "account", "acme", "routed", false}, readFailureAttrs(m, "acme", "b"))
}

func TestReadFailureAttrs_AddsNothingForASingleSource(t *testing.T) {
	assert.Nil(t, readFailureAttrs(quietSource{}, "acme", "b"))
}

func notFound() error {
	return &dashboard.ClientError{Kind: dashboard.ForgeErrorNotFound, Err: errors.New("GET /repos/acme/b/commits: Not Found")}
}

func TestExplainReadFailure_LeavesOtherFailuresAsTheyAre(t *testing.T) {
	m := github.NewMulti([]github.Member{{ID: 7, Account: "acme", Source: quietSource{}}})
	err := &dashboard.ClientError{Kind: dashboard.ForgeErrorRateLimited, Err: errors.New("slow down")}

	msg, code := explainReadFailure(t.Context(), Deps{}, m, "acme", "b", err)

	assert.Equal(t, err.Error(), msg)
	assert.Empty(t, code)
}

// Not Found before any fetch reported the repo says nothing about an
// installation: none is known to list it.
func TestExplainReadFailure_AnUnlearnedRouteAddsNothing(t *testing.T) {
	m := github.NewMulti([]github.Member{{ID: 7, Account: "acme", Source: quietSource{}}})

	msg, code := explainReadFailure(t.Context(), Deps{}, m, "acme", "b", notFound())

	assert.Equal(t, notFound().Error(), msg)
	assert.Empty(t, code)
}

func TestExplainReadFailure_ASingleSourceHasNoInstallationToName(t *testing.T) {
	msg, code := explainReadFailure(t.Context(), Deps{}, quietSource{}, "acme", "b", notFound())

	assert.Equal(t, notFound().Error(), msg)
	assert.Empty(t, code)
}
