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

const firstExtraFD = 3

type ExitCode int

const ExitDataDirLocked ExitCode = 3

var ErrDataDirLocked = errors.New("another Mishu server still holds the data dir")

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

	LockRetryMin  time.Duration
	LockRetryMax  time.Duration
	LockWaitLimit time.Duration

	StartCrashLimit int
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
	if c.LockRetryMin == 0 {
		c.LockRetryMin = 500 * time.Millisecond
	}
	if c.LockRetryMax == 0 {
		c.LockRetryMax = 5 * time.Second
	}
	if c.LockWaitLimit == 0 {
		c.LockWaitLimit = time.Minute
	}
	if c.StartCrashLimit == 0 {
		c.StartCrashLimit = 3
	}
	if c.Out == nil {
		c.Out = io.Discard
	}
	if c.Log == nil {
		c.Log = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
}

type Instance struct {
	Port int
	Pid  int
}

type RestartRequest struct{ SafeMode bool }

type Supervisor struct {
	cfg Config

	mu            sync.Mutex
	current       *Instance
	restarts      int
	startFailures int
	pending       *RestartRequest
	cancelRun     context.CancelFunc
	wake          chan struct{}
	onChange      func(*Instance)

	cancel context.CancelFunc
	done   chan struct{}

	gaveUp  chan struct{}
	failure error
}

func New(cfg Config) *Supervisor {
	cfg.withDefaults()
	return &Supervisor{cfg: cfg, done: make(chan struct{}), gaveUp: make(chan struct{}), wake: make(chan struct{}, 1)}
}

func (s *Supervisor) OnChange(fn func(*Instance)) { s.onChange = fn }

func (s *Supervisor) Current() (Instance, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.current == nil {
		return Instance{}, false
	}
	return *s.current, true
}

func (s *Supervisor) Restarts() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.restarts
}

func (s *Supervisor) StartFailures() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.startFailures
}

// Restart replaces the running server on purpose. It is not a crash: nothing is
// counted and the back-off delay is skipped. It works while the server is hung
// or still starting, because the supervisor ends the process from outside.
func (s *Supervisor) Restart(req RestartRequest) {
	s.mu.Lock()
	s.pending = &req
	cancel := s.cancelRun
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

func (s *Supervisor) plan(cancel context.CancelFunc) []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cancelRun = cancel
	request := s.pending
	s.pending = nil
	select {
	case <-s.wake:
	default:
	}
	switch {
	case request != nil && request.SafeMode:
		return []string{"MISHU_SAFE_MODE=1"}
	case request != nil:
		return []string{"MISHU_SAFE_MODE=0"}
	case s.startFailures >= s.cfg.StartCrashLimit:
		s.cfg.Log.Warn("starting in safe mode after repeated start crashes", "crashes", s.startFailures)
		return []string{"MISHU_SAFE_MODE=1", "MISHU_START_CRASHES=" + strconv.Itoa(s.startFailures)}
	}
	return nil
}

func (s *Supervisor) Start(ctx context.Context) {
	ctx, s.cancel = context.WithCancel(ctx)
	go func() {
		defer close(s.done)
		s.loop(ctx)
	}()
}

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

func (s *Supervisor) GaveUp() <-chan struct{} { return s.gaveUp }

func (s *Supervisor) Err() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.failure
}

func (s *Supervisor) loop(ctx context.Context) {
	var wait refusalStreak
	for ctx.Err() == nil {
		runCtx, cancel := context.WithCancel(ctx)
		reached, err := s.runOnce(runCtx, s.plan(cancel))
		restarted := runCtx.Err() != nil
		cancel()
		s.set(nil)
		if ctx.Err() != nil {
			return
		}
		if restarted {
			wait = refusalStreak{}
			s.cfg.Log.Info("server restarted on request")
			continue
		}
		delay := s.cfg.RestartDelay
		if errors.Is(err, ErrDataDirLocked) {
			var giveUp error
			delay, giveUp = wait.next(s.cfg, time.Now())
			if giveUp != nil {
				s.cfg.Log.Error("gave up waiting for the data dir", "error", giveUp)
				s.mu.Lock()
				s.failure = giveUp
				s.mu.Unlock()
				close(s.gaveUp)
				return
			}
			if wait.attempts == 1 {
				s.cfg.Log.Warn("waiting for the previous server to release the data dir", "limit", s.cfg.LockWaitLimit)
			}
		} else {
			wait = refusalStreak{}
			s.mu.Lock()
			s.restarts++
			if !reached {
				s.startFailures++
			}
			s.mu.Unlock()
			s.cfg.Log.Warn("server exited, restarting", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-s.wake:
		case <-time.After(delay):
		}
	}
}

type refusalStreak struct {
	since    time.Time
	attempts int
}

func (w *refusalStreak) next(cfg Config, now time.Time) (time.Duration, error) {
	if w.attempts == 0 {
		w.since = now
	}
	w.attempts++
	if waited := now.Sub(w.since); waited >= cfg.LockWaitLimit {
		return 0, fmt.Errorf("%w after %s", ErrDataDirLocked, waited.Round(time.Second))
	}
	delay := cfg.LockRetryMin
	for i := 1; i < w.attempts && delay < cfg.LockRetryMax; i++ {
		delay *= 2
	}
	return min(delay, cfg.LockRetryMax), nil
}

func freePort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer func() { _ = l.Close() }()
	return l.Addr().(*net.TCPAddr).Port, nil
}

func (s *Supervisor) runOnce(ctx context.Context, extraEnv []string) (reachedReady bool, err error) {
	port, err := freePort()
	if err != nil {
		return false, err
	}
	parentLifeRead, parentLifeWrite, err := os.Pipe()
	if err != nil {
		return false, err
	}
	defer func() { _ = parentLifeWrite.Close() }()

	cmd := exec.Command(s.cfg.Argv[0], s.cfg.Argv[1:]...)
	cmd.Dir = s.cfg.Dir
	cmd.Env = append(append(s.cfg.Env, extraEnv...),
		"MISHU_HOST=127.0.0.1",
		"MISHU_PORT="+strconv.Itoa(port),
		"MISHU_PARENT_PIPE_FD="+strconv.Itoa(firstExtraFD),
	)
	cmd.Stdout = s.cfg.Out
	cmd.Stderr = s.cfg.Out
	cmd.ExtraFiles = []*os.File{parentLifeRead}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		_ = parentLifeRead.Close()
		return false, fmt.Errorf("start %s: %w", s.cfg.Argv[0], err)
	}
	_ = parentLifeRead.Close()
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
		if exitCode(waitErr) == ExitDataDirLocked {
			return false, ErrDataDirLocked
		}
		return false, fmt.Errorf("exited before ready: %w", exitError(waitErr))
	case err := <-ready:
		if err != nil {
			s.terminate(pgid, exited)
			return false, err
		}
	}

	s.cfg.Log.Info("server ready", "port", port, "pid", pgid)
	s.mu.Lock()
	s.startFailures = 0
	s.mu.Unlock()
	s.set(&Instance{Port: port, Pid: pgid})

	select {
	case <-exited:
		killGroup(pgid, syscall.SIGKILL)
		return true, exitError(waitErr)
	case <-ctx.Done():
		s.terminate(pgid, exited)
		return true, ctx.Err()
	}
}

func exitCode(err error) ExitCode {
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		return ExitCode(exit.ExitCode())
	}
	return -1
}

func exitError(err error) error {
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

func (i Instance) ServerURL() *url.URL {
	return &url.URL{Scheme: "http", Host: net.JoinHostPort("127.0.0.1", strconv.Itoa(i.Port))}
}
