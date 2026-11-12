package proxy

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"sync"
)

const (
	CookieName  = "mishu_shell"
	EnterPath   = "/__mishu/enter"
	RestartPath = "/__mishu/restart"
	PickPath    = "/__mishu/pick-folder"

	restartBodyLimit = 1 << 10
)

// ErrNoPicker means the shell has no native folder chooser, as when it runs without a window.
var ErrNoPicker = errors.New("this shell has no native folder chooser")

// A FolderPicker returns the chosen folder, or "" when the user cancelled.
type FolderPicker func(start string) (string, error)

type Option func(*gate)

func WithFolderPicker(pick FolderPicker) Option {
	return func(g *gate) { g.pick = pick }
}

func NewSecret() (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw), nil
}

type Target func() (*url.URL, bool)

const startingPage = `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="1"><title>Mishu</title><body style="font:14px system-ui;color:#656d76;display:grid;place-items:center;height:100vh;margin:0">Starting Mishu...`

type gate struct {
	secret  string
	target  Target
	log     *slog.Logger
	restart func(safeMode bool)
	pick    FolderPicker
	picking sync.Mutex
	forward *httputil.ReverseProxy
}

func New(secret string, target Target, restart func(safeMode bool), log *slog.Logger, options ...Option) http.Handler {
	g := &gate{secret: secret, target: target, restart: restart, log: log}
	for _, option := range options {
		option(g)
	}
	g.forward = &httputil.ReverseProxy{
		Rewrite:       g.rewrite,
		FlushInterval: -1,
		Transport:     &http.Transport{DisableCompression: true, Proxy: nil},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			startingResponse(w, http.StatusBadGateway)
		},
	}
	return g
}

func startingResponse(w http.ResponseWriter, status int) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Retry-After", "1")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(startingPage))
}

func (g *gate) matches(candidate string) bool {
	return subtle.ConstantTimeCompare([]byte(candidate), []byte(g.secret)) == 1
}

func loopbackHost(host string) bool {
	name, _, err := net.SplitHostPort(host)
	if err != nil {
		name = host
	}
	return name == "127.0.0.1" || name == "localhost"
}

func isUpgrade(r *http.Request) bool {
	return strings.EqualFold(r.Header.Get("Upgrade"), "websocket")
}

func loopbackOrigin(origin string) bool {
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	return loopbackHost(u.Host)
}

func (g *gate) logPageRequest(r *http.Request) {
	if r.URL.Path == EnterPath || r.URL.Path == "/" {
		g.log.Info("page request", "path", r.URL.Path, "webkit", strings.Contains(r.UserAgent(), "AppleWebKit"))
	}
}

func (g *gate) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	g.logPageRequest(r)
	if !loopbackHost(r.Host) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	if r.URL.Path == EnterPath {
		g.enter(w, r)
		return
	}
	cookie, err := r.Cookie(CookieName)
	if err != nil || !g.matches(cookie.Value) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	if isUpgrade(r) && !loopbackOrigin(r.Header.Get("Origin")) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	if r.URL.Path == RestartPath {
		g.requestRestart(w, r)
		return
	}
	if r.URL.Path == PickPath {
		g.requestPick(w, r)
		return
	}
	if _, ok := g.target(); !ok {
		startingResponse(w, http.StatusServiceUnavailable)
		return
	}
	g.forward.ServeHTTP(w, r)
}

func (g *gate) requestRestart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !loopbackOrigin(r.Header.Get("Origin")) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	var body struct {
		SafeMode bool `json:"safeMode"`
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, restartBodyLimit))
	if err == nil && len(raw) > 0 {
		err = json.Unmarshal(raw, &body)
	}
	if err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	g.log.Info("restart requested", "safeMode", body.SafeMode)
	g.restart(body.SafeMode)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusAccepted)
	_, _ = w.Write([]byte(`{"ok":true}`))
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func (g *gate) requestPick(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !loopbackOrigin(r.Header.Get("Origin")) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	var body struct {
		Start string `json:"start"`
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, restartBodyLimit))
	if err == nil && len(raw) > 0 {
		err = json.Unmarshal(raw, &body)
	}
	if err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if g.pick == nil {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"error": ErrNoPicker.Error()})
		return
	}
	if !g.picking.TryLock() {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "a folder chooser is already open"})
		return
	}
	defer g.picking.Unlock()
	path, err := g.pick(body.Start)
	if errors.Is(err, ErrNoPicker) {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"error": err.Error()})
		return
	}
	if err != nil {
		g.log.Warn("folder chooser failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "the folder chooser failed"})
		return
	}
	if path == "" {
		writeJSON(w, http.StatusOK, map[string]any{"path": nil})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"path": path})
}

func (g *gate) enter(w http.ResponseWriter, r *http.Request) {
	if !g.matches(r.URL.Query().Get("s")) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name:     CookieName,
		Value:    g.secret,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
	})
	http.Redirect(w, r, "/", http.StatusFound)
}

func (g *gate) rewrite(pr *httputil.ProxyRequest) {
	target, ok := g.target()
	if !ok {
		return
	}
	pr.SetURL(target)
	pr.Out.Host = target.Host
	pr.Out.Header.Del("Cookie")
	for _, c := range pr.In.Cookies() {
		if c.Name != CookieName {
			pr.Out.AddCookie(c)
		}
	}
	pr.Out.Header.Del("Origin")
}
