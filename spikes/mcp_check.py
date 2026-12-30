"""Client for the MCP spike: the official Python SDK over stdio and HTTP, plus browser-origin refusals."""
import asyncio, subprocess, sys, time, urllib.error, urllib.request
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.client.streamable_http import streamable_http_client

BIN = sys.argv[1]; results = {}
async def drive(name, streams):
    async with ClientSession(streams[0], streams[1]) as s:
        info = await s.initialize(); print(name, "protocol", getattr(info, "protocolVersion", None) or getattr(info, "protocol_version", None))
        tools = (await s.list_tools()).tools
        good = await s.call_tool("tail_logs", {"service": "api", "limit": 5})
        bad = await s.call_tool("tail_logs", {"service": "api", "limit": "many"})
        failed = lambda r: bool(getattr(r, "isError", None) or getattr(r, "is_error", None))
        results[f"{name}: list"] = [t.name for t in tools] == ["tail_logs"]
        results[f"{name}: call"] = good.content[0].text == "service=api limit=5" and not failed(good)
        results[f"{name}: bad arguments reported as a tool error"] = failed(bad)

async def main():
    async with stdio_client(StdioServerParameters(command=BIN)) as streams: await drive("stdio", streams)
    server = subprocess.Popen([BIN, "--http"]); time.sleep(0.5)
    try:
        async with streamable_http_client("http://127.0.0.1:4319/mcp") as streams: await drive("http", streams)
        for label, headers in {"foreign Origin": {"Origin": "https://evil.example"}, "rebound Host": {"Host": "evil.example"}}.items():
            req = urllib.request.Request("http://127.0.0.1:4319/mcp", b'{"jsonrpc":"2.0","id":1,"method":"ping"}',
                {"Content-Type": "application/json", "Accept": "application/json, text/event-stream", **headers})
            try: status = urllib.request.urlopen(req, timeout=5).status
            except urllib.error.HTTPError as e: status = e.code
            results[f"http: {label} refused ({status})"] = status == 403
    finally: server.terminate(); server.wait(5)

asyncio.run(asyncio.wait_for(main(), 60))
for k, v in results.items(): print("ok  " if v else "FAIL", k)
print("PASS" if results and all(results.values()) else "FAIL"); sys.exit(not all(results.values()))
