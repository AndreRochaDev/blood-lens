<div align="center">

<img src="docs/assets/blood-lens.svg" alt="Blood Lens" width="400">

**See the logs, traces and metrics of everything running on your machine.**

[Get started](#get-started) · [Send telemetry](#send-telemetry) · [Search](#search) · [AI agents](#ai-agents) · [Design](proposal.md)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logs-dark.png">
  <img src="docs/assets/logs-light.png" alt="The page in the browser: services on the left, a live list of logs with a bar chart over time, and the details of one error">
</picture>

> [!WARNING]
> **blood-lens is early (`0.1.0`) and will change a lot, with no backward compatibility before 1.0.**
> It is tested on Linux x86-64 only. macOS on Apple Silicon is meant to work too, but nobody has checked that yet. It is made for your own machine, not for production.

blood-lens is a local viewer for [OpenTelemetry](https://opentelemetry.io) and plain log output, written in [Blood](https://github.com/anomalyco/blood). It is one program: no containers to set up, no account, no separate database.

- **Takes what you have.** Send OpenTelemetry over HTTP or gRPC, pipe a program's output in, or let blood-lens start the program for you.
- **Live in the browser.** New logs appear as they happen. Put several searches side by side and scroll them to the same time.
- **From a log to its trace.** Open an error and see the whole request as a waterfall, with the logs of each span in place.
- **In the terminal too.** Use the live view with `--tui`, or search from a script.
- **For AI agents.** Seven read-only [MCP](https://modelcontextprotocol.io) tools let an agent find an error, follow its trace and check that a fix worked.
- **Hides secrets.** Passwords, tokens and keys that it recognizes are removed before anything is stored.
- **Stays on your machine.** It listens on `127.0.0.1` only and sends nothing anywhere.

## Get started

There are no ready-made downloads yet, so build it from source. Run these commands in a terminal:

```sh
curl -fsSL https://blood-lang.org/install.sh | sh
export PATH="$HOME/.local/bin:$HOME/.blood/bin:$PATH"

git clone https://github.com/AndreRochaDev/blood-lens && cd blood-lens
mkdir -p ~/.local/bin
blood build --release lens.cli.main -o ~/.local/bin/blood-lens
blood-lens
```

Then open <http://127.0.0.1:4319>. To see something there right away, run the example shop in a second terminal, in the same directory:

```sh
blood run shop.main
```

| Platform | Status |
|---|---|
| Linux x86-64 | Tested. Needs glibc 2.27+, Clang 16+ and an Intel Haswell or AMD Zen CPU or newer |
| Linux arm64 | Not tested |
| macOS 15+ on Apple Silicon | Not tested. Needs the Xcode Command Line Tools |
| Windows | Only in Docker, see below |

### Try it in Docker

This builds blood-lens in a container and fills it with sample data. It also works on Windows, in Git Bash. The first command downloads a few gigabytes.

```sh
docker build -t blood-lens-dev:0.0.28 dev
bash dev/try.sh
```

## Send telemetry

**From a program that uses OpenTelemetry**, point it at blood-lens:

```sh
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 my-app
```

| Port | For |
|---|---|
| 4317 | OpenTelemetry over gRPC |
| 4318 | OpenTelemetry over HTTP, as Protobuf or JSON |
| 4319 | The page in the browser, and MCP at `/mcp` |

**From any other program**, collect what it prints. Lines of JSON become logs with searchable fields:

```sh
my-app 2>&1 | blood-lens --service api
blood-lens --wrap api -- my-app --port 3000
```

With a pipe, blood-lens stays open after the program ends, so you can look at what happened. Stop it with Ctrl-C. With `--wrap`, it ends with the program and keeps its exit code.

**From a Blood program**, use the `lens.log` package in [`log/`](log/). It sets up Blood's own OpenTelemetry exporter for a viewer on the same machine, and reports any events that had to be dropped. [`examples/shop`](examples/shop/main.blood) is a complete program.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/trace-dark.png">
  <img src="docs/assets/trace-light.png" alt="A trace as a waterfall: seven steps of a checkout with their durations, and the log of the declined card in the span where it happened">
</picture>

## Search

You search logs the same way on the page, in the terminal and through the agent tools:

| Write | To find |
|---|---|
| `timeout` | Words that start with "timeout" |
| `"connection reset"` | These words in a row |
| `/time.?out/i` | A regular expression |
| `level>=warn` | Warnings and worse |
| `service=api` | Logs of one service |
| `@http.status_code>=500` | Logs by the value of an attribute |
| `trace:ID` | Logs of one trace |

A space means "and". `OR`, brackets and `-` for "not" work too.

Every search also works from a second terminal while blood-lens is running:

```sh
blood-lens logs 'level>=warn timeout'   # search what is collected so far
blood-lens logs -f service=api          # follow new logs
blood-lens errors --since 15m           # different errors, with how often each happened
blood-lens traces --errors              # traces that went wrong
blood-lens metrics                      # latest values, and how they went
```

After the example shop has run, `logs` shows this. The program logged a real password:

```text
$ blood-lens logs service=shop
15:07:25.559 INFO  shop  item priced  {"item":0}  trace:4e79133ddf804afcfed5796b52174a29
15:07:25.559 INFO  shop  item priced  {"item":1}  trace:4e79133ddf804afcfed5796b52174a29
15:07:25.559 INFO  shop  item priced  {"item":2}  trace:4e79133ddf804afcfed5796b52174a29
15:07:25.559 ERROR shop  card declined  {"password":"[REDACTED]","code":51}  trace:4e79133ddf804afcfed5796b52174a29
```

No filter catches every secret. Add your own patterns with `--redact REGEX`, and look through a session before you share it.

## AI agents

Start blood-lens, then connect your agent. For Claude Code:

```sh
claude mcp add blood-lens -- blood-lens mcp
```

Agents that connect over HTTP can use `http://127.0.0.1:4319/mcp`.

| Tool | What it answers |
|---|---|
| `list_services` | Which programs report, with their error counts and response times |
| `tail_errors` | What went wrong lately, with repeats grouped |
| `query_logs` | Logs that match a search |
| `search_traces` | Slow or failed traces |
| `get_trace_waterfall` | One trace as a tree, with its logs |
| `diff_runs` | Which errors are new or gone since a change, and what became slower |
| `export_repro_bundle` | One trace as OpenTelemetry JSON, to keep as a test |

The tools only read. They are tested with the MCP Python SDK, but not yet in everyday use with an agent.

> [!NOTE]
> Logs can contain text that other people wrote, and an agent will read it. blood-lens tells agents to treat it as data, but that is no guarantee.

## Keep a session

By default, everything collected is deleted when blood-lens stops. To keep it:

```sh
blood-lens save friday.sqlite          # copy the running session to a file
blood-lens open friday.sqlite          # look at it again, without collecting anything
blood-lens --db ~/telemetry.sqlite     # or collect into a file from the start
```

`save` works up to 128 MiB. For more, start with `--db`. The oldest telemetry is deleted once it takes up more than 1 GB, which you can change with `--db-max-size`.

## Repository

| Directory | Contents |
|---|---|
| [`core/`](core/) | Decoders, search and the removal of secrets. This package can't reach the disk or the network |
| [`store/`](store/) | Storage in SQLite files, through Blood's own `bsqlite` |
| [`ingest/`](ingest/) | Receivers for OpenTelemetry, pipes and wrapped programs |
| [`web/`](web/) | The page in the browser and its API |
| [`tui/`](tui/) | The live view in the terminal |
| [`agent/`](agent/) | The MCP tools |
| [`cli/`](cli/) | The `blood-lens` program |
| [`log/`](log/), [`examples/shop/`](examples/shop/) | Logging from Blood programs |
| [`dev/`](dev/) | Build image, end-to-end checks and [how to upgrade Blood](dev/upgrading.md) |
| [`spikes/`](spikes/) | The first experiments, kept to check new Blood versions |

To run the tests, use `blood test lens.core`, or the name of another package. The project is pinned to Blood 0.0.28.

## Issues and license

Bug reports and ideas are welcome in [issues](https://github.com/AndreRochaDev/blood-lens/issues), especially from a Mac.

blood-lens is an independent project. It is not made or endorsed by the makers of Blood.

It is [MIT licensed](LICENSE).
