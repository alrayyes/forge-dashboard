package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// workflowSource lists workflows and records each run it is asked to start.
type workflowSource struct {
	fakeConfiguredSource
	err    error
	mu     sync.Mutex
	listed []string
	ran    []dashboard.WorkflowDispatch
}

func (s *workflowSource) ListRunnableWorkflows(_ context.Context, owner, name, ref string) ([]dashboard.RunnableWorkflow, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.listed = append(s.listed, owner+"/"+name+"@"+ref)

	return []dashboard.RunnableWorkflow{{File: "deploy.yml", Name: "Deploy", URL: "https://github.com/alrayyes/a/actions/workflows/deploy.yml", Inputs: []dashboard.WorkflowInput{{Name: "tag", Required: true, Type: "string"}}}}, s.err
}

func (s *workflowSource) RunWorkflow(_ context.Context, _, _ string, d dashboard.WorkflowDispatch) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.ran = append(s.ran, d)

	return s.err
}

func workflowBoard(t *testing.T, sourceErr error) (string, *http.Cookie, *workflowSource) {
	t.Helper()

	const token = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	src := &workflowSource{err: sourceErr}
	src.health = dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1}
	src.repos = []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a"}}
	srv := newTestServerWithSources(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+token+".test" {
			return nil
		}

		return []dashboard.Source{src}
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://`+token+`.test"}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	return srv.URL, cookie, src
}

func workflowCall(t *testing.T, method, url string, cookie *http.Cookie, body string) (int, string) {
	t.Helper()

	req, err := http.NewRequest(method, url, strings.NewReader(body))
	require.NoError(t, err)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return resp.StatusCode, string(raw)
}

const (
	listWorkflows = "/api/v1/workflows?forge=github&fullName=alrayyes/a"
	runWorkflow   = "/api/v1/workflows/run"
	runBody       = `{"forge":"github","fullName":"alrayyes/a","workflow":"deploy.yml","ref":"main","inputs":{"tag":"v1"}}`
)

func TestListRunnableWorkflows_AnswersWhatCanBeRun(t *testing.T) {
	t.Parallel()

	url, cookie, src := workflowBoard(t, nil)

	status, body := workflowCall(t, http.MethodGet, url+listWorkflows+"&ref=next", cookie, "")

	require.Equal(t, http.StatusOK, status, body)
	assert.JSONEq(t, `{"canRun":true,"workflows":[{"file":"deploy.yml","name":"Deploy","url":"https://github.com/alrayyes/a/actions/workflows/deploy.yml","inputs":[{"name":"tag","required":true,"type":"string"}]}]}`, body)
	assert.Equal(t, []string{"alrayyes/a@next"}, src.listed)
}

// installedSource is a workflowSource read through installation 7.
type installedSource struct{ *workflowSource }

func (installedSource) RouteOf(string, string) (int64, string, bool) { return 7, "", true }

// installationWorkflowBoard is workflowBoard read through acme's installation,
// whose accepted permissions fake answers.
func installationWorkflowBoard(t *testing.T, fake *refusingGitHub) (string, *http.Cookie) {
	t.Helper()
	url, cookie, _ := installationWorkflowBoardWithStore(t, fake)

	return url, cookie
}

func installationWorkflowBoardWithStore(t *testing.T, fake *refusingGitHub) (string, *http.Cookie, *settingspkg.Store) {
	t.Helper()

	src := &workflowSource{}
	src.health = dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1}
	src.repos = []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a"}}
	verifier := installationVerifier{real: github.NewAppVerifier(fake.url)}

	srv, _, _, store := newTestServerWithSettingsStore(t,
		func(settingspkg.Credentials) []dashboard.Source { return []dashboard.Source{installedSource{src}} }, false, 0,
		func(d *api.Deps) {
			d.GitHubAppVerifier = verifier
			d.GitHubAppConfigured, d.GitHubAppID = true, 222
		})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	app := savedApp()
	app.PrivateKeyPEM = testAppKey(t)
	require.NoError(t, store.SaveGitHubApp(t.Context(), app))
	require.NoError(t, store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 7, AccountLogin: "acme", Enabled: true}))

	return srv.URL, cookie, store
}

// The App's permissions are already known to the server, so a connection that
// can't start a run says so before anyone tries.
func TestListRunnableWorkflows_SaysWhetherTheConnectionCanRunThem(t *testing.T) {
	t.Parallel()

	readActions := strings.Replace(fullyGranted, `"actions":"write"`, `"actions":"read"`, 1)
	cases := map[string]struct{ granted, want string }{
		"lacking actions write": {readActions, `{"workflows":[{"file":"deploy.yml","name":"Deploy","url":"https://github.com/alrayyes/a/actions/workflows/deploy.yml","inputs":[{"name":"tag","required":true,"type":"string"}]}],"canRun":false,"reason":"The acme installation is missing Actions: needs write access, has read access. Accept the permissions on GitHub."}`},
		"fully granted":         {fullyGranted, ""},
		// The forge has the final say when nothing is known.
		"permissions unreadable": {"", ""},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			url, cookie := installationWorkflowBoard(t, newRefusingGitHub(t, tc.granted))

			status, body := workflowCall(t, http.MethodGet, url+listWorkflows, cookie, "")

			require.Equal(t, http.StatusOK, status, body)
			if tc.want == "" {
				assert.Contains(t, body, `"canRun":true`)
				assert.NotContains(t, body, `"reason"`)

				return
			}
			assert.JSONEq(t, tc.want, body)
		})
	}
}

func TestRunWorkflow_MarksTheForgesOwnSentence(t *testing.T) {
	t.Parallel()

	url, cookie, _ := workflowBoard(t, &dashboard.ClientError{Kind: dashboard.ForgeErrorUnknown, Err: errors.New("github: POST /repos/a/b/x: No ref found for feature/x")})

	status, body := workflowCall(t, http.MethodPost, url+runWorkflow, cookie, runBody)

	var got map[string]any
	require.NoError(t, json.Unmarshal([]byte(body), &got), "%d %s", status, body)
	assert.Equal(t, "forge_refused", got["code"])
	assert.Equal(t, "No ref found for feature/x", got["message"])
	// The raw error names an API path, so it goes to the log only.
	assert.Equal(t, "No ref found for feature/x", got["error"])
}

func TestRunWorkflow_StartsTheRun_AndAnswers204(t *testing.T) {
	t.Parallel()

	url, cookie, src := workflowBoard(t, nil)

	status, body := workflowCall(t, http.MethodPost, url+runWorkflow, cookie, runBody)

	assert.Equal(t, http.StatusNoContent, status, body)
	assert.Equal(t, []dashboard.WorkflowDispatch{{Workflow: "deploy.yml", Ref: "main", Inputs: map[string]string{"tag": "v1"}}}, src.ran)
}

func TestRunWorkflow_ShowsTheForgesOwnReason_WhenItRefuses(t *testing.T) {
	t.Parallel()

	url, cookie, _ := workflowBoard(t, &dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: errors.New("no")})

	status, body := workflowCall(t, http.MethodPost, url+runWorkflow, cookie, runBody)

	assert.Equal(t, http.StatusForbidden, status)
	var got map[string]any
	require.NoError(t, json.Unmarshal([]byte(body), &got))
	assert.Equal(t, "permission", got["code"])
}

func TestWorkflows_RefuseWhatTheyCannotSend_WithoutAskingTheForge(t *testing.T) {
	t.Parallel()

	long := strings.Repeat("x", 256)
	for name, call := range map[string]struct {
		method, path, body string
		status             int
	}{
		"list, no repository":  {http.MethodGet, "/api/v1/workflows?forge=github", "", http.StatusBadRequest},
		"list, long ref":       {http.MethodGet, listWorkflows + "&ref=" + long, "", http.StatusBadRequest},
		"list, not tracked":    {http.MethodGet, "/api/v1/workflows?forge=github&fullName=alrayyes/elsewhere", "", http.StatusNotFound},
		"run, not json":        {http.MethodPost, runWorkflow, "nope", http.StatusBadRequest},
		"run, no ref":          {http.MethodPost, runWorkflow, `{"forge":"github","fullName":"alrayyes/a","workflow":"deploy.yml"}`, http.StatusBadRequest},
		"run, long ref":        {http.MethodPost, runWorkflow, `{"forge":"github","fullName":"alrayyes/a","workflow":"deploy.yml","ref":"` + long + `"}`, http.StatusBadRequest},
		"run, a path":          {http.MethodPost, runWorkflow, `{"forge":"github","fullName":"alrayyes/a","workflow":"../x.yml","ref":"main"}`, http.StatusBadRequest},
		"run, too many inputs": {http.MethodPost, runWorkflow, `{"forge":"github","fullName":"alrayyes/a","workflow":"deploy.yml","ref":"main","inputs":` + manyInputs(101) + `}`, http.StatusBadRequest},
		"run, not tracked":     {http.MethodPost, runWorkflow, `{"forge":"github","fullName":"alrayyes/elsewhere","workflow":"deploy.yml","ref":"main"}`, http.StatusNotFound},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			url, cookie, src := workflowBoard(t, nil)

			status, body := workflowCall(t, call.method, url+call.path, cookie, call.body)

			assert.Equal(t, call.status, status, body)
			assert.Empty(t, src.listed)
			assert.Empty(t, src.ran)
		})
	}
}

func manyInputs(n int) string {
	inputs := map[string]string{}
	for i := range n {
		inputs[strings.Repeat("a", i+1)] = ""
	}
	raw, _ := json.Marshal(inputs)

	return string(raw)
}

func TestMCP_Workflows(t *testing.T) {
	t.Parallel()

	url, cookie, src := workflowBoard(t, nil)
	session := connectMCP(t, url, createAPIToken(t, url, cookie))

	listed := callTool(t, session, "list_runnable_workflows", map[string]any{"forge": "github", "fullName": "alrayyes/a"})
	require.False(t, listed.IsError, "%v", listed.Content)
	assert.Contains(t, toolText(t, listed), "deploy.yml")

	run := map[string]any{"forge": "github", "fullName": "alrayyes/a", "workflow": "deploy.yml", "ref": "main"}
	done := callTool(t, session, "run_workflow", run)
	require.False(t, done.IsError, "%v", done.Content)

	run["fullName"] = "alrayyes/elsewhere"
	refused := callTool(t, session, "run_workflow", run)
	require.True(t, refused.IsError)
	assert.Contains(t, toolText(t, refused), "isn't tracked")

	assert.Equal(t, []dashboard.WorkflowDispatch{{Workflow: "deploy.yml", Ref: "main"}}, src.ran)
	assertDestructive(t, session, map[string]bool{"run_workflow": true})
}

func TestWorkflows_NeedASignedInUser(t *testing.T) {
	t.Parallel()

	url, _, src := workflowBoard(t, nil)

	listStatus, _ := workflowCall(t, http.MethodGet, url+listWorkflows, nil, "")
	runStatus, _ := workflowCall(t, http.MethodPost, url+runWorkflow, nil, runBody)

	assert.Equal(t, http.StatusUnauthorized, listStatus)
	assert.Equal(t, http.StatusUnauthorized, runStatus)
	assert.Empty(t, src.listed)
	assert.Empty(t, src.ran)
}
