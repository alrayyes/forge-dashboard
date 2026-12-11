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

func TestReadFailureMessage_ANotFoundOnAnInstallationNamesItsAccount(t *testing.T) {
	m := github.NewMulti([]github.Member{{ID: 7, Account: "acme", Source: quietSource{}}})

	msg := readFailureMessage(m, "acme", "b", notFound())

	assert.Contains(t, msg, "GET /repos/acme/b/commits: Not Found")
	assert.Contains(t, msg, `the "acme" installation may be missing a permission`)
}

func TestReadFailureMessage_OtherFailuresAreLeftAsTheyAre(t *testing.T) {
	m := github.NewMulti([]github.Member{{ID: 7, Account: "acme", Source: quietSource{}}})
	err := &dashboard.ClientError{Kind: dashboard.ForgeErrorRateLimited, Err: errors.New("slow down")}

	assert.Equal(t, err.Error(), readFailureMessage(m, "acme", "b", err))
}

func TestReadFailureMessage_ASingleSourceHasNoInstallationToName(t *testing.T) {
	assert.Equal(t, notFound().Error(), readFailureMessage(quietSource{}, "acme", "b", notFound()))
}
