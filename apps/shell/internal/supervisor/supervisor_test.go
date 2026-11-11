package supervisor

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// The test binary doubles as the fake Node server and, in "parent" mode, as a
// shell that supervises a fake server, so no real Node is needed.
func TestMain(m *testing.M) {
	switch os.Getenv("SUP_ROLE") {
	case "server":
		runFakeServer()
	case "parent":
		runFakeShell()
	}
	os.Exit(m.Run())
}

func runFakeServer() {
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
	go func() {
		_, _ = io.Copy(io.Discard, os.NewFile(3, "life"))
		os.Exit(0)
	}()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/agents", func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "[]") })
	_ = http.ListenAndServe("127.0.0.1:"+os.Getenv("MISHU_PORT"), mux)
	os.Exit(1)
}

func runFakeShell() {
	sup := New(fakeConfig(nil))
	sup.Start(context.Background())
	for {
		if inst, ok := sup.Current(); ok {
			fmt.Println(inst.Pid)
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(time.Hour)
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

func ready(t *testing.T, sup *Supervisor) Instance {
	t.Helper()
	var inst Instance
	waitFor(t, "server ready", func() bool {
		var ok bool
		inst, ok = sup.Current()
		return ok
	})
	return inst
}

func TestServerBecomesReadyAndAnswers(t *testing.T) {
	sup := start(t, fakeConfig(nil))
	inst := ready(t, sup)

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
	sup := start(t, fakeConfig(nil))
	first := ready(t, sup)

	if err := syscall.Kill(first.Pid, syscall.SIGKILL); err != nil {
		t.Fatal(err)
	}
	var second Instance
	waitFor(t, "a different server instance", func() bool {
		inst, ok := sup.Current()
		second = inst
		return ok && inst.Pid != first.Pid
	})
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
	pidFile := filepath.Join(t.TempDir(), "child.pid")
	sup := New(fakeConfig([]string{"SUP_CHILD_PIDFILE=" + pidFile}))
	sup.Start(context.Background())
	inst := ready(t, sup)

	raw, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatal(err)
	}
	grandchild, _ := strconv.Atoi(strings.TrimSpace(string(raw)))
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
	pidFile := filepath.Join(t.TempDir(), "child.pid")
	sup := start(t, fakeConfig([]string{"SUP_CHILD_PIDFILE=" + pidFile}))
	first := ready(t, sup)
	raw, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatal(err)
	}
	grandchild, _ := strconv.Atoi(strings.TrimSpace(string(raw)))

	_ = syscall.Kill(first.Pid, syscall.SIGKILL)

	waitFor(t, "orphaned grandchild to be reaped by the supervisor", func() bool { return !alive(grandchild) })
}

func TestServerThatNeverAnswersIsKilledAndRetried(t *testing.T) {
	cfg := fakeConfig([]string{"SUP_HANG=1"})
	cfg.ReadyTimeout = 300 * time.Millisecond
	sup := start(t, cfg)

	waitFor(t, "two failed starts", func() bool { return sup.Restarts() >= 2 })
	if _, ok := sup.Current(); ok {
		t.Fatal("a server that never answered was reported ready")
	}
}

func TestServerExitsWhenTheShellIsKilled(t *testing.T) {
	parent := exec.Command(os.Args[0])
	parent.Env = append(os.Environ(), "SUP_ROLE=parent")
	out, err := parent.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := parent.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = parent.Process.Kill() }()

	var serverPid int
	if _, err := fmt.Fscan(out, &serverPid); err != nil {
		t.Fatalf("parent did not report a server pid: %v", err)
	}
	if !alive(serverPid) {
		t.Fatal("server is not running")
	}

	_ = parent.Process.Signal(syscall.SIGKILL)
	_ = parent.Wait()

	waitFor(t, "server to notice the dead shell", func() bool { return !alive(serverPid) })
}
