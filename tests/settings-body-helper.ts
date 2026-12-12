// The bodies a mocked GET and PUT /api/v1/settings, and GET
// /api/v1/settings/summary, answer with, with every field api/openapi.yaml
// requires (SettingsResponse, SettingsSummary) filled in one place. The
// defaults are a user with nothing connected. What a spec states wins.
export const settingsBody = <T extends object>(over: T) => ({
  githubUsername: '',
  githubTokenSet: false,
  githubAppInstallationId: 0,
  githubAppConfigured: false,
  forgejoUrl: '',
  forgejoUsername: '',
  forgejoTokenSet: false,
  forgejoOAuthConfigured: false,
  forgejoOAuthConnected: false,
  githubOAuthConfigured: false,
  githubOAuthConnected: false,
  githubLogin: '',
  renovateRebaseLabel: '',
  renovateAuthors: [] as string[],
  botRebaseLabel: '',
  botAuthors: [] as string[],
  ignoredTitleCounts: [] as number[],
  forgejoSkippedAvatarHosts: [] as string[],
  theme: '',
  ...over,
});

// What the redacted summary adds: the settings that are not secrets, and
// whether a webhook is set up.
export const settingsSummaryBody = <T extends object>(over: T) => ({
  ...settingsBody({
    webhookConfigured: false,
    hideDependencyDashboard: false,
    ignoredTitles: [] as string[],
    timezone: '',
  }),
  ...over,
});
