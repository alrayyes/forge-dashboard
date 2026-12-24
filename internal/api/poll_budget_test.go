package api

import "time"

// pollBudget is the one window every require.Eventually in this package waits
// within. A slow runner stretches the whole suite, and a background refresh or
// a call under parallel -race load can then take many seconds. A satisfied
// poll returns at once, so a generous bound costs a passing run nothing.
const pollBudget = 30 * time.Second

// PollBudget gives the api_test package the same window.
const PollBudget = pollBudget
