package api

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
)

func heldSecrets(s *heldAppStore) *settings.GitHubApp {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.app
}

func TestHeldApp_IsForgottenWhenItsHoldLapses(t *testing.T) {
	t.Parallel()
	s := &heldAppStore{}

	s.add("hold", settings.GitHubApp{ClientSecret: "s"}, time.Now().Add(20*time.Millisecond))

	assert.Eventually(t, func() bool { return heldSecrets(s) == nil }, pollBudget, 5*time.Millisecond)
}

func TestHeldApp_IsForgottenWhenAllAreDropped(t *testing.T) {
	t.Parallel()
	s := &heldAppStore{}
	s.add("hold", settings.GitHubApp{ClientSecret: "s"}, time.Now().Add(time.Hour))

	s.dropAll()

	assert.Nil(t, heldSecrets(s))
}
