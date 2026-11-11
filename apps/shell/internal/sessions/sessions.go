// Package sessions asks the Mishu server how many sessions need the shell to stay alive.
package sessions

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"
)

type session struct {
	Status string `json:"status"`
}

type response struct {
	Sessions []session `json:"sessions"`
}

// Busy counts sessions whose status is running or needs-permission.
func Busy(ctx context.Context, serverURL string) (int, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, serverURL+"/api/sessions", nil)
	if err != nil {
		return 0, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("GET /api/sessions answered %d", res.StatusCode)
	}
	var all response
	if err := json.NewDecoder(res.Body).Decode(&all); err != nil {
		return 0, fmt.Errorf("decode /api/sessions: %w", err)
	}
	busy := 0
	for _, s := range all.Sessions {
		if s.Status == "running" || s.Status == "needs-permission" {
			busy++
		}
	}
	return busy, nil
}
