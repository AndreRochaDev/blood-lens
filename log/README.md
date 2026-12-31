# `lens.log`

Shows in blood-lens what a Blood program logs with `std.Log`. It sets up the exporter that Blood already has (`otel.http`) for a viewer on the same machine, and reports events that had to be dropped.

It needs Blood 0.0.28. For a program on another version, use `blood-lens --wrap NAME -- COMMAND`, which collects what the program prints.

## Add it to a project

In the `package.blood` of your program:

```blood
deps: [
    Dep { name: "lens.log", source: .Git { url: "https://github.com/AndreRochaDev/blood-lens", branch: "main", path: "log" }, caps: [.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio] }
    Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
    Dep { name: "otel", source: .Blood, caps: [.Clock, .Env, .Random] }
    Dep { name: "otel.http", source: .Blood, caps: [.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio] }
    Dep { name: "tls", source: .Blood, caps: [.Fs] }
]
```

In `workspace.blood`, or in `package.blood` if there is no workspace:

```blood
grants: [
    Grant { via: ["http", "schedule"], source: .Blood, caps: [.Clock] }
    Grant { via: ["http", "tls.io"], source: .Blood, caps: [.Fs, .Net] }
    Grant { via: ["lens.log", "otel.http", "log"], source: .Blood, caps: [.Clock, .Env, .Fs, .Stdio] }
]
```

Then run `blood pkg lock`. If a permission is still missing, Blood prints the exact `Grant` to add.

## Use it

```blood
fn serve(port: u16) -> u8 needs { std.Log, std.sys.Net } {
    let span = std.Log.span("start", [.Uint("port", port.to_u64())])
    std.Log.info("listening", [.Uint("port", port.to_u64())])
    span.end()
    0
}

pub fn main() -> u8 fails { otel.Error, otel.http.Error } {
    provide { std.sys.Host, std.tasks.PoolTasks } {
        let config = lens.log.settings("my-service")?
        let queue = lens.log.queue()?
        defer queue.close()
        provide { std.Log.Null, tls.Disabled, http.DnsLookup, http.ClientFetch(config.client_fetch_config()) } {
            lens.log.run<u8>(queue, config, { =>
                provide { otel.http.LogSink(queue, config.min_level) } { serve(8080) }
            })?
        }
    }
}
```

- **Keep the program in a function of its own**, like `serve` here, and set up things such as a database or an HTTP router inside it. Set up directly in the closure of `run`, the compiler refuses them: `cannot be captured by a parallel task closure`.
- **Read arguments and environment variables before `run`.** `std.sys.Env` and `std.sys.Signals` can't be used inside it either.
- **Handle errors inside the closure** if the program can fail in more than one way, for example with `try { ... } catch { ... }`. Log the error there too: a `catch` that ignores it hides why the program stopped.
- **In a forked task**, pass `span.context()` to `std.Log.span_at`. A forked task does not inherit the active span.
- **Name what failed in the attributes**, such as `http.response.status_code` with `http.route` or `url.path`, or `exception.type`. blood-lens then tells failures apart even when they all have the same message. Numbers in a message don't count: "failed with 404" and "failed with 500" are the same error.
- **For an HTTP server**, add `std.Log` to the `needs` of the layer that handles requests. If its handler returns early in many places, move the body into a function, so that one span and one log can wrap it.
- **Let the program end by itself.** When Ctrl-C or another signal ends it, up to the last tenth of a second of logs is lost, without a warning. What is left is only sent when `run` returns.
- **To log to the terminal as well**, put `log.Stderr(..)` right after `std.Log.Null`, and add the package `log`.

[`examples/shop`](../examples/shop/main.blood) is a complete program.
