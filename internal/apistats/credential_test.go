package apistats_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/stretchr/testify/assert"
)

func TestLinkedAccountCredential_IsTheAccountLabelOfTheOAuthLogin(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "public:oauth:octocat", apistats.LinkedAccountCredential("octocat"))
}
