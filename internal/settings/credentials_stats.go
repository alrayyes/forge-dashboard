package settings

import "github.com/alrayyes/forge-dashboard/internal/apistats"

// StatsCredentials lists the forge-API counter labels this user's credentials
// are counted under, so a request for the counters can show a user only the
// rows their own credentials made. A GitHub App installation and a token are
// both listed when both are saved, since which one a refresh uses depends on
// whether the server has the App configured.
func (c Credentials) StatsCredentials() []apistats.CredentialRef {
	var refs []apistats.CredentialRef
	for _, id := range c.GitHubAppInstallationIDs {
		refs = append(refs, apistats.CredentialRef{Forge: "github", Credential: apistats.AppCredential(id)})
	}
	// A saved token posts Dependabot commands, and those are counted under it.
	if c.GitHubToken != "" {
		refs = append(refs, apistats.CredentialRef{Forge: "github", Credential: apistats.TokenCredential(c.GitHubToken)})
	}
	if c.GitHubUsername != "" {
		refs = append(refs, apistats.CredentialRef{Forge: "github", Credential: apistats.AccountCredential(c.GitHubUsername)})
	}
	if c.ForgejoURL != "" && c.ForgejoUsername != "" {
		refs = append(refs, apistats.CredentialRef{Forge: "forgejo", Credential: apistats.AccountCredential(c.ForgejoUsername)})
	}

	return refs
}
