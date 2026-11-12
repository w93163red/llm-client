package supervisor

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

func TestMain(m *testing.M) {
	switch os.Getenv("SUP_ROLE") {
	case "server":
		runFakeServer()
	case "parent":
		runFakeShell()
	case "runner":
		runRunner()
	}
	os.Exit(m.Run())
}

func runFakeServer() {
	go func() {
		_, _ = io.Copy(io.Discard, os.NewFile(3, "life"))
		os.Exit(0)
	}()
	if path := os.Getenv("SUP_ENV_LOG"); path != "" {
		line := fmt.Sprintf("%d safe=%s crashes=%s\n", os.Getpid(), os.Getenv("MISHU_SAFE_MODE"), os.Getenv("MISHU_START_CRASHES"))
		f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
		if err == nil {
			_, _ = f.WriteString(line)
			_ = f.Close()
		}
	}
	if flag := os.Getenv("SUP_CRASH_WHILE"); flag != "" {
		if _, err := os.Stat(flag); err == nil {
			os.Exit(1)
		}
	}
	if flag := os.Getenv("SUP_LOCKED_WHILE"); flag != "" {
		if _, err := os.Stat(flag); err == nil {
			os.Exit(int(ExitDataDirLocked))
		}
	}
	if code := os.Getenv("SUP_EXIT"); code != "" {
		n, _ := strconv.Atoi(code)
		os.Exit(n)
	}
	if os.Getenv("SUP_HANG") == "1" {
		time.Sleep(time.Hour)
	}
	if pidFile := os.Getenv("SUP_CHILD_PIDFILE"); pidFile != "" {
		child := exec.Command("sleep", "300")
		if err := child.Start(); err != nil {
			os.Exit(2)
		}
		_ = os.WriteFile(pidFile, []byte(strconv.Itoa(child.Process.Pid)), 0o600)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/agents", func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "[]") })
	_ = http.ListenAndServe("127.0.0.1:"+os.Getenv("MISHU_PORT"), mux)
	os.Exit(1)
}

func runFakeShell() {
	sup := New(fakeConfig(nil))
	sup.Start(context.Background())
	go func() {
		_, _ = io.Copy(io.Discard, os.Stdin)
		sup.Stop()
		os.Exit(0)
	}()
	for {
		if inst, ok := sup.Current(); ok {
			fmt.Println(inst.Pid)
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(time.Hour)
}

func runRunner() {
	go func() {
		_, _ = io.Copy(io.Discard, os.Stdin)
		os.Exit(0)
	}()
	shell, err := spawnFakeShell()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
	fmt.Println(shell.cmd.Process.Pid, shell.serverPid)
	_ = shell.cmd.Wait()
}

type fakeShell struct {
	cmd       *exec.Cmd
	serverPid int
	lifeline  io.WriteCloser
}

func spawnFakeShell() (*fakeShell, error) {
	cmd := exec.Command(os.Args[0])
	cmd.Env = append(os.Environ(), "SUP_ROLE=parent")
	lifeline, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	var serverPid int
	if _, err := fmt.Fscan(out, &serverPid); err != nil {
		_ = cmd.Process.Kill()
		return nil, fmt.Errorf("fake shell did not report a server pid: %w", err)
	}
	return &fakeShell{cmd: cmd, serverPid: serverPid, lifeline: lifeline}, nil
}

func fakeConfig(extraEnv []string) Config {
	return Config{
		Argv:         []string{os.Args[0]},
		Env:          append(append(os.Environ(), "SUP_ROLE=server"), extraEnv...),
		ReadyTimeout: 5 * time.Second,
		PollEvery:    20 * time.Millisecond,
		RestartDelay: 50 * time.Millisecond,
		TermGrace:    time.Second,
	}
}

type leaks struct{ pids []int }

func trackLeaks(t *testing.T) *leaks {
	t.Helper()
	l := &leaks{}
	t.Cleanup(func() {
		deadline := time.Now().Add(5 * time.Second)
		for _, pid := range l.pids {
			for alive(pid) && time.Now().Before(deadline) {
				time.Sleep(20 * time.Millisecond)
			}
			if alive(pid) {
				_ = syscall.Kill(pid, syscall.SIGKILL)
				t.Errorf("process %d is still running after the test", pid)
			}
		}
	})
	return l
}

func (l *leaks) track(pids ...int) { l.pids = append(l.pids, pids...) }

func start(t *testing.T, cfg Config) *Supervisor {
	t.Helper()
	sup := New(cfg)
	sup.Start(context.Background())
	t.Cleanup(sup.Stop)
	return sup
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func stillAlive(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(300 * time.Millisecond)
	for time.Now().Before(deadline) {
		if !cond() {
			t.Fatalf("%s did not stay alive", what)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func alive(pid int) bool { return syscall.Kill(pid, 0) == nil }

func ready(t *testing.T, l *leaks, sup *Supervisor) Instance {
	t.Helper()
	var inst Instance
	waitFor(t, "server ready", func() bool {
		var ok bool
		inst, ok = sup.Current()
		return ok
	})
	l.track(inst.Pid)
	return inst
}

func TestServerBecomesReadyAndAnswers(t *testing.T) {
	l := trackLeaks(t)
	sup := start(t, fakeConfig(nil))
	inst := ready(t, l, sup)

	res, err := http.Get(inst.ServerURL().String() + "/api/agents")
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("status %d", res.StatusCode)
	}
	if inst.ServerURL().Host != "127.0.0.1:"+strconv.Itoa(inst.Port) {
		t.Fatalf("server url %s is not loopback", inst.ServerURL())
	}
}

func TestKilledServerComesBackOnANewPort(t *testing.T) {
	l := trackLeaks(t)
	sup := start(t, fakeConfig(nil))
	first := ready(t, l, sup)

	if err := syscall.Kill(first.Pid, syscall.SIGKILL); err != nil {
		t.Fatal(err)
	}
	var second Instance
	waitFor(t, "a different server instance", func() bool {
		inst, ok := sup.Current()
		second = inst
		return ok && inst.Pid != first.Pid
	})
	l.track(second.Pid)
	if second.Port == first.Port {
		t.Fatalf("restarted on the same port %d", second.Port)
	}
	if got := sup.Restarts(); got != 1 {
		t.Fatalf("Restarts = %d, want 1", got)
	}
	res, err := http.Get(second.ServerURL().String() + "/api/agents")
	if err != nil {
		t.Fatalf("new port does not answer: %v", err)
	}
	_ = res.Body.Close()
}

func TestStopKillsTheWholeProcessGroup(t *testing.T) {
	l := trackLeaks(t)
	pidFile := filepath.Join(t.TempDir(), "child.pid")
	sup := New(fakeConfig([]string{"SUP_CHILD_PIDFILE=" + pidFile}))
	sup.Start(context.Background())
	inst := ready(t, l, sup)

	raw, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatal(err)
	}
	grandchild, _ := strconv.Atoi(strings.TrimSpace(string(raw)))
	l.track(grandchild)
	if !alive(grandchild) {
		t.Fatal("grandchild is not running before Stop")
	}

	sup.Stop()

	if alive(inst.Pid) {
		t.Errorf("server pid %d survived Stop", inst.Pid)
	}
	waitFor(t, "grandchild to die", func() bool { return !alive(grandchild) })
	if _, ok := sup.Current(); ok {
		t.Error("Current still reports a server after Stop")
	}
}

func TestKillingTheServerAlsoKillsItsChildren(t *testing.T) {
	l := trackLeaks(t)
	pidFile := filepath.Join(t.TempDir(), "child.pid")
	sup := start(t, fakeConfig([]string{"SUP_CHILD_PIDFILE=" + pidFile}))
	first := ready(t, l, sup)
	raw, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatal(err)
	}
	grandchild, _ := strconv.Atoi(strings.TrimSpace(string(raw)))
	l.track(grandchild)

	_ = syscall.Kill(first.Pid, syscall.SIGKILL)

	waitFor(t, "orphaned grandchild to be reaped by the supervisor", func() bool { return !alive(grandchild) })
}

func TestServerThatNeverAnswersIsKilledAndRetried(t *testing.T) {
	trackLeaks(t)
	cfg := fakeConfig([]string{"SUP_HANG=1"})
	cfg.ReadyTimeout = 300 * time.Millisecond
	sup := start(t, cfg)

	waitFor(t, "two failed starts", func() bool { return sup.Restarts() >= 2 })
	if _, ok := sup.Current(); ok {
		t.Fatal("a server that never answered was reported ready")
	}
}

func TestServerExitsWhenTheShellIsKilled(t *testing.T) {
	l := trackLeaks(t)
	shell, err := spawnFakeShell()
	if err != nil {
		t.Fatal(err)
	}
	l.track(shell.cmd.Process.Pid, shell.serverPid)
	if !alive(shell.serverPid) {
		t.Fatal("server is not running")
	}

	_ = shell.cmd.Process.Signal(syscall.SIGKILL)
	_ = shell.cmd.Wait()

	waitFor(t, "server to notice the dead shell", func() bool { return !alive(shell.serverPid) })
}

func TestClosingTheLifelineStopsTheShellAndItsServer(t *testing.T) {
	l := trackLeaks(t)
	shell, err := spawnFakeShell()
	if err != nil {
		t.Fatal(err)
	}
	l.track(shell.cmd.Process.Pid, shell.serverPid)
	exited := make(chan struct{})
	go func() {
		_ = shell.cmd.Wait()
		close(exited)
	}()
	hasExited := func() bool {
		select {
		case <-exited:
			return true
		default:
			return false
		}
	}
	stillAlive(t, "the fake shell with its lifeline open", func() bool { return !hasExited() })

	_ = shell.lifeline.Close()
	waitFor(t, "the fake shell to exit", hasExited)

	waitFor(t, "server to stop with the shell", func() bool { return !alive(shell.serverPid) })
}

func TestHelpersDieWhenTheTestBinaryDies(t *testing.T) {
	l := trackLeaks(t)
	runner := exec.Command(os.Args[0])
	runner.Env = append(os.Environ(), "SUP_ROLE=runner")
	runnerLifeline, err := runner.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = runnerLifeline.Close() })
	out, err := runner.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := runner.Start(); err != nil {
		t.Fatal(err)
	}
	l.track(runner.Process.Pid)

	var shellPid, serverPid int
	if _, err := fmt.Fscan(out, &shellPid, &serverPid); err != nil {
		t.Fatalf("runner did not report its helper pids: %v", err)
	}
	l.track(shellPid, serverPid)

	_ = runner.Process.Signal(syscall.SIGKILL)
	_ = runner.Wait()

	waitFor(t, "fake shell to notice the dead runner", func() bool { return !alive(shellPid) })
	waitFor(t, "server to die with the fake shell", func() bool { return !alive(serverPid) })
}

type syncBuffer struct {
	mu  sync.Mutex
	buf strings.Builder
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func logged(cfg *Config) *syncBuffer {
	out := &syncBuffer{}
	cfg.Log = slog.New(slog.NewTextHandler(out, nil))
	return out
}

func TestLockedExitIsWaitedOutAndNotCountedAsACrash(t *testing.T) {
	l := trackLeaks(t)
	held := filepath.Join(t.TempDir(), "held")
	if err := os.WriteFile(held, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := fakeConfig([]string{"SUP_LOCKED_WHILE=" + held})
	cfg.LockRetryMin = 30 * time.Millisecond
	cfg.LockRetryMax = 60 * time.Millisecond
	log := logged(&cfg)
	sup := start(t, cfg)

	time.Sleep(600 * time.Millisecond)
	if _, ok := sup.Current(); ok {
		t.Fatal("a server was reported ready while the data dir was held")
	}
	if err := os.Remove(held); err != nil {
		t.Fatal(err)
	}
	ready(t, l, sup)

	if got := sup.Restarts(); got != 0 {
		t.Errorf("Restarts = %d, want 0: a refused start is not a crash", got)
	}
	out := log.String()
	if got := strings.Count(out, "waiting for the previous server to release the data dir"); got != 1 {
		t.Errorf("waiting message logged %d times, want 1\n%s", got, out)
	}
	if strings.Contains(out, "server exited, restarting") {
		t.Errorf("a refused start was logged as a crash\n%s", out)
	}
	select {
	case <-sup.GaveUp():
		t.Fatal("supervisor gave up although the data dir was released")
	default:
	}
}

func TestDataDirHeldPastTheLimitIsReportedAndStopsTheRetries(t *testing.T) {
	trackLeaks(t)
	held := filepath.Join(t.TempDir(), "held")
	if err := os.WriteFile(held, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := fakeConfig([]string{"SUP_LOCKED_WHILE=" + held})
	cfg.LockRetryMin = 20 * time.Millisecond
	cfg.LockRetryMax = 40 * time.Millisecond
	cfg.LockWaitLimit = 400 * time.Millisecond
	log := logged(&cfg)
	sup := start(t, cfg)

	select {
	case <-sup.GaveUp():
	case <-time.After(5 * time.Second):
		t.Fatal("supervisor kept waiting past LockWaitLimit")
	}
	if err := sup.Err(); !errors.Is(err, ErrDataDirLocked) {
		t.Errorf("Err = %v, want ErrDataDirLocked", err)
	}
	if got := sup.Restarts(); got != 0 {
		t.Errorf("Restarts = %d, want 0", got)
	}
	if !strings.Contains(log.String(), "gave up waiting for the data dir") {
		t.Errorf("no give-up line in the log\n%s", log.String())
	}
}

func TestOtherExitCodesStillCountAsCrashesAndRestart(t *testing.T) {
	trackLeaks(t)
	cfg := fakeConfig([]string{"SUP_EXIT=1"})
	log := logged(&cfg)
	sup := start(t, cfg)

	restartLines := func() int { return strings.Count(log.String(), "server exited, restarting") }
	waitFor(t, "two restart lines in the log", func() bool { return restartLines() >= 2 })
	if got := sup.Restarts(); got < 2 {
		t.Errorf("Restarts = %d with two restart lines logged, want at least 2", got)
	}
	if strings.Contains(log.String(), "waiting for the previous server") {
		t.Errorf("a crash was logged as waiting for the data dir\n%s", log.String())
	}
	select {
	case <-sup.GaveUp():
		t.Fatal("a crash loop must not give up")
	default:
	}
}

func TestRefusalStreakBacksOffAndCaps(t *testing.T) {
	cfg := Config{LockRetryMin: 500 * time.Millisecond, LockRetryMax: 5 * time.Second, LockWaitLimit: time.Minute}
	var wait refusalStreak
	now := time.Unix(0, 0)
	var got []time.Duration
	for range 6 {
		delay, err := wait.next(cfg, now)
		if err != nil {
			t.Fatal(err)
		}
		got = append(got, delay)
		now = now.Add(delay)
	}
	want := []time.Duration{500 * time.Millisecond, time.Second, 2 * time.Second, 4 * time.Second, 5 * time.Second, 5 * time.Second}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("delays = %v, want %v", got, want)
		}
	}
	if _, err := wait.next(cfg, now.Add(time.Minute)); !errors.Is(err, ErrDataDirLocked) {
		t.Fatalf("after the limit err = %v, want ErrDataDirLocked", err)
	}
}

func TestExitDataDirLockedMatchesTheServer(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "server", "src", "main.ts"))
	if err != nil {
		t.Fatal(err)
	}
	match := regexp.MustCompile(`EXIT_DATA_DIR_LOCKED = (\d+)`).FindSubmatch(raw)
	if match == nil {
		t.Fatal("apps/server/src/main.ts no longer defines EXIT_DATA_DIR_LOCKED")
	}
	if got := string(match[1]); got != strconv.Itoa(int(ExitDataDirLocked)) {
		t.Fatalf("server exits with %s when the data dir is locked, the supervisor waits on %d", got, ExitDataDirLocked)
	}
}

func lines(path string) []string {
	raw, err := os.ReadFile(path)
	if err != nil || len(raw) == 0 {
		return nil
	}
	return strings.Split(strings.TrimSpace(string(raw)), "\n")
}

func TestRestartReplacesTheServerAndIsNotACrash(t *testing.T) {
	l := trackLeaks(t)
	envLog := filepath.Join(t.TempDir(), "starts.log")
	sup := start(t, fakeConfig([]string{"SUP_ENV_LOG=" + envLog}))
	first := ready(t, l, sup)

	sup.Restart(RestartRequest{SafeMode: true})
	var second Instance
	waitFor(t, "a new server", func() bool {
		inst, ok := sup.Current()
		second = inst
		return ok && inst.Pid != first.Pid
	})
	l.track(second.Pid)
	waitFor(t, "the old server to be gone", func() bool { return !alive(first.Pid) })
	if sup.Restarts() != 0 || sup.StartFailures() != 0 {
		t.Fatalf("a requested restart was counted: restarts %d, start failures %d", sup.Restarts(), sup.StartFailures())
	}
	got := lines(envLog)
	if len(got) != 2 || !strings.HasSuffix(got[0], "safe= crashes=") || !strings.HasSuffix(got[1], "safe=1 crashes=") {
		t.Fatalf("start lines = %q, want a plain start then one with MISHU_SAFE_MODE=1", got)
	}

	sup.Restart(RestartRequest{SafeMode: false})
	waitFor(t, "the third start", func() bool { return len(lines(envLog)) == 3 })
	if last := lines(envLog)[2]; !strings.HasSuffix(last, "safe=0 crashes=") {
		t.Fatalf("restart normally started with %q, want MISHU_SAFE_MODE=0", last)
	}
	third := ready(t, l, sup)
	if third.Pid == second.Pid {
		t.Fatal("the safe-mode server was not replaced")
	}
}

func TestRestartEndsAServerThatNeverAnswers(t *testing.T) {
	trackLeaks(t)
	envLog := filepath.Join(t.TempDir(), "starts.log")
	cfg := fakeConfig([]string{"SUP_HANG=1", "SUP_ENV_LOG=" + envLog})
	cfg.ReadyTimeout = time.Minute
	sup := start(t, cfg)
	waitFor(t, "the hung start", func() bool { return len(lines(envLog)) == 1 })
	var hungPid int
	_, _ = fmt.Sscan(lines(envLog)[0], &hungPid)
	t.Cleanup(func() { _ = syscall.Kill(hungPid, syscall.SIGKILL) })

	sup.Restart(RestartRequest{})
	waitFor(t, "the hung server to be killed and a new one started", func() bool { return !alive(hungPid) && len(lines(envLog)) == 2 })
	if sup.Restarts() != 0 || sup.StartFailures() != 0 {
		t.Fatalf("a requested restart was counted: restarts %d, start failures %d", sup.Restarts(), sup.StartFailures())
	}
}

func TestRepeatedStartCrashesLeadToASafeModeStartAndAGoodStartClearsThem(t *testing.T) {
	l := trackLeaks(t)
	dir := t.TempDir()
	envLog := filepath.Join(dir, "starts.log")
	crashFlag := filepath.Join(dir, "crash")
	if err := os.WriteFile(crashFlag, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := fakeConfig([]string{"SUP_ENV_LOG=" + envLog, "SUP_CRASH_WHILE=" + crashFlag})
	log := logged(&cfg)
	sup := start(t, cfg)

	waitFor(t, "the first safe-mode start", func() bool { return len(lines(envLog)) >= 4 })
	if err := os.Remove(crashFlag); err != nil {
		t.Fatal(err)
	}
	first := ready(t, l, sup)
	got := lines(envLog)
	for i, line := range got[:3] {
		if !strings.HasSuffix(line, "safe= crashes=") {
			t.Errorf("start %d = %q, want no safe mode before the limit", i+1, line)
		}
	}
	if !strings.HasSuffix(got[3], "safe=1 crashes=3") {
		t.Errorf("start 4 = %q, want MISHU_SAFE_MODE=1 and MISHU_START_CRASHES=3", got[3])
	}
	if !strings.Contains(log.String(), "starting in safe mode after repeated start crashes") {
		t.Errorf("no safe-mode line in the log\n%s", log.String())
	}
	if sup.StartFailures() != 0 {
		t.Fatalf("start failures = %d after a server became ready, want 0", sup.StartFailures())
	}

	if err := syscall.Kill(first.Pid, syscall.SIGKILL); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the restart after a crash that came after ready", func() bool { return len(lines(envLog)) > len(got) })
	l.track(ready(t, l, sup).Pid)
	if last := lines(envLog)[len(got)]; !strings.HasSuffix(last, "safe= crashes=") {
		t.Fatalf("a crash after ready restarted with %q, want a normal start", last)
	}
}

func TestAServerThatNeverAnswersCountsAsAStartCrashButALockWaitDoesNot(t *testing.T) {
	trackLeaks(t)
	hang := fakeConfig([]string{"SUP_HANG=1"})
	hang.ReadyTimeout = 200 * time.Millisecond
	sup := start(t, hang)
	waitFor(t, "two start failures", func() bool { return sup.StartFailures() >= 2 })

	flag := filepath.Join(t.TempDir(), "locked")
	if err := os.WriteFile(flag, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	locked := fakeConfig([]string{"SUP_LOCKED_WHILE=" + flag})
	locked.LockRetryMin = 20 * time.Millisecond
	waiting := start(t, locked)
	time.Sleep(400 * time.Millisecond)
	if got := waiting.StartFailures(); got != 0 {
		t.Fatalf("start failures = %d while the data dir was held, want 0", got)
	}
}

func TestCrashesAfterTheServerWasReadyNeverLeadToASafeModeStart(t *testing.T) {
	l := trackLeaks(t)
	envLog := filepath.Join(t.TempDir(), "starts.log")
	sup := start(t, fakeConfig([]string{"SUP_ENV_LOG=" + envLog}))

	for round := 1; round <= 5; round++ {
		inst := ready(t, l, sup)
		if err := syscall.Kill(inst.Pid, syscall.SIGKILL); err != nil {
			t.Fatal(err)
		}
		waitFor(t, "the next start", func() bool { return len(lines(envLog)) > round })
	}
	ready(t, l, sup)
	for i, line := range lines(envLog) {
		if !strings.HasSuffix(line, "safe= crashes=") {
			t.Errorf("start %d = %q: a crash after ready was counted as a start crash", i+1, line)
		}
	}
	if got := sup.Restarts(); got != 5 {
		t.Errorf("Restarts = %d, want 5", got)
	}
}

func TestRestartDuringTheBackOffStartsAtOnce(t *testing.T) {
	l := trackLeaks(t)
	dir := t.TempDir()
	envLog := filepath.Join(dir, "starts.log")
	crashFlag := filepath.Join(dir, "crash")
	if err := os.WriteFile(crashFlag, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := fakeConfig([]string{"SUP_ENV_LOG=" + envLog, "SUP_CRASH_WHILE=" + crashFlag})
	cfg.RestartDelay = time.Minute
	sup := start(t, cfg)
	waitFor(t, "the first start to crash", func() bool { return len(lines(envLog)) == 1 && sup.Restarts() == 1 })
	if err := os.Remove(crashFlag); err != nil {
		t.Fatal(err)
	}

	sup.Restart(RestartRequest{SafeMode: true})
	inst := ready(t, l, sup)
	if inst.Pid == 0 {
		t.Fatal("no server")
	}
	got := lines(envLog)
	if len(got) != 2 || !strings.HasSuffix(got[1], "safe=1 crashes=") {
		t.Fatalf("start lines = %q, want the crash and then a safe-mode start without waiting the minute", got)
	}
}
