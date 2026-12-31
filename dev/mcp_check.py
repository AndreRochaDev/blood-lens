"""Asks blood-lens questions with the official MCP client, over HTTP and over standard input, and in
both generations of the protocol: with a handshake (2025) and without one (2026).

usage: mcp_check.py BLOOD_LENS PAGE_ADDRESS OTLP_PORT TRACE_ID

A blood-lens must be running there, and TRACE_ID must be a stored trace that failed.
"""
import asyncio
import json
import os
import sys

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.client.streamable_http import streamable_http_client

lens, page, port, trace = sys.argv[1:]
failed = 0


def check(name, ok, seen=""):
    global failed
    failed += not ok
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"\n     {str(seen)[:600]}"))


async def talk(how, session, handshake):
    hello = await (session.initialize() if handshake else session.discover())
    check(f"{how}: says who it is and how to start", session.server_info.name == "blood-lens" and "tail_errors" in (session.instructions or ""), hello)
    tools = {t.name: t for t in (await session.list_tools()).tools}
    wanted = {"list_services", "tail_errors", "query_logs", "search_traces", "get_trace_waterfall", "diff_runs", "export_repro_bundle"}
    check(f"{how}: offers the seven tools and nothing else", set(tools) == wanted, sorted(tools))
    check(f"{how}: every tool says that it only reads", all(t.annotations.read_only_hint and not t.annotations.destructive_hint for t in tools.values()))
    for name, args in [("list_services", {}), ("tail_errors", {"since": "1h"}), ("query_logs", {"query": "level>=info", "limit": 5}), ("search_traces", {"errors_only": True}),
                       ("get_trace_waterfall", {"trace_id": trace}), ("diff_runs", {"after_since": "1m"}), ("export_repro_bundle", {"trace_id": trace})]:
        # The client itself checks the answer against the schema of the tool.
        answer = await session.call_tool(name, args)
        check(f"{how}: {name} answers", not answer.is_error and answer.structured_content == json.loads(answer.content[0].text), answer)
    wrong = await session.call_tool("query_logs", {"query": "a (b"})
    check(f"{how}: a mistake is explained", wrong.is_error and "never closed" in wrong.content[0].text, wrong)
    uris = [str(r.uri) for r in (await session.list_resources()).resources]
    for uri in uris:
        read = await session.read_resource(uri)
        check(f"{how}: {uri} can be read", len(read.contents[0].text) > 20, read)
    check(f"{how}: offers its resources", len(uris) == 3, uris)


async def main():
    for handshake in (True, False):
        era = "2025" if handshake else "2026"
        async with streamable_http_client(page + "/mcp") as (read, write), ClientSession(read, write) as session:
            await talk(f"http {era}", session, handshake)
        async with stdio_client(StdioServerParameters(command=lens, args=["mcp", "--port", port], env=dict(os.environ))) as (read, write), ClientSession(read, write) as session:
            await talk(f"stdio {era}", session, handshake)


asyncio.run(main())
print(f"{failed} failed")
sys.exit(failed > 0)
