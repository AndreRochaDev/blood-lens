"""Client for the SSE spike: delivery latency, ordering, and isolation from a client that stops reading."""
import socket, statistics, sys, threading, time

def connect(rcvbuf=None):
    s = socket.socket()
    if rcvbuf: s.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, rcvbuf)  # must precede connect
    s.connect(("127.0.0.1", 4319)); s.settimeout(5)
    s.sendall(b"GET /api/v1/stream/logs HTTP/1.1\r\nHost: x\r\nAccept: text/event-stream\r\n\r\n")
    return s

def read(seconds, out):
    s = connect(); buf = b""; end = time.time() + seconds
    while time.time() < end:
        chunk = s.recv(65536); now = time.time_ns()
        if not chunk: out["closed"] = True; break
        buf += chunk
        *lines, buf = buf.split(b"\n")
        for line in lines:
            if line.startswith(b"HTTP/1.1") : out["status"] = line.decode().strip()
            if line.lower().startswith(b"content-type"): out["type"] = line.decode().strip()
            if line.startswith(b"data: "):
                seq, sent = line[6:].split()[:2]; out["seq"].append(int(seq)); out["ms"].append((now - int(sent)) / 1e6)
    s.close()

seconds = float(sys.argv[1]) if len(sys.argv) > 1 else 10
stalled = connect(4096)  # never read again
outs = [dict(seq=[], ms=[]) for _ in range(3)]
ts = [threading.Thread(target=read, args=(seconds, o)) for o in outs]
[t.start() for t in ts]; [t.join() for t in ts]
ok = True
for i, o in enumerate(outs):
    gaps = sum(b - a != 1 for a, b in zip(o["seq"], o["seq"][1:])); ms = sorted(o["ms"])
    print(f"client {i}: {o.get('status')} | {o.get('type')} | frames={len(ms)} gaps={gaps} "
          f"p50={statistics.median(ms):.2f}ms p99={ms[int(len(ms)*.99)]:.2f}ms max={ms[-1]:.2f}ms closed={o.get('closed', False)}")
    ok &= gaps == 0 and ms[int(len(ms) * .99)] < 50 and not o.get("closed")
print("PASS" if ok else "FAIL"); sys.exit(not ok)
