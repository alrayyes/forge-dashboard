package api_test

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
)

// silentVerifier never answers: it returns only when its context ends.
type silentVerifier struct{ asked int }

func (s *silentVerifier) Verify(ctx context.Context, _ int64, _ string) (api.GitHubAppIdentity, error) {
	s.asked++

	<-ctx.Done()

	return api.GitHubAppIdentity{}, fmt.Errorf("no answer: %w", ctx.Err())
}

// fixedClock is a clock the test sets, so no boundary waits on real time.
type fixedClock struct{ at time.Time }

func (c *fixedClock) now() time.Time { return c.at }

func boundsDeps(v api.GitHubAppVerifier) api.Deps { return api.Deps{GitHubAppVerifier: v} }

func TestAppNames_LookupTimeout_IsFiveSeconds(t *testing.T) {
	t.Parallel()

	assert.Equal(t, 5*time.Second, api.NewAppNames(nil).Timeout())
}

func TestAppNames_ALookupThatNeverAnswers_GivesUpAndIsNotRetriedAtOnce(t *testing.T) {
	t.Parallel()

	clock := &fixedClock{at: time.Unix(1_000_000, 0)}
	names := api.NewAppNames(clock.now)
	names.SetTimeout(10 * time.Millisecond)
	verifier := &silentVerifier{}

	got := make(chan string, 1)

	go func() { got <- names.NameOf(t.Context(), boundsDeps(verifier), 111, "key") }()

	select {
	case name := <-got:
		assert.Empty(t, name)
	case <-time.After(10 * time.Second):
		t.Fatal("the lookup never gave up")
	}

	names.NameOf(t.Context(), boundsDeps(verifier), 111, "key")
	assert.Equal(t, 1, verifier.asked, "the give-up is the retry state, not a second wait")
}

// asksAgainAfter reports whether a second read, age after the first, asks
// GitHub again.
func asksAgainAfter(t *testing.T, verifier *namesVerifier, age time.Duration) bool {
	t.Helper()

	clock := &fixedClock{at: time.Unix(1_000_000, 0)}
	names := api.NewAppNames(clock.now)

	names.NameOf(t.Context(), boundsDeps(verifier), 111, "key")

	clock.at = clock.at.Add(age)

	names.NameOf(t.Context(), boundsDeps(verifier), 111, "key")

	return verifier.askedForServerApp() == 2
}

func TestAppNames_AName_IsExpiredAtExactlyTheTTL(t *testing.T) {
	t.Parallel()

	assert.True(t, asksAgainAfter(t, &namesVerifier{names: map[int64]string{111: "A"}}, time.Hour))
}

func TestAppNames_AName_IsKeptOneNanosecondShortOfTheTTL(t *testing.T) {
	t.Parallel()

	assert.False(t, asksAgainAfter(t, &namesVerifier{names: map[int64]string{111: "A"}}, time.Hour-1))
}

func TestAppNames_AFailure_IsExpiredAtExactlyTheRetry(t *testing.T) {
	t.Parallel()

	assert.True(t, asksAgainAfter(t, &namesVerifier{err: errors.New("down")}, time.Minute))
}

func TestAppNames_AFailure_IsKeptOneNanosecondShortOfTheRetry(t *testing.T) {
	t.Parallel()

	assert.False(t, asksAgainAfter(t, &namesVerifier{err: errors.New("down")}, time.Minute-1))
}
