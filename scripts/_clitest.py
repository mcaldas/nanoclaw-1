import socket, json, sys, time
# Self-test harness: route a prompt to the cli/local messaging group (wired to the
# main agent, OneCLI-wired) and REDIRECT replies back to the cli channel so they
# print here and never get delivered to WhatsApp.
msg = sys.argv[1]
wait = int(sys.argv[2]) if len(sys.argv) > 2 else 180
addr = {"channelType": "cli", "platformId": "local", "threadId": None}
payload = {"text": msg, "to": addr, "reply_to": addr}
s = socket.socket(socket.AF_UNIX)
s.connect("data/cli.sock")
s.sendall((json.dumps(payload) + "\n").encode())
s.settimeout(5)
deadline = time.time() + wait
buf = b""
got = False
while time.time() < deadline:
    try:
        d = s.recv(8192)
    except socket.timeout:
        continue
    if not d:
        break
    buf += d
    while b"\n" in buf:
        line, buf = buf.split(b"\n", 1)
        line = line.strip()
        if not line:
            continue
        try:
            o = json.loads(line)
            t = o.get("text") if isinstance(o, dict) else None
            print("AGENT>", t if t is not None else json.dumps(o)); got = True
        except Exception:
            print("RAW>", line.decode(errors="replace")); got = True
        sys.stdout.flush()
if not got:
    print("(no reply within %ds)" % wait)
s.close()
