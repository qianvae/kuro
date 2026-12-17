"""Kuro 的 Codex Stop 桥。只通知本机大壮，不记录原始输入，也不改变 Codex 的决定。"""
import hashlib
import json
import os
import socket
import sys


def message():
    if len(sys.argv) == 2 and sys.argv[1] in ("--probe", "--test"):
        return {"kind": sys.argv[1][2:]}
    # 原始事件可能含整段回复。只提取白名单字段，不读 transcript_path，不保存回复或命令。
    raw = json.load(sys.stdin)
    if not isinstance(raw, dict) or raw.get("hook_event_name") != "Stop":
        return
    ids = [raw.get("session_id"), raw.get("turn_id")]
    if not all(isinstance(item, str) and item for item in ids):
        return
    cwd = raw.get("cwd")
    project = os.path.basename(cwd.rstrip("/")) if isinstance(cwd, str) else ""
    key = hashlib.sha256(json.dumps(ids).encode()).hexdigest()
    return {"kind": "stop", "key": key, "project": project[:64]}


def send():
    event = message()
    if not event:
        return False
    address = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bridge.sock")
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
        client.settimeout(0.35)
        client.connect(address)
        client.sendall(json.dumps(event).encode() + b"\n")
        return client.recv(8) == b"ok"


if __name__ == "__main__":
    try:
        delivered = send()
    except (OSError, ValueError, RecursionError):
        delivered = False
    # 只有大壮主动诊断时需要反馈失败。大壮退出时，正常 Stop 仍然空输出、成功结束。
    if len(sys.argv) > 1 and not delivered:
        sys.exit(1)
