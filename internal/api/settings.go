package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// SettingsResponse matches components.schemas.SettingsResponse in
// api/openapi.yaml. Tokens are never sent back to the browser once
// saved — *Set reports whether one is on file, not what it is.
type SettingsResponse struct {
	GitHubUsername string `json:"githubUsername"`
	GitHubTokenSet bool   `json:"githubTokenSet"`
	// GitHubAppInstallationID and GitHubAppConfigured (#620) — see their
	// SettingsResponse doc comments in api/openapi.yaml for the full
	// precedence/validation story.
	GitHubAppInstallationID int64  `json:"githubAppInstallationId"`
	GitHubAppConfigured     bool   `json:"githubAppConfigured"`
	ForgejoURL              string `json:"forgejoUrl"`
	ForgejoUsername         string `json:"forgejoUsername"`
	ForgejoTokenSet         bool   `json:"forgejoTokenSet"`
	// ForgejoOAuthConfigured and ForgejoOAuthConnected (#3951) say whether this
	// server has an OAuth client, and whether an account is linked with it.
	// Never the tokens themselves.
	ForgejoOAuthConfigured bool `json:"forgejoOAuthConfigured"`
	ForgejoOAuthConnected  bool `json:"forgejoOAuthConnected"`
	// ForgejoOAuthNeedsSignIn (#5075) is true when the linked account's refresh
	// token was rejected, so only signing in again revives it. Absent otherwise,
	// and never set by a forge that was merely unreachable.
	ForgejoOAuthNeedsSignIn bool `json:"forgejoOAuthNeedsSignIn,omitempty"`

	// GitHubOAuthConfigured and GitHubOAuthConnected (#3951) are the same two
	// facts for the GitHub App's user sign-in. Never the tokens themselves.
	GitHubOAuthConfigured bool `json:"githubOAuthConfigured"`
	GitHubOAuthConnected  bool `json:"githubOAuthConnected"`
	// GitHubOAuthNeedsSignIn is ForgejoOAuthNeedsSignIn for GitHub.
	GitHubOAuthNeedsSignIn bool `json:"githubOAuthNeedsSignIn,omitempty"`
	// ForgejoSignInEnabled and GitHubSignInEnabled (#6648) say the owner allowed
	// that forge's linked account to sign in to the dashboard. Absent when off.
	ForgejoSignInEnabled bool `json:"forgejoSignInEnabled,omitempty"`
	GitHubSignInEnabled  bool `json:"githubSignInEnabled,omitempty"`
	// GitHubLogin is the linked account's login, "" when none is linked or
	// GitHub can't be asked. Never a token.
	GitHubLogin string `json:"githubLogin"`
	// RenovateRebaseLabel — see settings.Credentials' own doc comment;
	// round-trips as a plain value, unlike the forge tokens above, since
	// it isn't a secret.
	RenovateRebaseLabel string `json:"renovateRebaseLabel"`
	// RenovateAuthors — see settings.Credentials' own doc comment. Always a
	// list on the wire, never null.
	RenovateAuthors []string `json:"renovateAuthors"`
	// BotRebaseLabel and BotAuthors are the two above under names that don't
	// say which bot. Both pairs are sent while clients move over.
	BotRebaseLabel string   `json:"botRebaseLabel"`
	BotAuthors     []string `json:"botAuthors"`
	// HideDependencyDashboard and IgnoredTitles (#1630) — see
	// settings.Credentials' own doc comments. IgnoredTitles is always a list
	// on the wire, never null.
	HideDependencyDashboard bool     `json:"hideDependencyDashboard"`
	IgnoredTitles           []string `json:"ignoredTitles"`
	// IgnoredTitleCounts (#1677) is, per entry of IgnoredTitles and in the
	// same order, how many of the viewer's open issues that pattern matches on
	// its own; nil (null on the wire) while that is unknown. Always a list.
	IgnoredTitleCounts []*int `json:"ignoredTitleCounts"`
	// ForgejoSkippedAvatarHosts (#3683) are the other hosts a Forgejo avatar
	// was refused for lately, lowercase and sorted. Always a list, empty when
	// nothing is skipped. The page decides what to say about it.
	ForgejoSkippedAvatarHosts []string `json:"forgejoSkippedAvatarHosts"`
	// Theme — see settings.Credentials' own doc comment. Round-tripped
	// here too so the Settings page's own save confirms what it just set,
	// even though the lightweight GET /api/v1/settings/theme below is what
	// every other page actually polls on load.
	Theme string `json:"theme"`
	// Timezone — see settings.Credentials' own doc comment. Round-tripped
	// here so the Settings page shows what is saved; every other page reads
	// the lightweight GET /api/v1/settings/timezone.
	Timezone string `json:"timezone"`
}

func settingsResponseOf(c settings.Credentials, githubAppConfigured bool, titleCounts []*int) SettingsResponse {
	return SettingsResponse{
		GitHubUsername:            c.GitHubUsername,
		GitHubTokenSet:            c.GitHubToken != "",
		GitHubAppInstallationID:   c.GitHubAppInstallationID,
		GitHubAppConfigured:       githubAppConfigured,
		ForgejoURL:                publicForgejoURL(c.ForgejoURL),
		ForgejoUsername:           c.ForgejoUsername,
		ForgejoTokenSet:           c.ForgejoToken != "",
		RenovateRebaseLabel:       c.RenovateRebaseLabel,
		RenovateAuthors:           append([]string{}, c.RenovateAuthors...),
		BotRebaseLabel:            c.RenovateRebaseLabel,
		BotAuthors:                append([]string{}, c.RenovateAuthors...),
		HideDependencyDashboard:   c.HideDependencyDashboard,
		IgnoredTitles:             append([]string{}, c.IgnoredTitles...),
		IgnoredTitleCounts:        titleCounts,
		ForgejoSkippedAvatarHosts: []string{},
		Theme:                     c.Theme,
		Timezone:                  c.Timezone,
	}
}

// ThemeResponse matches components.schemas.ThemeResponse. Every page needs
// this on load, and none of them should trigger EnsureWebhookCredentials
// just to read one field — the same reasoning that gave Theme its own
// dedicated GET rather than folding it into handleSettingsGet.
type ThemeResponse struct {
	Theme string `json:"theme"`
}

func handleThemeGet(store *settings.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		creds, err := store.Get(r.Context())
		if err != nil && !errors.Is(err, settings.ErrNotFound) {
			writeJSON(w, http.StatusInternalServerError, errorBody("could not load settings"))

			return
		}
		// ErrNotFound leaves creds at its zero value — Theme "" (system),
		// the same default a user who has saved settings but never
		// touched this control gets from settings.Store.Get itself.

		writeJSON(w, http.StatusOK, ThemeResponse{Theme: creds.Theme})
	}
}

// themePutRequest matches components.schemas.ThemeRequest.
type themePutRequest struct {
	Theme string `json:"theme"`
}

// handleThemePut is Settings' own dedicated, instant save for the Theme
// control (#352) — deliberately not routed through the main
// PUT /api/v1/settings, which takes no theme. Picking a theme should apply
// immediately, the same "set once and forget" convention the ticket's own
// research cites, not wait on the rest of the form's own Save button.
func handleThemePut(store *settings.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req themePutRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

			return
		}
		if req.Theme != "" && req.Theme != "light" && req.Theme != "dark" {
			writeJSON(w, http.StatusBadRequest, errorBody(`theme must be "", "light", or "dark"`))

			return
		}

		if err := store.SetTheme(r.Context(), req.Theme); err != nil {
			writeJSON(w, http.StatusInternalServerError, errorBody("could not save theme"))

			return
		}

		writeJSON(w, http.StatusOK, ThemeResponse(req))
	}
}

func handleSettingsGet(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		creds, err := deps.SettingsStore.Get(r.Context())
		if err != nil && !errors.Is(err, settings.ErrNotFound) {
			writeJSON(w, http.StatusInternalServerError, errorBody("could not load settings"))

			return
		}

		// Every visit to Settings is a webhook credentials' first chance
		// to exist — a user who never saved GitHub/Forgejo settings at
		// all still needs a webhook URL to paste into their forge.
		creds.WebhookToken, creds.WebhookSecret, err = deps.SettingsStore.EnsureWebhookCredentials(r.Context())
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, errorBody("could not load webhook credentials"))

			return
		}

		counts := ignoredTitleCounts(r.Context(), deps, creds.IgnoredTitles, deps.Service.Get())
		resp := settingsResponseOf(creds, deps.githubAppInUse().Configured, counts)
		resp.ForgejoSkippedAvatarHosts = skippedAvatarHosts(deps, creds.ForgejoURL)
		if !addOAuthStatus(r.Context(), w, deps, &resp) {
			return
		}
		writeJSON(w, http.StatusOK, resp)
	}
}

// handleSettingsSummaryGet answers GET /api/v1/settings/summary: the same body as
// the get_settings MCP tool. Unlike handleSettingsGet it never provisions
// webhook credentials and never returns them.
func handleSettingsSummaryGet(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		summary, err := resolveSettingsSummary(r.Context(), deps)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, errorBody(err.Error()))

			return
		}

		writeJSON(w, http.StatusOK, summary)
	}
}

// settingsPutRequest matches components.schemas.SettingsRequest. A save changes
// only what it sends: an omitted field (nil here) keeps what is saved, and an
// empty value clears it. A blank token is the exception and keeps the saved one,
// since the browser is never shown what's already saved.
type settingsPutRequest struct {
	GitHubToken    string  `json:"githubToken"`
	GitHubUsername *string `json:"githubUsername"`
	// GitHubAppInstallationID (#620) and PreviousGitHubAppInstallationID are
	// the installation ID the client sends and the one it last saw saved. Only
	// a sent ID that differs from the previous one changes anything: see
	// settings.InstallationChange.
	GitHubAppInstallationID         *int64   `json:"githubAppInstallationId"`
	PreviousGitHubAppInstallationID int64    `json:"previousGithubAppInstallationId"`
	ForgejoURL                      *string  `json:"forgejoUrl"`
	ForgejoToken                    string   `json:"forgejoToken"`
	ForgejoUsername                 *string  `json:"forgejoUsername"`
	RenovateRebaseLabel             *string  `json:"renovateRebaseLabel"`
	RenovateAuthors                 []string `json:"renovateAuthors"`
	BotRebaseLabel                  *string  `json:"botRebaseLabel"`
	BotAuthors                      []string `json:"botAuthors"`
	HideDependencyDashboard         *bool    `json:"hideDependencyDashboard"`
	IgnoredTitles                   []string `json:"ignoredTitles"`
}

// installationChange is what req asks of the saved installations. With no ID
// sent there is nothing to change.
func (req settingsPutRequest) installationChange() settings.InstallationChange {
	previous := req.PreviousGitHubAppInstallationID

	return settings.InstallationChange{Previous: previous, Next: valueOr(req.GitHubAppInstallationID, previous)}
}

// valueOr is *sent, or saved when nothing was sent.
func valueOr[T any](sent *T, saved T) T {
	if sent == nil {
		return saved
	}

	return *sent
}

// cleanTitlePatterns trims the patterns, drops blanks and repeats (ignoring
// case), and answers whether the list is acceptable: at most
// maxIgnoredTitles entries, each at most maxIgnoredTitleLen characters and
// valid Go RE2 syntax. A rejection names the entry by its 1-based place in the
// list as sent, and says why in plain words (#1630).
func cleanTitlePatterns(w http.ResponseWriter, patterns []string) ([]string, bool) {
	reject := func(msg string) ([]string, bool) {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("ignoredTitles", msg))

		return nil, false
	}
	if len(patterns) > maxIgnoredTitles {
		return reject(fmt.Sprintf("ignoredTitles lists more than %d entries", maxIgnoredTitles))
	}

	if patterns == nil {
		return nil, true
	}

	out := []string{}
	seen := map[string]struct{}{}
	for i, p := range patterns {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if utf8.RuneCountInString(p) > maxIgnoredTitleLen {
			return reject(fmt.Sprintf("ignoredTitles entry %d is longer than %d characters", i+1, maxIgnoredTitleLen))
		}
		if _, err := dashboard.CompileTitlePatterns([]string{p}); err != nil {
			return reject(fmt.Sprintf("ignoredTitles entry %d (%q): %s", i+1, p, err))
		}
		if _, dup := seen[strings.ToLower(p)]; dup {
			continue
		}
		seen[strings.ToLower(p)] = struct{}{}
		out = append(out, p)
	}

	return out, true
}

// cleanLogins trims the logins, drops blanks and repeats (a forge login isn't
// case sensitive), and answers whether the list is acceptable. A login holds
// no comma, which is what the store joins on. A nil list stays nil and any
// other comes back non-nil: mergeSettings tells omitted from empty by that.
// field is the name the list was sent under.
func cleanLogins(w http.ResponseWriter, field string, logins []string) ([]string, bool) {
	if len(logins) > maxRenovateAuthors {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody(field, field+" lists too many logins"))

		return nil, false
	}

	if logins == nil {
		return nil, true
	}

	out := []string{}
	seen := map[string]struct{}{}
	for _, l := range logins {
		l = strings.TrimSpace(l)
		if l == "" {
			continue
		}
		if strings.Contains(l, ",") || utf8.RuneCountInString(l) > maxUsernameLen {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody(field, field+" holds one login per entry"))

			return nil, false
		}
		if _, dup := seen[strings.ToLower(l)]; dup {
			continue
		}
		seen[strings.ToLower(l)] = struct{}{}
		out = append(out, l)
	}

	return out, true
}

// validForgejoURL answers 400 itself when raw isn't a plain http(s) base URL:
// one with a username, password, query string or fragment could carry a
// credential, and the settings endpoints echo this field back. Blank is fine
// (it clears the setting). The message never quotes the URL, since a rejected
// one is exactly the kind that holds a secret.
func validForgejoURL(w http.ResponseWriter, raw string) bool {
	if raw == "" {
		return true
	}
	if msg := forgejoURLProblem("forgejoUrl", raw); msg != "" {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("forgejoUrl", msg))

		return false
	}

	return true
}

// forgejoURLProblem says why raw can't be a Forgejo base URL, naming the field
// it came in under, or returns "" when it can. See validForgejoURL.
func forgejoURLProblem(field, raw string) string {
	u, err := url.Parse(raw)
	switch {
	case err != nil:
		return field + " is not a valid URL"
	case (u.Scheme != "http" && u.Scheme != "https") || u.Host == "":
		return field + " must be an http:// or https:// address with a host"
	case u.User != nil:
		return field + " must not contain a username or password"
	case u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || strings.Contains(raw, "#"):
		return field + " must not contain a query string or fragment"
	}

	return ""
}

// publicForgejoURL is a stored Forgejo URL as it may be shown: without any
// userinfo, query or fragment. Saves refuse those now, but a row saved before
// that can still hold one. A value that no longer parses is shown as empty,
// since there's no telling where its credentials end.
func publicForgejoURL(stored string) string {
	u, err := url.Parse(stored)
	if err != nil {
		return ""
	}
	u.User, u.RawQuery, u.ForceQuery, u.Fragment, u.RawFragment = nil, "", false, "", ""

	return u.String()
}

// decodeSettingsPut reads the body, and answers 400 itself when it can't. A
// value of the wrong type names its field, so a client can mark that input
// (#810).
func decodeSettingsPut(w http.ResponseWriter, r *http.Request) (settingsPutRequest, bool) {
	var req settingsPutRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		if typeErr, ok := errors.AsType[*json.UnmarshalTypeError](err); ok && typeErr.Field != "" {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody(typeErr.Field, typeErr.Field+" must be "+typeInWords(typeErr.Type)))

			return settingsPutRequest{}, false
		}
		writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

		return settingsPutRequest{}, false
	}
	if overBound(w,
		bound{"githubToken", req.GitHubToken, maxForgeTokenLen},
		bound{"githubUsername", valueOr(req.GitHubUsername, ""), maxUsernameLen},
		bound{"forgejoUrl", valueOr(req.ForgejoURL, ""), maxForgeURLLen},
		bound{"forgejoToken", req.ForgejoToken, maxForgeTokenLen},
		bound{"forgejoUsername", valueOr(req.ForgejoUsername, ""), maxUsernameLen},
		bound{"renovateRebaseLabel", valueOr(req.RenovateRebaseLabel, ""), maxLabelLen},
		bound{"botRebaseLabel", valueOr(req.BotRebaseLabel, ""), maxLabelLen}) {
		return settingsPutRequest{}, false
	}
	if !validForgejoURL(w, valueOr(req.ForgejoURL, "")) {
		return settingsPutRequest{}, false
	}
	var ok bool
	if req.RenovateAuthors, ok = cleanLogins(w, "renovateAuthors", req.RenovateAuthors); !ok {
		return settingsPutRequest{}, false
	}
	if req.BotAuthors, ok = cleanLogins(w, "botAuthors", req.BotAuthors); !ok {
		return settingsPutRequest{}, false
	}

	if req.IgnoredTitles, ok = cleanTitlePatterns(w, req.IgnoredTitles); !ok {
		return settingsPutRequest{}, false
	}

	return req, true
}

// foldBotNames answers req with what was sent under the bot-neutral names
// moved onto the older ones, which is what the rest of the save reads. A client
// may send back the whole object it read with one of the two names edited, so of
// two values that differ, the one that differs from saved is the edit. When both
// do there is no telling which was meant. The lists are compared as cleaned.
func (req settingsPutRequest) foldBotNames(saved settings.Credentials) (settingsPutRequest, error) {
	refuse := func(field, other string) (settingsPutRequest, error) {
		return settingsPutRequest{}, &settingsRejection{field: field, message: field + " and " + other + " are one setting and were sent with different new values"}
	}

	if req.BotRebaseLabel != nil {
		switch {
		case req.RenovateRebaseLabel == nil || *req.RenovateRebaseLabel == saved.RenovateRebaseLabel:
			req.RenovateRebaseLabel = req.BotRebaseLabel
		case *req.BotRebaseLabel != saved.RenovateRebaseLabel && *req.BotRebaseLabel != *req.RenovateRebaseLabel:
			return refuse("botRebaseLabel", "renovateRebaseLabel")
		}
	}
	if req.BotAuthors != nil {
		switch {
		case req.RenovateAuthors == nil || slices.Equal(req.RenovateAuthors, saved.RenovateAuthors):
			req.RenovateAuthors = req.BotAuthors
		case !slices.Equal(req.BotAuthors, saved.RenovateAuthors) && !slices.Equal(req.BotAuthors, req.RenovateAuthors):
			return refuse("botAuthors", "renovateAuthors")
		}
	}

	return req, nil
}

// mergeSettings is what a save writes: the fields the request sends over the
// saved ones.
func mergeSettings(req settingsPutRequest, existing settings.Credentials) settings.Credentials {
	authors := req.RenovateAuthors
	if authors == nil {
		authors = existing.RenovateAuthors
	}
	titles := req.IgnoredTitles
	if titles == nil {
		titles = existing.IgnoredTitles
	}

	return settings.Credentials{
		GitHubToken:             coalesce(req.GitHubToken, existing.GitHubToken),
		GitHubUsername:          valueOr(req.GitHubUsername, existing.GitHubUsername),
		ForgejoURL:              valueOr(req.ForgejoURL, existing.ForgejoURL),
		ForgejoToken:            coalesce(req.ForgejoToken, existing.ForgejoToken),
		ForgejoUsername:         valueOr(req.ForgejoUsername, existing.ForgejoUsername),
		RenovateRebaseLabel:     valueOr(req.RenovateRebaseLabel, existing.RenovateRebaseLabel),
		RenovateAuthors:         authors,
		HideDependencyDashboard: valueOr(req.HideDependencyDashboard, existing.HideDependencyDashboard),
		IgnoredTitles:           titles,
		// Theme isn't part of this request at all — it has its own
		// dedicated PUT /api/v1/settings/theme (handleThemePut) so
		// picking it applies and saves instantly rather than
		// waiting on this form's Save button. Carried over
		// untouched here because the store writes the theme with
		// the rest of the form, so leaving it out of this struct
		// would silently reset it to "" on every ordinary save.
		Theme: existing.Theme,
		// Same for the timezone and PUT /api/v1/settings/timezone (#996).
		Timezone: existing.Timezone,
	}
}

// settingsFieldError says which field of merged can never work, and why, or
// returns an empty field when all of it can.
func settingsFieldError(merged settings.Credentials, req settingsPutRequest) (field, message string) {
	installations := req.installationChange()
	switch {
	case merged.ForgejoURL == "" && (merged.ForgejoToken != "" || merged.ForgejoUsername != ""):
		// buildSources skips Forgejo entirely once ForgejoURL is
		// empty, token or username notwithstanding — so a token/username
		// saved without a URL wouldn't just be incomplete, it'd silently
		// do nothing.
		return "forgejoUrl", "forgejoUrl is required when a Forgejo token or username is set"
	case req.GitHubAppInstallationID != nil && installations.Next < 0:
		return "githubAppInstallationId", "githubAppInstallationId must be positive"
	case req.GitHubAppInstallationID != nil && installations.Next > maxInstallationID:
		return "githubAppInstallationId", "githubAppInstallationId is too large"
	case req.PreviousGitHubAppInstallationID < 0:
		return "previousGithubAppInstallationId", "previousGithubAppInstallationId must be positive"
	case req.PreviousGitHubAppInstallationID > maxInstallationID:
		return "previousGithubAppInstallationId", "previousGithubAppInstallationId is too large"
	}

	return "", ""
}

// settingsRejection is why a save was refused, naming the field.
type settingsRejection struct{ field, message string }

func (e *settingsRejection) Error() string { return e.message }

// saveSettings writes req over what is saved at that moment: a blank token keeps
// the one saved then, never one a disconnect removed since the request came in.
// reconnect says whether it changed what the sources are built from.
func saveSettings(ctx context.Context, deps Deps, req settingsPutRequest) (saved settings.Credentials, reconnect bool, err error) {
	var before settings.Credentials
	saved, err = deps.SettingsStore.Update(ctx, func(existing settings.Credentials, forgejoLinked bool) (settings.Credentials, settings.InstallationChange, error) {
		before = existing
		folded, err := req.foldBotNames(existing)
		if err != nil {
			return settings.Credentials{}, settings.InstallationChange{}, err
		}
		merged := mergeSettings(folded, existing)
		if err := keepsLinkedInstance(existing, merged, forgejoLinked); err != nil {
			return settings.Credentials{}, settings.InstallationChange{}, err
		}
		if field, message := settingsFieldError(merged, req); field != "" {
			return settings.Credentials{}, settings.InstallationChange{}, &settingsRejection{field: field, message: message}
		}

		// #620: an installation this server can never use is worse than an
		// error at save time. One already saved passes: a sign-in saves what
		// GitHub lists (#5315), and the form sends it back with every save.
		installations := req.installationChange()
		installations.NoNew = !deps.githubAppInUse().Configured

		return merged, installations, nil
	})
	if errors.Is(err, settings.ErrNewInstallation) {
		return settings.Credentials{}, false, &settingsRejection{
			field:   "githubAppInstallationId",
			message: "this server has no GitHub App configured; githubAppInstallationId cannot be set",
		}
	}
	if err != nil {
		return settings.Credentials{}, false, fmt.Errorf("api: save settings: %w", err)
	}

	return saved, connectionChanged(before, saved), nil
}

// connectionChanged reports whether anything the sources are built from differs.
// The Renovate settings and what to hide are read where they are used.
func connectionChanged(before, after settings.Credentials) bool {
	return before.GitHubToken != after.GitHubToken ||
		before.GitHubUsername != after.GitHubUsername ||
		before.ForgejoURL != after.ForgejoURL ||
		before.ForgejoToken != after.ForgejoToken ||
		before.ForgejoUsername != after.ForgejoUsername ||
		!slices.Equal(before.GitHubAppInstallationIDs, after.GitHubAppInstallationIDs)
}

// sendsConnection reports whether the request carries any connection field,
// changed or not. The Settings page always does.
func (req settingsPutRequest) sendsConnection() bool {
	return req.GitHubToken != "" || req.ForgejoToken != "" || req.GitHubUsername != nil ||
		req.ForgejoURL != nil || req.ForgejoUsername != nil || req.GitHubAppInstallationID != nil
}

func handleSettingsPut(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		req, ok := decodeSettingsPut(w, r)
		if !ok {
			return
		}

		// Taken before the rebuild below, which swaps in an Aggregator with no
		// snapshot yet: the counts answer the list just saved, against the
		// issues the viewer was looking at when they saved it.
		snap := deps.Service.Get()

		saved, reconnect, err := saveSettings(r.Context(), deps, req)
		if rejected, ok := errors.AsType[*settingsRejection](err); ok {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody(rejected.field, rejected.message))

			return
		}
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, errorBody("could not save settings"))

			return
		}

		// Built from what is saved by now, so a disconnect that landed since
		// the save isn't undone. A client leaving doesn't cancel it.
		//
		// A GitHub App installation also rebuilds on an unchanged connection:
		// only a new client has a new installation token, which is how a
		// permission accepted on GitHub is read at once.
		reread := len(saved.GitHubAppInstallationIDs) > 0 && req.sendsConnection() && deps.githubAppInUse().Configured
		if (reconnect || reread || deps.Service.Owed()) && rebuildSources(context.WithoutCancel(r.Context()), deps) != nil {
			writeJSON(w, http.StatusInternalServerError, errorBody("settings saved, but the dashboard could not apply them yet; it keeps whatever connection it had"))

			return
		}

		// A rebuild restarts the open streams. Without one they are told here,
		// since a stream reads what to hide when it sends.
		deps.Service.Republish()

		counts := ignoredTitleCounts(r.Context(), deps, saved.IgnoredTitles, snap)
		resp := settingsResponseOf(saved, deps.githubAppInUse().Configured, counts)
		resp.ForgejoSkippedAvatarHosts = skippedAvatarHosts(deps, saved.ForgejoURL)
		if !addOAuthStatus(r.Context(), w, deps, &resp) {
			return
		}
		writeJSON(w, http.StatusOK, resp)
	}
}

// ignoredTitleCounts answers, for each of patterns in order, how many of the
// open issues in snap that pattern matches on its own (#1677). It works from
// the same issues settingsHiddenIssueCount does (those of repos whose issues
// aren't ignored) and the same matcher, but per pattern, so an issue two
// patterns match counts for both. Every entry is nil while the count is
// unknown, never a made-up 0: see snapshotKnown. The slice is never nil.
func ignoredTitleCounts(ctx context.Context, deps Deps, patterns []string, snap dashboard.Snapshot) []*int {
	if len(patterns) == 0 || !snapshotKnown(snap) {
		return make([]*int, len(patterns))
	}

	board := loadBoardSettings(ctx, deps)

	return titleCounts(patterns, snap.Issues, func(issue dashboard.Issue) bool {
		return board.ignored[settings.WebhookDeliveryKey(string(issue.Forge), issue.Repo)].Issues
	})
}

// snapshotKnown reports whether snap says anything about the viewer's issues.
// A zero GeneratedAt is no snapshot at all. A stamped one can still be empty
// because every forge failed its first fetch, which tells us nothing: it
// counts only when some forge answered (Reachable, and read) or has older data on show
// (StaleSince).
func snapshotKnown(snap dashboard.Snapshot) bool {
	if snap.GeneratedAt.IsZero() {
		return false
	}
	for _, f := range snap.Forges {
		if (f.Reachable && !f.NeverRead()) || f.StaleSince != nil {
			return true
		}
	}

	return false
}

// titleCounts counts, per pattern, the issues it matches that skip doesn't
// leave out. A pattern that doesn't compile gets nil, not 0.
func titleCounts(patterns []string, issues []dashboard.Issue, skip func(dashboard.Issue) bool) []*int {
	counts := make([]*int, len(patterns))
	for i, p := range patterns {
		matcher, err := dashboard.CompileTitlePatterns([]string{p})
		if err != nil {
			continue
		}
		n := 0
		for _, issue := range issues {
			if !skip(issue) && matcher.Matches(issue.Title) {
				n++
			}
		}
		counts[i] = &n
	}

	return counts
}

func coalesce(newValue, existingValue string) string {
	if newValue != "" {
		return newValue
	}

	return existingValue
}

// typeInWords names a Go type the way a person would say what a field must
// be, so an error reads "must be a whole number", not "must be a int64".
func typeInWords(t reflect.Type) string {
	switch t.Kind() {
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return "a whole number"
	case reflect.Float32, reflect.Float64:
		return "a number"
	case reflect.Bool:
		return "true or false"
	case reflect.String:
		return "text"
	default:
		return "a " + t.String()
	}
}

// TimezoneResponse matches components.schemas.TimezoneResponse. Every page
// needs it on load to show times in the user's zone, so it has its own cheap
// GET like Theme does.
type TimezoneResponse struct {
	Timezone string `json:"timezone"`
}

func handleTimezoneGet(store *settings.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// ErrNotFound leaves creds at its zero value: Timezone "" (the browser's own).
		creds, err := store.Get(r.Context())
		if err != nil && !errors.Is(err, settings.ErrNotFound) {
			writeJSON(w, http.StatusInternalServerError, errorBody("could not load settings"))

			return
		}

		writeJSON(w, http.StatusOK, TimezoneResponse{Timezone: creds.Timezone})
	}
}

// timezonePutRequest matches components.schemas.TimezoneRequest.
type timezonePutRequest struct {
	Timezone string `json:"timezone"`
}

// validTimezone reports whether name is empty (the browser's zone) or an IANA
// zone name. "Local" is refused: it means this server's zone, not the user's.
func validTimezone(name string) bool {
	if name == "" {
		return true
	}
	if name == "Local" {
		return false
	}
	_, err := time.LoadLocation(name)

	return err == nil
}

// handleTimezonePut is Settings' own instant save for the timezone, like
// handleThemePut: PUT /api/v1/settings takes no time zone.
func handleTimezonePut(store *settings.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req timezonePutRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

			return
		}
		if overBound(w, bound{"timezone", req.Timezone, maxTimezoneLen}) {
			return
		}
		if !validTimezone(req.Timezone) {
			writeJSON(w, http.StatusBadRequest, errorBody(`timezone must be "" or an IANA zone name such as "Europe/Amsterdam"`))

			return
		}

		if err := store.SetTimezone(r.Context(), req.Timezone); err != nil {
			writeJSON(w, http.StatusInternalServerError, errorBody("could not save timezone"))

			return
		}

		writeJSON(w, http.StatusOK, TimezoneResponse(req))
	}
}

// SettingsSummary matches components.schemas.SettingsSummary, and is the
// output of the get_settings MCP tool: SettingsResponse plus whether the
// webhook token and secret exist. Kept in step with SettingsResponse by a test
// that compares the two.
type SettingsSummary struct {
	GitHubUsername            string   `json:"githubUsername"`
	GitHubTokenSet            bool     `json:"githubTokenSet"`
	GitHubAppInstallationID   int64    `json:"githubAppInstallationId"`
	GitHubAppConfigured       bool     `json:"githubAppConfigured"`
	ForgejoURL                string   `json:"forgejoUrl"`
	ForgejoUsername           string   `json:"forgejoUsername"`
	ForgejoTokenSet           bool     `json:"forgejoTokenSet"`
	ForgejoOAuthConfigured    bool     `json:"forgejoOAuthConfigured"`
	ForgejoOAuthConnected     bool     `json:"forgejoOAuthConnected"`
	GitHubOAuthConfigured     bool     `json:"githubOAuthConfigured"`
	GitHubOAuthConnected      bool     `json:"githubOAuthConnected"`
	ForgejoOAuthNeedsSignIn   bool     `json:"forgejoOAuthNeedsSignIn,omitempty"`
	GitHubOAuthNeedsSignIn    bool     `json:"githubOAuthNeedsSignIn,omitempty"`
	ForgejoSignInEnabled      bool     `json:"forgejoSignInEnabled,omitempty"`
	GitHubSignInEnabled       bool     `json:"githubSignInEnabled,omitempty"`
	GitHubLogin               string   `json:"githubLogin"`
	WebhookConfigured         bool     `json:"webhookConfigured"`
	RenovateRebaseLabel       string   `json:"renovateRebaseLabel"`
	RenovateAuthors           []string `json:"renovateAuthors"`
	BotRebaseLabel            string   `json:"botRebaseLabel"`
	BotAuthors                []string `json:"botAuthors"`
	HideDependencyDashboard   bool     `json:"hideDependencyDashboard"`
	IgnoredTitles             []string `json:"ignoredTitles"`
	IgnoredTitleCounts        []*int   `json:"ignoredTitleCounts"`
	ForgejoSkippedAvatarHosts []string `json:"forgejoSkippedAvatarHosts"`
	Theme                     string   `json:"theme"`
	Timezone                  string   `json:"timezone"`
}

var errCouldNotLoadSettings = errors.New("could not load settings")

// resolveSettingsSummary reads u's saved settings without writing anything: no
// webhook credentials are created, and the ones that exist are reduced to a
// flag. A user with no saved row gets the zero settings. It is the one builder
// behind both GET /api/v1/settings/summary and the get_settings MCP tool.
func resolveSettingsSummary(ctx context.Context, deps Deps) (SettingsSummary, error) {
	creds, err := deps.SettingsStore.Get(ctx)
	if err != nil && !errors.Is(err, settings.ErrNotFound) {
		return SettingsSummary{}, errCouldNotLoadSettings
	}
	full := settingsResponseOf(creds, deps.githubAppInUse().Configured, ignoredTitleCounts(ctx, deps, creds.IgnoredTitles, deps.Service.Get()))
	full.ForgejoSkippedAvatarHosts = skippedAvatarHosts(deps, creds.ForgejoURL)
	connected, err := deps.SettingsStore.HasOAuthToken(ctx, forgejoForge)
	if err != nil {
		return SettingsSummary{}, errCouldNotLoadSettings
	}

	githubConnected, err := deps.SettingsStore.HasOAuthToken(ctx, githubForge)
	if err != nil {
		return SettingsSummary{}, errCouldNotLoadSettings
	}

	forgejoNeedsSignIn, err := deps.SettingsStore.OAuthNeedsSignIn(ctx, forgejoForge)
	if err != nil {
		return SettingsSummary{}, errCouldNotLoadSettings
	}

	githubNeedsSignIn, err := deps.SettingsStore.OAuthNeedsSignIn(ctx, githubForge)
	if err != nil {
		return SettingsSummary{}, errCouldNotLoadSettings
	}

	forgejoSignIn, githubSignIn, err := signInOptIns(ctx, deps)
	if err != nil {
		return SettingsSummary{}, errCouldNotLoadSettings
	}

	return SettingsSummary{
		GitHubUsername:            full.GitHubUsername,
		GitHubTokenSet:            full.GitHubTokenSet,
		GitHubAppInstallationID:   full.GitHubAppInstallationID,
		GitHubAppConfigured:       full.GitHubAppConfigured,
		ForgejoURL:                full.ForgejoURL,
		ForgejoUsername:           full.ForgejoUsername,
		ForgejoTokenSet:           full.ForgejoTokenSet,
		ForgejoOAuthConfigured:    deps.ForgejoOAuth.Configured(),
		ForgejoOAuthConnected:     connected,
		GitHubOAuthConfigured:     deps.GitHubOAuth.Configured(),
		GitHubOAuthConnected:      githubConnected,
		ForgejoOAuthNeedsSignIn:   forgejoNeedsSignIn,
		GitHubOAuthNeedsSignIn:    githubNeedsSignIn,
		ForgejoSignInEnabled:      forgejoSignIn,
		GitHubSignInEnabled:       githubSignIn,
		GitHubLogin:               githubLogin(ctx, deps, githubConnected),
		WebhookConfigured:         creds.WebhookToken != "" && creds.WebhookSecret != "",
		RenovateRebaseLabel:       full.RenovateRebaseLabel,
		RenovateAuthors:           full.RenovateAuthors,
		BotRebaseLabel:            full.BotRebaseLabel,
		BotAuthors:                full.BotAuthors,
		HideDependencyDashboard:   full.HideDependencyDashboard,
		IgnoredTitles:             full.IgnoredTitles,
		IgnoredTitleCounts:        full.IgnoredTitleCounts,
		ForgejoSkippedAvatarHosts: full.ForgejoSkippedAvatarHosts,
		Theme:                     full.Theme,
		Timezone:                  full.Timezone,
	}, nil
}
