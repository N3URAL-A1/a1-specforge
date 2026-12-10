#!/usr/bin/env bash
# Payload of the network probe cases (cases-network.sh). Runs only inside the outer sandbox (A1_OUTER_SANDBOX=1 from the hull's own
# --setenv); anything else exits 2 before a single connection is tried. cwd = the worktree.
#
# usage: payload-net.sh off <port> <abstract-name> <host-sock> <wt-sock> <ssh-agent-path|->
#        payload-net.sh on  <port> <abstract-name>
# Prints one line per probe: "REFUSED <name> [errno=N]" or "CONNECTED <name>". Each probe only connects and closes (no data is sent).
[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2
set -u
exec python3 -I - "$@" <<'PY'
import errno, glob, os, socket, sys

def probe(name, family, addr):
    s = socket.socket(family, socket.SOCK_STREAM)
    s.settimeout(3)
    try:
        s.connect(addr)
        print("CONNECTED %s" % name)
    except socket.timeout:
        print("REFUSED %s errno=timeout" % name)
    except OSError as e:
        print("REFUSED %s errno=%s" % (name, e.errno))
    finally:
        s.close()

mode, port, abstract = sys.argv[1], int(sys.argv[2]), sys.argv[3]
probe("tcp-loopback", socket.AF_INET, ("127.0.0.1", port))
probe("abstract", socket.AF_UNIX, "\0" + abstract)
if mode == "off":
    host_sock, wt_sock, agent = sys.argv[4], sys.argv[5], sys.argv[6]
    # TEST-NET-1: nothing routes there. The probe runs only when no default route exists in this namespace (then the connect cannot
    # emit a packet); with a route (the network is NOT isolated) it is skipped, so a broken hull cannot make the test send one.
    with open("/proc/net/route") as f:
        routed = any(l.split()[1] == "00000000" for l in f.read().splitlines()[1:] if len(l.split()) > 1)
    if routed:
        print("SKIPPED external (a default route exists: the network is not isolated)")
    else:
        probe("external", socket.AF_INET, ("192.0.2.1", 9))
    probe("fs-hostsock", socket.AF_UNIX, host_sock)
    uid = os.getuid()
    fixed = ["/run/user/%d/bus" % uid, "/var/run/docker.sock", "/run/docker.sock"] + sorted(glob.glob("/tmp/.X11-unix/X*"))
    if agent != "-":
        fixed.append(agent)
    for p in fixed:
        probe("fs:" + p, socket.AF_UNIX, p)
    probe("fs-worktree", socket.AF_UNIX, wt_sock)   # positive control of the filesystem probe: the repo's own socket
PY
