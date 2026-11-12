package proxy

import (
	"bufio"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

const secret = "s3cret"

func noRestart(bool) {}

func front(t *testing.T, upstream http.Handler) (*httptest.Server, *http.Client) {
	t.Helper()
	back := httptest.NewServer(upstream)
	t.Cleanup(back.Close)
	backURL, err := url.Parse(back.URL)
	if err != nil {
		t.Fatal(err)
	}
	front := httptest.NewServer(New(secret, func() (*url.URL, bool) { return backURL, true }, noRestart, slog.New(slog.NewTextHandler(io.Discard, nil))))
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
	front := httptest.NewServer(New(secret, func() (*url.URL, bool) { return nil, false }, noRestart, slog.New(slog.NewTextHandler(io.Discard, nil))))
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
	gate := New(secret, func() (*url.URL, bool) { return nil, false }, noRestart, slog.New(slog.NewTextHandler(&logged, &slog.HandlerOptions{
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

func upgradeServer(t *testing.T, seen chan<- http.Header) http.Handler {
	t.Helper()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen <- r.Header.Clone()
		conn, rw, err := w.(http.Hijacker).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.Close()
		_, _ = rw.WriteString("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n")
		_ = rw.Flush()
		buf := make([]byte, 64)
		n, _ := rw.Read(buf)
		_, _ = rw.Write(append([]byte("echo:"), buf[:n]...))
		_ = rw.Flush()
	})
}

func upgradeRequest(t *testing.T, frontURL, cookie, origin string) (*bufio.Reader, net.Conn, string) {
	t.Helper()
	u, err := url.Parse(frontURL)
	if err != nil {
		t.Fatal(err)
	}
	conn, err := net.DialTimeout("tcp", u.Host, 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	req := fmt.Sprintf("GET /api/terminals/t1/connect?ticket=x HTTP/1.1\r\nHost: %s\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nCookie: %s=%s\r\n", u.Host, CookieName, cookie)
	if origin != "" {
		req += "Origin: " + origin + "\r\n"
	}
	if _, err := conn.Write([]byte(req + "\r\n")); err != nil {
		t.Fatal(err)
	}
	reader := bufio.NewReader(conn)
	status, err := reader.ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	return reader, conn, strings.TrimSpace(status)
}

func TestWebSocketUpgradeIsTunnelledToTheServer(t *testing.T) {
	seen := make(chan http.Header, 1)
	front, _ := front(t, upgradeServer(t, seen))

	reader, conn, status := upgradeRequest(t, front.URL, secret, "")
	if status != "HTTP/1.1 101 Switching Protocols" {
		t.Fatalf("status = %q, want 101", status)
	}
	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			t.Fatal(err)
		}
		if line == "\r\n" {
			break
		}
	}
	if _, err := conn.Write([]byte("ping")); err != nil {
		t.Fatal(err)
	}
	got := make([]byte, len("echo:ping"))
	if _, err := io.ReadFull(reader, got); err != nil {
		t.Fatal(err)
	}
	if string(got) != "echo:ping" {
		t.Fatalf("tunnelled bytes = %q, want echo:ping", got)
	}
	header := <-seen
	if header.Get("Upgrade") != "websocket" || header.Get("Sec-WebSocket-Key") == "" {
		t.Errorf("server saw upgrade headers %v", header)
	}
	if header.Get("Cookie") != "" {
		t.Errorf("the shell cookie reached the server: %q", header.Get("Cookie"))
	}
}

func TestWebSocketUpgradeWithAForeignOriginIsRefused(t *testing.T) {
	seen := make(chan http.Header, 1)
	front, _ := front(t, upgradeServer(t, seen))

	_, _, status := upgradeRequest(t, front.URL, secret, "https://evil.example")
	if status != "HTTP/1.1 403 Forbidden" {
		t.Fatalf("status = %q, want 403", status)
	}
	select {
	case <-seen:
		t.Fatal("a refused upgrade reached the server")
	default:
	}
	_, _, status = upgradeRequest(t, front.URL, secret, "http://127.0.0.1:4317")
	if status != "HTTP/1.1 101 Switching Protocols" {
		t.Fatalf("loopback origin status = %q, want 101", status)
	}
}

type restartProbe struct {
	calls []bool
	gate  http.Handler
}

func newRestartProbe(target Target) *restartProbe {
	p := &restartProbe{}
	p.gate = New(secret, target, func(safeMode bool) { p.calls = append(p.calls, safeMode) }, slog.New(slog.NewTextHandler(io.Discard, nil)))
	return p
}

func (p *restartProbe) post(headers map[string]string, host, body string, cookie bool) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, RestartPath, strings.NewReader(body))
	req.Host = host
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	if cookie {
		req.AddCookie(&http.Cookie{Name: CookieName, Value: secret})
	}
	rec := httptest.NewRecorder()
	p.gate.ServeHTTP(rec, req)
	return rec
}

func TestRestartRequestReachesTheShellEvenWithNoServerAndIsNeverForwarded(t *testing.T) {
	probe := newRestartProbe(func() (*url.URL, bool) { return nil, false })

	rec := probe.post(map[string]string{"Origin": "http://127.0.0.1:5173"}, "127.0.0.1:9", `{"safeMode":true}`, true)
	if rec.Code != http.StatusAccepted || strings.TrimSpace(rec.Body.String()) != `{"ok":true}` {
		t.Fatalf("got %d %q", rec.Code, rec.Body.String())
	}
	probe.post(nil, "localhost:9", "", true)
	if got := fmt.Sprint(probe.calls); got != "[true false]" {
		t.Fatalf("restart calls = %s, want [true false]", got)
	}
}

func TestRestartRequestIsRefusedWithoutTheCookieOnAForeignHostOrOriginOrWithAnotherMethod(t *testing.T) {
	probe := newRestartProbe(func() (*url.URL, bool) { return nil, false })

	for name, rec := range map[string]*httptest.ResponseRecorder{
		"no cookie":      probe.post(nil, "127.0.0.1:9", `{}`, false),
		"foreign host":   probe.post(nil, "192.168.1.5:4317", `{}`, true),
		"foreign origin": probe.post(map[string]string{"Origin": "https://evil.example"}, "127.0.0.1:9", `{}`, true),
	} {
		if rec.Code != http.StatusForbidden {
			t.Errorf("%s: status %d, want 403", name, rec.Code)
		}
	}
	get := httptest.NewRequest(http.MethodGet, RestartPath, nil)
	get.Host = "127.0.0.1:9"
	get.AddCookie(&http.Cookie{Name: CookieName, Value: secret})
	rec := httptest.NewRecorder()
	probe.gate.ServeHTTP(rec, get)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET: status %d, want 405", rec.Code)
	}
	if rec := probe.post(nil, "127.0.0.1:9", `{"safeMode":`, true); rec.Code != http.StatusBadRequest {
		t.Errorf("bad body: status %d, want 400", rec.Code)
	}
	if len(probe.calls) != 0 {
		t.Fatalf("a refused request restarted the server: %v", probe.calls)
	}
}

type pickProbe struct {
	starts []string
	gate   http.Handler
}

func newPickProbe(pick FolderPicker) *pickProbe {
	p := &pickProbe{}
	record := func(start string) (string, bool, error) {
		p.starts = append(p.starts, start)
		if pick == nil {
			return "", false, nil
		}
		return pick(start)
	}
	var options []Option
	if pick != nil {
		options = append(options, WithFolderPicker(record))
	}
	p.gate = New(secret, func() (*url.URL, bool) { return nil, false }, noRestart, slog.New(slog.NewTextHandler(io.Discard, nil)), options...)
	return p
}

func (p *pickProbe) post(headers map[string]string, host, body string, cookie bool) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, PickPath, strings.NewReader(body))
	req.Host = host
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	if cookie {
		req.AddCookie(&http.Cookie{Name: CookieName, Value: secret})
	}
	rec := httptest.NewRecorder()
	p.gate.ServeHTTP(rec, req)
	return rec
}

func TestPickRouteAnswersTheChosenFolderEvenWithNoServerAndPassesTheStartFolder(t *testing.T) {
	probe := newPickProbe(func(string) (string, bool, error) { return "/Users/someone/project", true, nil })

	rec := probe.post(map[string]string{"Origin": "http://127.0.0.1:5173"}, "127.0.0.1:9", `{"start":"/Users/someone"}`, true)
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"path":"/Users/someone/project"}` {
		t.Fatalf("got %d %q", rec.Code, rec.Body.String())
	}
	if got := fmt.Sprintf("%q", probe.starts); got != `["/Users/someone"]` {
		t.Fatalf("start folders = %s", got)
	}
	probe.post(nil, "localhost:9", "", true)
	if got := fmt.Sprintf("%q", probe.starts); got != `["/Users/someone" ""]` {
		t.Fatalf("start folders = %s", got)
	}
}

func TestPickRouteAnswersNullPathWhenTheUserCancels(t *testing.T) {
	probe := newPickProbe(func(string) (string, bool, error) { return "", false, nil })

	rec := probe.post(nil, "127.0.0.1:9", `{}`, true)
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"path":null}` {
		t.Fatalf("got %d %q", rec.Code, rec.Body.String())
	}
}

func TestPickRouteSaysNotImplementedWithoutAChooser(t *testing.T) {
	for name, probe := range map[string]*pickProbe{
		"no option":        newPickProbe(nil),
		"headless chooser": newPickProbe(func(string) (string, bool, error) { return "", false, ErrNoPicker }),
	} {
		rec := probe.post(nil, "127.0.0.1:9", `{}`, true)
		if rec.Code != http.StatusNotImplemented || strings.TrimSpace(rec.Body.String()) != `{"error":"this shell has no native folder chooser"}` {
			t.Errorf("%s: got %d %q", name, rec.Code, rec.Body.String())
		}
	}
}

func TestPickRouteReportsAChooserFailureWithoutItsDetail(t *testing.T) {
	probe := newPickProbe(func(string) (string, bool, error) { return "", false, fmt.Errorf("panel exploded at /Users/someone") })

	rec := probe.post(nil, "127.0.0.1:9", `{}`, true)
	if rec.Code != http.StatusInternalServerError || strings.TrimSpace(rec.Body.String()) != `{"error":"the folder chooser failed"}` {
		t.Fatalf("got %d %q", rec.Code, rec.Body.String())
	}
}

func TestPickRouteOpensOnlyOneChooserAtATime(t *testing.T) {
	release := make(chan struct{})
	entered := make(chan struct{})
	probe := newPickProbe(func(string) (string, bool, error) {
		close(entered)
		<-release
		return "/first", true, nil
	})

	first := make(chan *httptest.ResponseRecorder)
	go func() { first <- probe.post(nil, "127.0.0.1:9", `{}`, true) }()
	<-entered
	second := probe.post(nil, "127.0.0.1:9", `{}`, true)
	if second.Code != http.StatusConflict {
		t.Errorf("second request while one is open: status %d, want 409", second.Code)
	}
	close(release)
	if rec := <-first; rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"path":"/first"}` {
		t.Errorf("first request: %d %q", rec.Code, rec.Body.String())
	}
}

func TestPickRouteIsRefusedWithoutTheCookieOnAForeignHostOrOriginOrWithAnotherMethod(t *testing.T) {
	probe := newPickProbe(func(string) (string, bool, error) { return "/never", true, nil })

	for name, rec := range map[string]*httptest.ResponseRecorder{
		"no cookie":      probe.post(nil, "127.0.0.1:9", `{}`, false),
		"foreign host":   probe.post(nil, "192.168.1.5:4317", `{}`, true),
		"foreign origin": probe.post(map[string]string{"Origin": "https://evil.example"}, "127.0.0.1:9", `{}`, true),
	} {
		if rec.Code != http.StatusForbidden {
			t.Errorf("%s: status %d, want 403", name, rec.Code)
		}
	}
	get := httptest.NewRequest(http.MethodGet, PickPath, nil)
	get.Host = "127.0.0.1:9"
	get.AddCookie(&http.Cookie{Name: CookieName, Value: secret})
	rec := httptest.NewRecorder()
	probe.gate.ServeHTTP(rec, get)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET: status %d, want 405", rec.Code)
	}
	if rec := probe.post(nil, "127.0.0.1:9", `{"start":`, true); rec.Code != http.StatusBadRequest {
		t.Errorf("bad body: status %d, want 400", rec.Code)
	}
	if len(probe.starts) != 0 {
		t.Fatalf("a refused request opened the chooser: %q", probe.starts)
	}
}
