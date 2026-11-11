package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/w93163red/llm-client/apps/shell/internal/lock"
	"github.com/w93163red/llm-client/apps/shell/internal/proxy"
	"github.com/w93163red/llm-client/apps/shell/internal/supervisor"
)

const exitLocked = 3

type state struct {
	Pid        int    `json:"pid"`
	ProxyPort  int    `json:"proxyPort"`
	LaunchURL  string `json:"launchUrl"`
	ServerPort int    `json:"serverPort"`
	ServerPid  int    `json:"serverPid"`
}

// front is everything the shell owns apart from the window.
type front struct {
	cfg       config
	log       *slog.Logger
	lock      *lock.Lock
	sup       *supervisor.Supervisor
	proxyAddr net.Addr
	httpSrv   *http.Server
	launchURL string
	stateFile string
	once      sync.Once
}

func main() {
	os.Exit(run())
}

func run() int {
	exe, err := os.Executable()
	if err != nil {
		fmt.Fprintln(os.Stderr, "mishu:", err)
		return 1
	}
	cfg, err := loadConfig(os.Getenv, exe)
	if err != nil {
		fmt.Fprintln(os.Stderr, "mishu:", err)
		return 1
	}
	f, err := startFront(cfg)
	if errors.Is(err, lock.ErrHeld) {
		fmt.Fprintln(os.Stderr, "mishu: another instance is already running")
		return exitLocked
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "mishu:", err)
		return 1
	}

	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGTERM, syscall.SIGINT)

	if cfg.headless {
		fmt.Println("MISHU_LAUNCH_URL=" + f.launchURL)
		<-signals
		f.shutdown()
		return 0
	}
	if err := runWindow(f, signals); err != nil {
		f.log.Error("window failed", "error", err)
		f.shutdown()
		return 1
	}
	f.shutdown()
	return 0
}

func startFront(cfg config) (*front, error) {
	if err := os.MkdirAll(cfg.dataDir, 0o700); err != nil {
		return nil, err
	}
	held, err := lock.Acquire(filepath.Join(cfg.dataDir, "shell.lock"))
	if err != nil {
		return nil, err
	}
	logFile, err := os.OpenFile(filepath.Join(cfg.dataDir, "shell.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		_ = held.Release()
		return nil, err
	}
	serverLog, err := os.OpenFile(filepath.Join(cfg.dataDir, "server.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		_ = held.Release()
		return nil, err
	}

	f := &front{
		cfg:       cfg,
		lock:      held,
		log:       slog.New(slog.NewTextHandler(io.MultiWriter(os.Stderr, logFile), nil)),
		stateFile: filepath.Join(cfg.dataDir, "shell-state.json"),
	}
	secret, err := proxy.NewSecret()
	if err != nil {
		_ = held.Release()
		return nil, err
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		_ = held.Release()
		return nil, err
	}
	f.proxyAddr = listener.Addr()
	f.launchURL = (&url.URL{
		Scheme:   "http",
		Host:     f.proxyAddr.String(),
		Path:     proxy.EnterPath,
		RawQuery: url.Values{"s": {secret}}.Encode(),
	}).String()

	f.sup = supervisor.New(supervisor.Config{
		Argv: cfg.argv,
		Dir:  cfg.serverCwd,
		Env:  os.Environ(),
		Out:  serverLog,
		Log:  f.log,
	})
	f.sup.OnChange(func(*supervisor.Instance) { f.writeState() })
	f.writeState()

	front := proxy.New(secret, func() (*url.URL, bool) {
		inst, ok := f.sup.Current()
		if !ok {
			return nil, false
		}
		return inst.ServerURL(), true
	})
	f.httpSrv = &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == proxy.EnterPath || r.URL.Path == "/" {
			f.log.Info("page request", "path", r.URL.Path, "webkit", strings.Contains(r.UserAgent(), "AppleWebKit"))
		}
		front.ServeHTTP(w, r)
	})}
	go func() { _ = f.httpSrv.Serve(listener) }()
	f.sup.Start(context.Background())
	return f, nil
}

func (f *front) writeState() {
	s := state{Pid: os.Getpid(), LaunchURL: f.launchURL}
	if tcp, ok := f.proxyAddr.(*net.TCPAddr); ok {
		s.ProxyPort = tcp.Port
	}
	if inst, ok := f.sup.Current(); ok {
		s.ServerPort, s.ServerPid = inst.Port, inst.Pid
	}
	raw, err := json.Marshal(s)
	if err != nil {
		return
	}
	tmp := f.stateFile + ".tmp." + strconv.Itoa(os.Getpid())
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		f.log.Warn("write state", "error", err)
		return
	}
	if err := os.Rename(tmp, f.stateFile); err != nil {
		f.log.Warn("rename state", "error", err)
	}
}

// serverURL is the current server's address, bypassing the proxy.
func (f *front) serverURL() (string, bool) {
	inst, ok := f.sup.Current()
	if !ok {
		return "", false
	}
	return inst.ServerURL().String(), true
}

// shutdown stops the proxy and the whole server process group, then frees the lock. It is safe to call twice.
func (f *front) shutdown() {
	f.once.Do(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = f.httpSrv.Shutdown(ctx)
		_ = f.httpSrv.Close()
		f.sup.Stop()
		_ = os.Remove(f.stateFile)
		_ = f.lock.Release()
	})
}
