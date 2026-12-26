package main

import (
	"context"
	"encoding/json"
	"encoding/pem"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func fakeVault(t *testing.T, capabilities map[string][]string, calls *atomic.Int32) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path != "/v1/sys/capabilities-self" || r.Method != http.MethodPost {
			http.NotFound(w, r)
			return
		}
		token := r.Header.Get("X-Vault-Token")
		if token == "no-preflight" {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"errors":["1 error occurred:\n\t* permission denied\n\n"]}`))
			return
		}
		granted, ok := capabilities[token]
		if !ok {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"errors":["permission denied","invalid token"]}`))
			return
		}
		_ = json.NewEncoder(w).Encode(map[string][]string{RequiredPath: granted})
	}))
}

func TestEventsRequireAuditCapability(t *testing.T) {
	var calls atomic.Int32
	vault := fakeVault(t, map[string][]string{
		"admin":  {"read", "sudo"},
		"reader": {"read"},
	}, &calls)
	defer vault.Close()
	base := time.Date(2026, 10, 25, 10, 0, 0, 0, time.UTC)
	server := &Server{
		reader:     NewReader(writeLog(t, []string{auditLine(base, "response", "read", "applications/data/a", "alice", "")}), 1<<20),
		authorizer: NewAuthorizer(vault.URL, vault.Client()),
	}
	routes := server.Routes()

	cases := map[string]int{"": 401, "unknown": 401, "no-preflight": 403, "reader": 403, "admin": 200}
	for token, want := range cases {
		request := httptest.NewRequest(http.MethodGet, "/audit-api/v1/events?limit=5", nil)
		if token != "" {
			request.Header.Set("X-Vault-Token", token)
		}
		recorder := httptest.NewRecorder()
		routes.ServeHTTP(recorder, request)
		if recorder.Code != want {
			t.Fatalf("token %q: got %d want %d (%s)", token, recorder.Code, want, recorder.Body.String())
		}
		if recorder.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("token %q: missing no-store", token)
		}
		if token == "admin" && !strings.Contains(recorder.Body.String(), `"actor":"alice"`) {
			t.Fatalf("unexpected body: %s", recorder.Body.String())
		}
	}

	before := calls.Load()
	request := httptest.NewRequest(http.MethodGet, "/audit-api/v1/status", nil)
	request.Header.Set("X-Vault-Token", "admin")
	recorder := httptest.NewRecorder()
	routes.ServeHTTP(recorder, request)
	if recorder.Code != 200 || calls.Load() != before+1 {
		t.Fatalf("expected fresh authorization, got %d with %d new calls", recorder.Code, calls.Load()-before)
	}
}

func TestQueryValidation(t *testing.T) {
	for _, raw := range []string{"limit=0", "limit=x", "before=yesterday", "outcome=maybe"} {
		request := httptest.NewRequest(http.MethodGet, "/audit-api/v1/events?"+raw, nil)
		if _, _, err := parseQuery(request); err == nil {
			t.Fatalf("expected %q to be rejected", raw)
		}
	}
	request := httptest.NewRequest(http.MethodGet, "/audit-api/v1/events?limit=9999&path=/applications/&q=%20a%20", nil)
	filter, limit, err := parseQuery(request)
	if err != nil || limit != maxLimit || filter.PathPrefix != "applications/" || filter.Text != "a" {
		t.Fatalf("unexpected parse: %+v %d %v", filter, limit, err)
	}
}

func TestAllowsAuditRead(t *testing.T) {
	if !allowsAuditRead([]string{"root"}) || !allowsAuditRead([]string{"sudo", "read"}) {
		t.Fatal("expected root and sudo+read to be allowed")
	}
	if allowsAuditRead([]string{"read"}) || allowsAuditRead([]string{"sudo", "read", "deny"}) {
		t.Fatal("expected read alone and deny to be refused")
	}
}

type testTransport func(*http.Request) (*http.Response, error)

func (f testTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestDenialContracts(t *testing.T) {
	for _, c := range []struct {
		body     string
		expected error
	}{
		{`{"errors":["permission denied"]}`, errForbidden},
		{`{"errors":["invalid token"]}`, errInvalidToken},
		{`{"errors":["invalid token policy name"]}`, errForbidden},
		{`{"errors":["permission denied"], "message":"invalid token"}`, errForbidden},
		{`invalid token`, errForbidden},
		{`{"errors":["1 error occurred:\n * Invalid Token\n"]}`, errInvalidToken},
	} {
		client := &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 403, Body: io.NopCloser(strings.NewReader(c.body))}, nil
		})}
		auth := NewAuthorizer("https://example.invalid", client)
		if actual := auth.Authorize(context.Background(), "fixture"); actual != c.expected {
			t.Errorf("expected %s got %s", c.expected, actual)
		}
	}
}

func TestHideDiagnosticInput(t *testing.T) {
	event, ok := parseEvent([]byte(`{"time":"2026-12-26T12:00:00Z","type":"response","request":{"id":"demo","operation":"update","path":"demo/data/test"},"error":"error converting input synthetic-form-value for field"}`))
	if !ok {
		t.Fatal("parse failed")
	}
	if strings.Contains(event.Error, "synthetic-form-value") {
		t.Error("raw validation text retained")
	}
}

func TestRejectRedirectAndRecheckAuthorization(t *testing.T) {
	var calls atomic.Int32
	stub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch calls.Add(1) {
		case 1:
			_, _ = io.WriteString(w, `{"sys/audit":["read","sudo"]}`)
		case 2:
			_, _ = io.WriteString(w, `{"sys/audit":["deny"]}`)
		case 3:
			http.Redirect(w, r, "/unexpected", http.StatusTemporaryRedirect)
		default:
			t.Error("unexpected extra request")
		}
	}))
	defer stub.Close()
	client, err := httpClient("")
	if err != nil {
		t.Fatal(err)
	}
	defer client.CloseIdleConnections()
	auth := NewAuthorizer(stub.URL, client)
	if err := auth.Authorize(t.Context(), "fixture"); err != nil {
		t.Fatal(err)
	}
	if err := auth.Authorize(t.Context(), "fixture"); err != errForbidden {
		t.Fatal("retained grant")
	}
	if err := auth.Authorize(t.Context(), "fixture"); err == nil || calls.Load() != 3 {
		t.Fatal("redirect was not refused")
	}
}

func TestConfigRejectsNonOriginsAndInvalidBudgets(t *testing.T) {
	for _, u := range []string{"http://", "http://host/v1", "https://user@host", "http://host?x=1", "http://host/#test"} {
		t.Setenv("VAULT_UPSTREAM", u)
		if _, err := loadConfig(); err == nil {
			t.Errorf("accepted %s", u)
		}
	}
	t.Setenv("VAULT_UPSTREAM", "https://vault.local:8200/")
	for _, size := range []string{"0", "-1", "no", "8796093022208"} {
		t.Setenv("AUDIT_READER_MAX_SCAN_MB", size)
		if _, err := loadConfig(); err == nil {
			t.Errorf("accepted %s", size)
		}
	}
	t.Setenv("AUDIT_READER_MAX_SCAN_MB", "16")
	cfg, err := loadConfig()
	if err != nil || cfg.maxScanBytes != 16<<20 {
		t.Fatal("incorrect scan limit")
	}
}

func TestPrivateCARequired(t *testing.T) {
	var calls atomic.Int32
	vault := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		_, _ = io.WriteString(w, `{"sys/audit":["read","sudo"]}`)
	}))
	defer vault.Close()
	file := filepath.Join(t.TempDir(), "ca.crt")
	cert := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: vault.Certificate().Raw})
	if err := os.WriteFile(file, cert, 0600); err != nil {
		t.Fatal(err)
	}
	for _, bundle := range []string{"", file} {
		client, err := httpClient(bundle)
		if err != nil {
			t.Fatal(err)
		}
		err = NewAuthorizer(vault.URL, client).Authorize(t.Context(), "fixture")
		if (err == nil) != (bundle != "") {
			t.Fatal("incorrect CA decision")
		}
	}
	if calls.Load() != 1 {
		t.Fatal("untrusted upstream received a request")
	}
}

func TestScanLimitAndRecovery(t *testing.T) {
	started := make(chan struct{}, 2)
	release := make(chan struct{})
	done := make(chan struct{}, 2)
	handle := limitScans(2, func(w http.ResponseWriter, r *http.Request) {
		started <- struct{}{}
		<-release
	})
	request := func() *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		handle(w, httptest.NewRequest("GET", "/audit-api/v1/events", nil))
		return w
	}
	for range 2 {
		go func() { request(); done <- struct{}{} }()
		<-started
	}
	w := request()
	close(release)
	<-done
	<-done
	if w.Code != http.StatusServiceUnavailable || w.Header().Get("Retry-After") == "" {
		t.Fatal("third parallel scan not limited")
	}
	if request().Code != 200 {
		t.Fatal("slot was not released")
	}
}
