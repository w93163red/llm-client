package proxy

import (
	"bufio"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

const secret = "s3cret"

func front(t *testing.T, upstream http.Handler) (*httptest.Server, *http.Client) {
	t.Helper()
	back := httptest.NewServer(upstream)
	t.Cleanup(back.Close)
	backURL, err := url.Parse(back.URL)
	if err != nil {
		t.Fatal(err)
	}
	front := httptest.NewServer(New(secret, func() (*url.URL, bool) { return backURL, true }, slog.New(slog.NewTextHandler(io.Discard, nil))))
	t.Cleanup(front.Close)
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	return front, &http.Client{Jar: jar, Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func TestRequestWithoutCookieIsRefused(t *testing.T) {
	reached := false
	front, client := front(t, http.HandlerFunc(func(http.ResponseWriter, *http.Request) { reached = true }))

	for _, path := range []string{"/", "/api/agents", EnterPath, EnterPath + "?s=wrong"} {
		res, err := client.Get(front.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		_ = res.Body.Close()
		if res.StatusCode != http.StatusForbidden {
			t.Errorf("GET %s = %d, want 403", path, res.StatusCode)
		}
	}
	if reached {
		t.Fatal("a refused request reached the server")
	}
}

func TestEnterURLSetsHttpOnlyCookieAndRedirects(t *testing.T) {
	front, client := front(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, "server saw cookie header: "+r.Header.Get("Cookie"))
	}))

	res, err := client.Get(front.URL + EnterPath + "?s=" + secret)
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	if res.StatusCode != http.StatusFound || res.Header.Get("Location") != "/" {
		t.Fatalf("enter = %d Location %q, want 302 to /", res.StatusCode, res.Header.Get("Location"))
	}
	set := res.Header.Get("Set-Cookie")
	for _, want := range []string{CookieName + "=" + secret, "HttpOnly", "SameSite=Strict", "Path=/"} {
		if !strings.Contains(set, want) {
			t.Errorf("Set-Cookie %q lacks %q", set, want)
		}
	}

	res, err = client.Get(front.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	_ = res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("GET / with cookie = %d", res.StatusCode)
	}
	if string(body) != "server saw cookie header: " {
		t.Fatalf("server received %q, want the shell cookie stripped", body)
	}
}

func TestNonLoopbackHostIsRefusedEvenWithCookie(t *testing.T) {
	front, client := front(t, http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	if _, err := client.Get(front.URL + EnterPath + "?s=" + secret); err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest(http.MethodGet, front.URL+"/", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Host = "evil.example:80"
	req.Header.Set("Cookie", CookieName+"="+secret)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	if res.StatusCode != http.StatusForbidden {
		t.Fatalf("rebound host = %d, want 403", res.StatusCode)
	}
}

func TestStreamedFramesArriveBeforeTheResponseEnds(t *testing.T) {
	for _, contentType := range []string{"text/event-stream", "application/x-ndjson"} {
		t.Run(contentType, func(t *testing.T) {
			release := make(chan struct{})
			front, client := front(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", contentType)
				_, _ = io.WriteString(w, "data: one\n\n")
				w.(http.Flusher).Flush()
				<-release
				_, _ = io.WriteString(w, "data: two\n\n")
			}))
			defer close(release)
			if _, err := client.Get(front.URL + EnterPath + "?s=" + secret); err != nil {
				t.Fatal(err)
			}

			res, err := client.Get(front.URL + "/events")
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = res.Body.Close() }()

			first := make(chan string, 1)
			go func() {
				line, _ := bufio.NewReader(res.Body).ReadString('\n')
				first <- line
			}()
			select {
			case line := <-first:
				if line != "data: one\n" {
					t.Fatalf("first line = %q", line)
				}
			case <-time.After(2 * time.Second):
				t.Fatal("first frame was held back by the proxy")
			}
		})
	}
}

func TestNoServerAnswersWithStartingPage(t *testing.T) {
	front := httptest.NewServer(New(secret, func() (*url.URL, bool) { return nil, false }, slog.New(slog.NewTextHandler(io.Discard, nil))))
	defer front.Close()
	req, _ := http.NewRequest(http.MethodGet, front.URL+"/", nil)
	req.AddCookie(&http.Cookie{Name: CookieName, Value: secret})
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	_ = res.Body.Close()
	if res.StatusCode != http.StatusServiceUnavailable || !strings.Contains(string(body), "Starting Mishu") {
		t.Fatalf("got %d %q", res.StatusCode, body)
	}
}

func TestPageLoadsAreLoggedWithTheirEngine(t *testing.T) {
	var logged strings.Builder
	gate := New(secret, func() (*url.URL, bool) { return nil, false }, slog.New(slog.NewTextHandler(&logged, &slog.HandlerOptions{
		ReplaceAttr: func(_ []string, a slog.Attr) slog.Attr {
			if a.Key == slog.TimeKey {
				return slog.Attr{}
			}
			return a
		},
	})))

	for _, probe := range []struct{ path, agent string }{
		{EnterPath + "?s=" + secret, "Mozilla/5.0 AppleWebKit/605.1.15"},
		{"/", "curl/8.7.1"},
		{"/api/agents", "Mozilla/5.0 AppleWebKit/605.1.15"},
	} {
		req := httptest.NewRequest(http.MethodGet, probe.path, nil)
		req.Host = "127.0.0.1:1"
		req.Header.Set("User-Agent", probe.agent)
		gate.ServeHTTP(httptest.NewRecorder(), req)
	}

	want := "level=INFO msg=\"page request\" path=/__mishu/enter webkit=true\n" +
		"level=INFO msg=\"page request\" path=/ webkit=false\n"
	if logged.String() != want {
		t.Fatalf("log = %q, want %q", logged.String(), want)
	}
}
