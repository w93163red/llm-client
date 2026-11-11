package sessions

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestBusyCountsRunningAndNeedsPermission(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/sessions" {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(`{"sessions": [
			{"id":"a","status":"running"},
			{"id":"b","status":"idle"},
			{"id":"c","status":"needs-permission"},
			{"id":"d","status":"failed"},
			{"id":"e","status":"closed"},
			{"id":"f","status":"running"}
		]}`))
	}))
	defer server.Close()

	got, err := Busy(context.Background(), server.URL)
	if err != nil {
		t.Fatal(err)
	}
	if got != 3 {
		t.Fatalf("Busy = %d, want 3", got)
	}
}

func TestBusyReportsServerErrors(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "boom", http.StatusInternalServerError)
	}))
	defer server.Close()

	if _, err := Busy(context.Background(), server.URL); err == nil {
		t.Fatal("Busy returned no error for a 500")
	}
}
