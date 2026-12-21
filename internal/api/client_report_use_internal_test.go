package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestCountsAsUse_ExcludesTheClientReport(t *testing.T) {
	t.Parallel()

	report := httptest.NewRequest(http.MethodPost, clientReportPath, nil)
	other := httptest.NewRequest(http.MethodPost, "/api/v1/settings", nil)

	assert.False(t, countsAsUse(report), "a page's exception report says nothing about a person")
	assert.True(t, countsAsUse(other))
}
