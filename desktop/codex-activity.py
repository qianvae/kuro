"""只旁听 Codex 生命周期。无输出、无审批决定，缺少大壮时直接结束。"""
import hashlib
import json
import os
import socket
import sys


def digest(value):
    return hashlib.sha256(json.dumps(value).encode()).hexdigest()


def message(raw):
    # PostToolUse 可能包含命令和执行结果。只按白名单生成新对象，不转发原始事件。
    if not isinstance(raw, dict):
        return
    kind = {
        "UserPromptSubmit": "start",
        "PermissionRequest": "request",
        "PostToolUse": "progress",
        "Interrupt": "interrupt",
        "SessionEnd": "end",
    }.get(raw.get("hook_event_name"))
    session = raw.get("session_id")
    if not kind or not isinstance(session, str) or not session:
        return
    event = {"kind": kind, "session": digest(session)}
    if kind != "end":
        turn = raw.get("turn_id")
        if not isinstance(turn, str) or not turn:
            return
        # 与 v0.4.1 的 Stop 使用相同摘要，同目录里的并行会话也能分别计时。
        event["key"] = digest([session, turn])
    cwd = raw.get("cwd")
    if kind in ("start", "request") and isinstance(cwd, str):
        event["project"] = os.path.basename(cwd.rstrip("/"))[:64]
    return event


if __name__ == "__main__":
    try:
        event = message(json.load(sys.stdin))
        if event:
            address = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bridge.sock")
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
                client.settimeout(0.35)
                client.connect(address)
                client.sendall(json.dumps(event).encode() + b"\n")
                client.recv(8)
    except (OSError, ValueError, TypeError, RecursionError):
        pass
