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

// ExitDataDirLocked is what the server exits with when another server holds
// its data dir (EXIT_DATA_DIR_LOCKED in apps/server/src/main.ts).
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

type Supervisor struct {
	cfg Config

	mu       sync.Mutex
	current  *Instance
	restarts int
	onChange func(*Instance)

	cancel context.CancelFunc
	done   chan struct{}

	failed  chan struct{}
	failure error
}

func New(cfg Config) *Supervisor {
	cfg.withDefaults()
	return &Supervisor{cfg: cfg, done: make(chan struct{}), failed: make(chan struct{})}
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

// Failed is closed when the supervisor stops retrying because the data dir
// stayed locked past LockWaitLimit. Err then says why.
func (s *Supervisor) Failed() <-chan struct{} { return s.failed }

func (s *Supervisor) Err() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.failure
}

func (s *Supervisor) loop(ctx context.Context) {
	var wait lockWait
	for ctx.Err() == nil {
		err := s.runOnce(ctx)
		s.set(nil)
		if ctx.Err() != nil {
			return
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
				close(s.failed)
				return
			}
			if wait.attempts == 1 {
				s.cfg.Log.Warn("waiting for the previous server to release the data dir", "limit", s.cfg.LockWaitLimit)
			}
		} else {
			wait = lockWait{}
			s.mu.Lock()
			s.restarts++
			s.mu.Unlock()
			s.cfg.Log.Warn("server exited, restarting", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
	}
}

// lockWait is one unbroken run of refused starts. Any other outcome ends it.
type lockWait struct {
	since    time.Time
	attempts int
}

func (w *lockWait) next(cfg Config, now time.Time) (time.Duration, error) {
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

func (s *Supervisor) runOnce(ctx context.Context) error {
	port, err := freePort()
	if err != nil {
		return err
	}
	parentLifeRead, parentLifeWrite, err := os.Pipe()
	if err != nil {
		return err
	}
	defer func() { _ = parentLifeWrite.Close() }()

	cmd := exec.Command(s.cfg.Argv[0], s.cfg.Argv[1:]...)
	cmd.Dir = s.cfg.Dir
	cmd.Env = append(s.cfg.Env,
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
		return fmt.Errorf("start %s: %w", s.cfg.Argv[0], err)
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
			return ErrDataDirLocked
		}
		return fmt.Errorf("exited before ready: %w", exitError(waitErr))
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
		return exitError(waitErr)
	case <-ctx.Done():
		s.terminate(pgid, exited)
		return ctx.Err()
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
