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

type front struct {
	cfg       config
	log       *slog.Logger
	lock      *lock.Lock
	sup       *supervisor.Supervisor
	proxyAddr net.Addr
	httpSrv   *http.Server
	launchURL string
	stateFile string
	folders   lateFolderPicker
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
		select {
		case <-signals:
		case <-f.sup.GaveUp():
		}
		return f.finish()
	}
	if err := runWindow(f, signals); err != nil {
		f.log.Error("window failed", "error", err)
		f.shutdown()
		return 1
	}
	return f.finish()
}

func (f *front) finish() int {
	f.shutdown()
	if err := f.startupError(); err != nil {
		fmt.Fprintln(os.Stderr, "mishu:", err)
		return 1
	}
	return 0
}

func (f *front) startupError() error {
	if err := f.sup.Err(); err != nil {
		return fmt.Errorf("the server cannot start (%w); quit the other Mishu using %s and open Mishu again", err, f.cfg.dataDir)
	}
	return nil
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
		Env:  serverEnv(cfg, os.Environ()),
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
	}, func(safeMode bool) { f.sup.Restart(supervisor.RestartRequest{SafeMode: safeMode}) }, f.log, proxy.WithFolderPicker(f.folders.pick))
	f.httpSrv = &http.Server{Handler: front}
	go func() {
		if err := f.httpSrv.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
			f.log.Error("front door stopped", "error", err)
		}
	}()
	f.sup.Start(context.Background())
	return f, nil
}

func serverEnv(cfg config, inherited []string) []string {
	env := append([]string{"MISHU_WEB_DIR=" + cfg.webDir, "MISHU_LOGIN_ENV=1", "MISHU_SHELL=1"}, inherited...)
	return append(env, cfg.serverEnv...)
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
		f.log.Warn("encode state", "error", err)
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

func (f *front) serverURL() (string, bool) {
	inst, ok := f.sup.Current()
	if !ok {
		return "", false
	}
	return inst.ServerURL().String(), true
}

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
