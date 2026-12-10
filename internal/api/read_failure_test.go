package api

import (
	"context"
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
