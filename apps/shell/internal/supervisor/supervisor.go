// Package supervisor keeps the Node server running: it starts it in its own
// process group on a free loopback port, waits for it to answer, restarts it
// on a new port when it dies, and kills the whole group on Stop.
package supervisor

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"sync"
	"syscall"
	"time"
)

type Config struct {
	Argv []string
	Dir  string
	Env  []string
	Out  io.Writer
	Log  *slog.Logger

	ReadyPath    string
	ReadyTimeout time.Duration
	PollEvery    time.Duration
	RestartDelay time.Duration
	TermGrace    time.Duration
}

func (c *Config) withDefaults() {
	if c.ReadyPath == "" {
		c.ReadyPath = "/api/agents"
	}
	if c.ReadyTimeout == 0 {
		c.ReadyTimeout = 30 * time.Second
	}
	if c.PollEvery == 0 {
		c.PollEvery = 100 * time.Millisecond
	}
	if c.RestartDelay == 0 {
		c.RestartDelay = 500 * time.Millisecond
	}
	if c.TermGrace == 0 {
		c.TermGrace = 3 * time.Second
	}
	if c.Out == nil {
		c.Out = io.Discard
	}
	if c.Log == nil {
		c.Log = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
}

// Instance is one live server process and where it listens.
type Instance struct {
	Port int
	Pid  int
}

type Supervisor struct {
	cfg Config

	mu       sync.Mutex
	current  *Instance
	restarts int
	onChange func(*Instance)

	cancel context.CancelFunc
	done   chan struct{}
}

func New(cfg Config) *Supervisor {
	cfg.withDefaults()
	return &Supervisor{cfg: cfg, done: make(chan struct{})}
}

// OnChange is called with the new instance when one becomes ready and with nil
// when it is gone. Set it before Start.
func (s *Supervisor) OnChange(fn func(*Instance)) { s.onChange = fn }

// Current returns the ready instance, or false while the server is down.
func (s *Supervisor) Current() (Instance, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.current == nil {
		return Instance{}, false
	}
	return *s.current, true
}

// Restarts counts how many times a server process exited without Stop.
func (s *Supervisor) Restarts() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.restarts
}

func (s *Supervisor) Start(ctx context.Context) {
	ctx, s.cancel = context.WithCancel(ctx)
	go func() {
		defer close(s.done)
		s.loop(ctx)
	}()
}

// Stop ends the supervisor loop and returns once the whole process group of
// the current server is gone.
func (s *Supervisor) Stop() {
	if s.cancel == nil {
		return
	}
	s.cancel()
	<-s.done
}

func (s *Supervisor) set(inst *Instance) {
	s.mu.Lock()
	s.current = inst
	s.mu.Unlock()
	if s.onChange != nil {
		s.onChange(inst)
	}
}

func (s *Supervisor) loop(ctx context.Context) {
	for ctx.Err() == nil {
		err := s.runOnce(ctx)
		s.set(nil)
		if ctx.Err() != nil {
			return
		}
		s.mu.Lock()
		s.restarts++
		s.mu.Unlock()
		s.cfg.Log.Warn("server exited, restarting", "error", err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(s.cfg.RestartDelay):
		}
	}
}

func freePort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer func() { _ = l.Close() }()
	return l.Addr().(*net.TCPAddr).Port, nil
}

func (s *Supervisor) runOnce(ctx context.Context) error {
	port, err := freePort()
	if err != nil {
		return err
	}
	// The child owns the read end of this pipe as fd 3. We never write to it,
	// so the child sees EOF the moment this process dies for any reason,
	// including SIGKILL, and can exit instead of becoming an orphan.
	lifeRead, lifeWrite, err := os.Pipe()
	if err != nil {
		return err
	}
	defer func() { _ = lifeWrite.Close() }()

	cmd := exec.Command(s.cfg.Argv[0], s.cfg.Argv[1:]...)
	cmd.Dir = s.cfg.Dir
	cmd.Env = append(s.cfg.Env,
		"MISHU_HOST=127.0.0.1",
		"MISHU_PORT="+strconv.Itoa(port),
		"MISHU_PARENT_PIPE_FD=3",
	)
	cmd.Stdout = s.cfg.Out
	cmd.Stderr = s.cfg.Out
	cmd.ExtraFiles = []*os.File{lifeRead}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		_ = lifeRead.Close()
		return fmt.Errorf("start %s: %w", s.cfg.Argv[0], err)
	}
	_ = lifeRead.Close()
	pgid := cmd.Process.Pid

	exited := make(chan struct{})
	var waitErr error
	go func() {
		waitErr = cmd.Wait()
		close(exited)
	}()

	ready := make(chan error, 1)
	go func() { ready <- s.waitReady(ctx, port) }()

	select {
	case <-exited:
		killGroup(pgid, syscall.SIGKILL)
		return fmt.Errorf("exited before ready: %w", orNil(waitErr))
	case err := <-ready:
		if err != nil {
			s.terminate(pgid, exited)
			return err
		}
	}

	s.cfg.Log.Info("server ready", "port", port, "pid", pgid)
	s.set(&Instance{Port: port, Pid: pgid})

	select {
	case <-exited:
		killGroup(pgid, syscall.SIGKILL)
		return orNil(waitErr)
	case <-ctx.Done():
		s.terminate(pgid, exited)
		return ctx.Err()
	}
}

func orNil(err error) error {
	if err == nil {
		return errors.New("clean exit")
	}
	return err
}

func (s *Supervisor) waitReady(ctx context.Context, port int) error {
	target := "http://127.0.0.1:" + strconv.Itoa(port) + s.cfg.ReadyPath
	deadline := time.Now().Add(s.cfg.ReadyTimeout)
	client := &http.Client{Timeout: 2 * time.Second}
	for time.Now().Before(deadline) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
		if err != nil {
			return err
		}
		if res, err := client.Do(req); err == nil {
			_ = res.Body.Close()
			if res.StatusCode == http.StatusOK {
				return nil
			}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(s.cfg.PollEvery):
		}
	}
	return fmt.Errorf("no answer from %s within %s", target, s.cfg.ReadyTimeout)
}

// terminate asks the group to stop, then kills it. The direct child's exit
// does not prove its children are gone, so the group is always signalled.
func (s *Supervisor) terminate(pgid int, exited <-chan struct{}) {
	killGroup(pgid, syscall.SIGTERM)
	select {
	case <-exited:
	case <-time.After(s.cfg.TermGrace):
	}
	killGroup(pgid, syscall.SIGKILL)
	select {
	case <-exited:
	case <-time.After(s.cfg.TermGrace):
	}
}

func killGroup(pgid int, sig syscall.Signal) {
	_ = syscall.Kill(-pgid, sig)
}

// ServerURL is the loopback address of an instance.
func (i Instance) ServerURL() *url.URL {
	return &url.URL{Scheme: "http", Host: net.JoinHostPort("127.0.0.1", strconv.Itoa(i.Port))}
}
