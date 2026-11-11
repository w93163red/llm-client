package proxy

import (
	"bufio"
	"bytes"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const fuzzSecret = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"

type nodeStandIn struct {
	hits         atomic.Int64
	leakedCookie atomic.Int64
}

func (n *nodeStandIn) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	n.hits.Add(1)
	for _, line := range r.Header.Values("Cookie") {
		if strings.Contains(line, fuzzSecret) {
			n.leakedCookie.Add(1)
		}
	}
	_, _ = io.WriteString(w, "node")
}

func carriesSecretCookie(req *http.Request) bool {
	for _, line := range req.Header.Values("Cookie") {
		if strings.Contains(line, fuzzSecret) {
			return true
		}
	}
	return false
}

func loopbackHostHeader(host string) bool {
	for _, name := range []string{"127.0.0.1", "localhost"} {
		if host == name || strings.HasPrefix(host, name+":") {
			return true
		}
	}
	return false
}

func onlyRequest(raw []byte) (*http.Request, bool) {
	rest := bytes.NewReader(raw)
	br := bufio.NewReader(rest)
	req, err := http.ReadRequest(br)
	if err != nil {
		return nil, false
	}
	if _, err := io.Copy(io.Discard, req.Body); err != nil {
		return nil, false
	}
	return req, br.Buffered() == 0 && rest.Len() == 0
}

type connCounter struct{ opened, closed atomic.Int64 }

func (c *connCounter) track(_ net.Conn, state http.ConnState) {
	switch state {
	case http.StateNew:
		c.opened.Add(1)
	case http.StateClosed, http.StateHijacked:
		c.closed.Add(1)
	}
}

// The server marks a connection closed only after its handler returned, so
// every forward this input caused has reached Node by then.
func (c *connCounter) settle(t *testing.T) {
	for deadline := time.Now().Add(10 * time.Second); c.closed.Load() != c.opened.Load(); time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the gate still serves a connection after 10s")
		}
	}
}

type pipeListener struct {
	conns  chan net.Conn
	closed chan struct{}
}

func newPipeListener() *pipeListener {
	return &pipeListener{conns: make(chan net.Conn), closed: make(chan struct{})}
}

func (l *pipeListener) Accept() (net.Conn, error) {
	select {
	case conn := <-l.conns:
		return conn, nil
	case <-l.closed:
		return nil, net.ErrClosed
	}
}

func (l *pipeListener) Close() error {
	close(l.closed)
	return nil
}

func (l *pipeListener) Addr() net.Addr { return &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)} }

func (l *pipeListener) dial() net.Conn {
	client, server := net.Pipe()
	l.conns <- server
	return client
}

func roundTrip(conn net.Conn, raw []byte, req *http.Request) {
	defer func() { _ = conn.Close() }()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	go func() { _, _ = conn.Write(raw) }()
	br := bufio.NewReader(conn)
	for {
		res, err := http.ReadResponse(br, req)
		if err != nil {
			return
		}
		_, _ = io.Copy(io.Discard, res.Body)
		_ = res.Body.Close()
		if res.StatusCode >= 200 || res.StatusCode == http.StatusSwitchingProtocols {
			return
		}
	}
}

func FuzzGate(f *testing.F) {
	node := &nodeStandIn{}
	back := httptest.NewServer(node)
	f.Cleanup(back.Close)
	backURL, err := url.Parse(back.URL)
	if err != nil {
		f.Fatal(err)
	}
	conns := &connCounter{}
	listener := newPipeListener()
	gate := &http.Server{
		Handler:   New(fuzzSecret, func() (*url.URL, bool) { return backURL, true }, slog.New(slog.NewTextHandler(io.Discard, nil))),
		ConnState: conns.track,
	}
	go func() { _ = gate.Serve(listener) }()
	f.Cleanup(func() { _ = gate.Close() })

	for _, seed := range []string{
		"GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
		"GET /api/agents HTTP/1.1\r\nHost: 127.0.0.1:4000\r\nCookie: mishu_shell=" + fuzzSecret + "\r\n\r\n",
		"GET /api/agents HTTP/1.1\r\nHost: localhost\r\nCookie: mishu_shell=wrong\r\n\r\n",
		"GET / HTTP/1.1\r\nHost: localhost\r\nCookie: a=1; mishu_shell=\"" + fuzzSecret + "\"; b=2\r\n\r\n",
		"GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: mishu_shell=x\r\nCookie: mishu_shell=" + fuzzSecret + "\r\n\r\n",
		"GET " + EnterPath + "?s=" + fuzzSecret + " HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
		"GET " + EnterPath + "/../api/agents?s=" + fuzzSecret + " HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
		"GET http://127.0.0.1/api/sessions HTTP/1.1\r\nHost: evil.example\r\n\r\n",
		"GET / HTTP/1.1\r\nHost: evil.example\r\nCookie: mishu_shell=" + fuzzSecret + "\r\n\r\n",
		"POST /api/sessions HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 2\r\nOrigin: http://evil.example\r\n\r\n{}",
		"POST /api/sessions HTTP/1.1\r\nHost: 127.0.0.1\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n{}\r\n0\r\n\r\n",
		"OPTIONS * HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
		"HEAD /api/events HTTP/1.0\r\n\r\n",
		"GET /api/events HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
	} {
		f.Add([]byte(seed))
	}

	f.Fuzz(func(t *testing.T, raw []byte) {
		req, ok := onlyRequest(raw)
		if !ok {
			return
		}
		hitsBefore, leaksBefore := node.hits.Load(), node.leakedCookie.Load()
		roundTrip(listener.dial(), raw, req)
		conns.settle(t)
		if node.leakedCookie.Load() != leaksBefore {
			t.Fatalf("the %s cookie reached Node:\n%q", CookieName, raw)
		}
		if node.hits.Load() == hitsBefore {
			return
		}
		if !carriesSecretCookie(req) {
			t.Fatalf("a request without the %s cookie reached Node:\n%q", CookieName, raw)
		}
		if !loopbackHostHeader(req.Host) {
			t.Fatalf("a request for host %q reached Node:\n%q", req.Host, raw)
		}
	})
}
