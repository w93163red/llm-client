package supervisor

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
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

// runFakeShell stands in for the Go shell. Its stdin is the lifeline from
// whoever launched it, so it dies with that process the way the real server
// dies with the shell.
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

// runRunner plays the test binary: it launches a fake shell and reports the
// shell and server pids, then waits to be killed without running any cleanup.
func runRunner() {
	go func() {
		_, _ = io.Copy(io.Discard, os.Stdin)
		os.Exit(0)
	}()
	shell, serverPid, stdin, err := spawnFakeShell()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
	fmt.Println(shell.Process.Pid, serverPid)
	time.Sleep(time.Hour)
	runtime.KeepAlive(shell)
	runtime.KeepAlive(stdin)
}

func spawnFakeShell() (*exec.Cmd, int, io.WriteCloser, error) {
	shell := exec.Command(os.Args[0])
	shell.Env = append(os.Environ(), "SUP_ROLE=parent")
	stdin, err := shell.StdinPipe()
	if err != nil {
		return nil, 0, nil, err
	}
	out, err := shell.StdoutPipe()
	if err != nil {
		return nil, 0, nil, err
	}
	if err := shell.Start(); err != nil {
		return nil, 0, nil, err
	}
	var serverPid int
	if _, err := fmt.Fscan(out, &serverPid); err != nil {
		_ = shell.Process.Kill()
		return nil, 0, nil, fmt.Errorf("fake shell did not report a server pid: %w", err)
	}
	return shell, serverPid, stdin, nil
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

// leaks fails the test if a process it started is still running when the
// test ends, and kills it so the failure does not outlive the run.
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
	shell, serverPid, _, err := spawnFakeShell()
	if err != nil {
		t.Fatal(err)
	}
	l.track(shell.Process.Pid, serverPid)
	if !alive(serverPid) {
		t.Fatal("server is not running")
	}

	_ = shell.Process.Signal(syscall.SIGKILL)
	_ = shell.Wait()

	waitFor(t, "server to notice the dead shell", func() bool { return !alive(serverPid) })
}

// A test run that dies without cleanup (go test timeout, a killed runner) must
// not strand the helper processes it launched.
func TestHelpersDieWhenTheTestBinaryDies(t *testing.T) {
	l := trackLeaks(t)
	runner := exec.Command(os.Args[0])
	runner.Env = append(os.Environ(), "SUP_ROLE=runner")
	runnerStdin, err := runner.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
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

	runtime.KeepAlive(runnerStdin)
	waitFor(t, "fake shell to notice the dead runner", func() bool { return !alive(shellPid) })
	waitFor(t, "server to die with the fake shell", func() bool { return !alive(serverPid) })
}
