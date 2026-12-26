package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
)

// RequiredPath is the Vault path whose capabilities gate the audit log. Only
// operators who may manage audit devices can read what they record.
const RequiredPath = "sys/audit"

var (
	errMissingToken = errors.New("missing token")
	errForbidden    = errors.New("forbidden")
	errInvalidToken = errors.New("invalid token")
)

// Recheck sys/audit on every request, including pagination after a revocation.
type Authorizer struct {
	upstream string
	client   *http.Client
}

func NewAuthorizer(upstream string, client *http.Client) *Authorizer {
	return &Authorizer{upstream: upstream, client: client}
}

func (a *Authorizer) Authorize(ctx context.Context, token string) error {
	if token == "" {
		return errMissingToken
	}
	allowed, err := a.ask(ctx, token)
	if err != nil {
		return err
	}
	if !allowed {
		return errForbidden
	}
	return nil
}

// Vault can return individual strings or a multi-error list in one entry.
func invalidToken(body []byte) bool {
	var payload struct {
		Errors []string `json:"errors"`
	}
	if json.Unmarshal(body, &payload) != nil {
		return false
	}
	for _, message := range payload.Errors {
		for line := range strings.SplitSeq(message, "\n") {
			marker := strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(line), "*"))
			if strings.EqualFold(marker, "invalid token") {
				return true
			}
		}
	}
	return false
}

func (a *Authorizer) ask(ctx context.Context, token string) (bool, error) {
	body, _ := json.Marshal(map[string][]string{"paths": {RequiredPath}})
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, a.upstream+"/v1/sys/capabilities-self", bytes.NewReader(body))
	if err != nil {
		return false, err
	}
	request.Header.Set("X-Vault-Token", token)
	request.Header.Set("X-Vault-Request", "true")
	request.Header.Set("Content-Type", "application/json")
	response, err := a.client.Do(request)
	if err != nil {
		return false, err
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusForbidden || response.StatusCode == http.StatusUnauthorized {
		// Vault answers 403 both for bad tokens and for tokens that may not
		// call capabilities-self; only the structured marker means sign in again.
		body, _ := io.ReadAll(io.LimitReader(response.Body, 64<<10))
		if invalidToken(body) {
			return false, errInvalidToken
		}
		return false, nil
	}
	if response.StatusCode != http.StatusOK {
		return false, errors.New("capability check failed")
	}
	var payload map[string]json.RawMessage
	if err := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&payload); err != nil {
		return false, err
	}
	var capabilities []string
	if err := json.Unmarshal(payload[RequiredPath], &capabilities); err != nil {
		return false, err
	}
	return allowsAuditRead(capabilities), nil
}

func allowsAuditRead(capabilities []string) bool {
	has := map[string]bool{}
	for _, capability := range capabilities {
		has[capability] = true
	}
	if has["deny"] {
		return false
	}
	return has["root"] || (has["sudo"] && has["read"])
}
