package api

import (
	"errors"
	"net/http"
)

// WebhookFailure is why GitHub did not take the App's webhook, as a fixed
// category. It is the only part of the failure the log and the browser get: the
// cause behind it can echo the App's private key.
type WebhookFailure string

const (
	// WebhookBadCredentials is GitHub not accepting the key for this App ID (401).
	WebhookBadCredentials WebhookFailure = "bad_credentials"
	// WebhookNotFound is GitHub not finding or not allowing this App (403, 404).
	WebhookNotFound WebhookFailure = "not_found"
	// WebhookUnavailable is GitHub failing or being down (5xx).
	WebhookUnavailable WebhookFailure = "unavailable"
	// WebhookNetwork is the request never getting an answer.
	WebhookNetwork WebhookFailure = "network"
	// WebhookOther is any other answer, or an error with no category.
	WebhookOther WebhookFailure = "other"
)

// HookConfigError is what a GitHubAppCreator answers from SetHookConfig to say
// why. Its message is fixed text.
type HookConfigError struct {
	Reason WebhookFailure
	// StatusClass is "4xx", "5xx" or "none" when GitHub never answered.
	StatusClass string
}

func (e *HookConfigError) Error() string {
	return "github: the webhook could not be set (" + string(e.Reason) + ")"
}

// NewHookConfigError sorts the status GitHub answered into a category; 0 means
// no answer came.
func NewHookConfigError(status int) *HookConfigError {
	switch {
	case status == http.StatusUnauthorized:
		return &HookConfigError{Reason: WebhookBadCredentials, StatusClass: "4xx"}
	case status == http.StatusForbidden || status == http.StatusNotFound:
		return &HookConfigError{Reason: WebhookNotFound, StatusClass: "4xx"}
	case status >= 500:
		return &HookConfigError{Reason: WebhookUnavailable, StatusClass: "5xx"}
	case status == 0:
		return &HookConfigError{Reason: WebhookNetwork, StatusClass: "none"}
	case status >= 400:
		return &HookConfigError{Reason: WebhookOther, StatusClass: "4xx"}
	default:
		return &HookConfigError{Reason: WebhookOther, StatusClass: "none"}
	}
}

// webhookFailureOf reads the category and status class out of err, or "other"
// when it carries none.
func webhookFailureOf(err error) (WebhookFailure, string) {
	if hookErr, ok := errors.AsType[*HookConfigError](err); ok {
		return hookErr.Reason, hookErr.StatusClass
	}

	return WebhookOther, "none"
}

// WebhookFailureOf is webhookFailureOf for callers outside the package.
func WebhookFailureOf(err error) WebhookFailure {
	reason, _ := webhookFailureOf(err)

	return reason
}
