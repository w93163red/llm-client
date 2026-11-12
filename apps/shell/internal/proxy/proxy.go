package proxy

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
)

const (
	CookieName = "mishu_shell"
	EnterPath  = "/__mishu/enter"
)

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
	forward *httputil.ReverseProxy
}

func New(secret string, target Target, log *slog.Logger) http.Handler {
	g := &gate{secret: secret, target: target, log: log}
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
	if _, ok := g.target(); !ok {
		startingResponse(w, http.StatusServiceUnavailable)
		return
	}
	g.forward.ServeHTTP(w, r)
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
