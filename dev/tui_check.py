"""Drives `blood-lens --tui` in a tmux terminal and checks what a person would see.

Usage: python3 dev/tui_check.py /path/to/blood-lens
Needs tmux.
"""
import os, subprocess, sys, time

BINARY = sys.argv[1]
COLS, ROWS = 110, 20
failures = 0


def check(name, ok, detail=""):
    global failures
    failures += not ok
    print(("ok    " if ok else "FAIL  ") + name + ("" if ok else "\n" + str(detail)))


def tmux(*args):
    return subprocess.run(["tmux", "-L", "tui-check", *args], capture_output=True, text=True, check=False).stdout


def running():
    """The process IDs of the program under test."""
    return subprocess.run(["pgrep", "-r", "D,R,S", "-x", os.path.basename(BINARY)], capture_output=True, text=True, check=False).stdout


class Session:
    """A shell command in a terminal of its own, which stays open after the command ends."""

    def __init__(self, command):
        tmux("kill-server")
        time.sleep(0.2)
        tmux("-f", "/dev/null", "new-session", "-d", "-x", str(COLS), "-y", str(ROWS), "bash", "-c", command + "; echo code=$?; sleep 60")

    def lines(self):
        return tmux("capture-pane", "-p").split("\n")

    def text(self):
        return "\n".join(self.lines())

    def wait_for(self, *wanted, seconds=12):
        end = time.time() + seconds
        while time.time() < end:
            if all(w in self.text() for w in wanted):
                return True
            time.sleep(0.03)
        return False

    def type(self, *keys):
        tmux("send-keys", *keys)
        time.sleep(0.25)

    def title(self):
        return tmux("display", "-p", "#{pane_title}")


# A pipe that stays open: the view must take keys while standard input is the pipe.
feed = """for i in $(seq 1 40); do echo "{\\"level\\":\\"$([ $((i % 10)) = 0 ] && echo error || echo info)\\",\\"msg\\":\\"tick $i\\",\\"user\\":\\"ann\\"}"; done; printf 'evil \\033[2J\\033]0;owned\\007 text\\n'; sleep 30"""
s = Session(f"( {feed} ) | {BINARY} --tui --service shop --port 4391")
check("piped logs show up", s.wait_for("evil"), s.text())
check("newest at the bottom, following", "live" in s.lines()[0] and "evil" in s.lines()[ROWS - 3], s.text())
check("a log cannot send commands to the terminal", "owned" not in s.title(), s.title())
s.type("/")
s.type("-l", "level>=error")
check("search while typing", "tick 40" in s.text() and "tick 39" not in s.text(), s.text())
s.type("Enter")
s.type("Up")
s.type("Enter")
check("details of the selected log", "message" in s.text() and "ann" in s.text() and "paused" in s.lines()[0], s.text())
s.type("Escape")
time.sleep(0.5)
check("Esc shows everything again", "tick 39" in s.text() and "Search:" not in s.text(), s.text())
s.type("q")
# The shell waits for the rest of the pipe, as it does with `less`, so look at our own process.
end = time.time() + 0.25
while running() and time.time() < end:
    time.sleep(0.02)
check("q ends the view within half a second", not running() and "blood-lens  http" not in s.text(), running() + s.text())

# A wrapped command: its output stays off the screen, its end is shown, Ctrl-C reaches it.
s = Session(f"{BINARY} --tui --port 4392 --wrap job -- bash -c 'echo one; echo two >&2; exit 3'")
check("the end of a wrapped command is shown", s.wait_for("job ended with exit code 3", "one", "two"), s.text())
s.type("q")
check("the view keeps the exit code of the command", s.wait_for("code=3"), s.text())

s = Session(f"{BINARY} --tui --port 4393 --wrap job --db /tmp/tui_check.sqlite -- bash -c 'trap \"echo bye; exit 7\" INT; echo up; while :; do sleep 0.1; done'")
check("a running command shows its output", s.wait_for("up"), s.text())
s.type("C-c")
check("Ctrl-C in the view stops the command and waits for it", s.wait_for("code=7"), s.text())
last = subprocess.run([BINARY, "logs", "--db", "/tmp/tui_check.sqlite"], capture_output=True, text=True).stdout
check("its last words are stored", "bye" in last, last)
for suffix in ["", "-wal", "-shm"]:
    if os.path.exists("/tmp/tui_check.sqlite" + suffix):
        os.remove("/tmp/tui_check.sqlite" + suffix)

s = Session(f"{BINARY} --tui --port 4394 --wrap nope -- /no/such/program")
check("a missing command is reported in the view", s.wait_for("cannot read from"), s.text())
s.type("q")
check("and answers 127", s.wait_for("code=127"), s.text())

s = Session(f"{BINARY} --tui --port 4395")
check("without logs it says how to send some", s.wait_for("Waiting for logs"), s.text())
subprocess.run(["kill", "-TERM", *running().split()], check=False)
check("SIGTERM gives the terminal back", s.wait_for("code=0") and "Waiting" not in s.text(), s.text())

s = Session(f"{BINARY} --tui --port 4396")
s.wait_for("Waiting for logs")
tmux("kill-server")
time.sleep(1.5)
left = [f for f in os.listdir(os.path.expanduser("~/.cache/blood-lens")) if "4396" in f]
check("it ends and cleans up when its terminal is closed", not running() and not left, running() + str(left))

out = subprocess.run([BINARY, "--tui"], capture_output=True, text=True, stdin=subprocess.DEVNULL)
check("without a terminal it says so", out.returncode == 1 and "--tui needs a terminal" in out.stderr, out)

tmux("kill-server")
print(f"{failures} failed")
sys.exit(failures != 0)
