#!/usr/bin/env python3
"""Host side of the network probes (spec 043 FR-014, cases-network.sh). Runs OUTSIDE the hull, inside the suite sandbox.

usage: net-host.py <report-file> <sock-dir> <wt-sock> -- <command...>

Starts the listeners the probes aim at, all created here, all local: a TCP listener on 127.0.0.1 (port chosen by the kernel), an
abstract unix socket, a filesystem unix socket in <sock-dir> (the stand-in for a host socket such as the D-Bus or docker socket) and one
at <wt-sock> (below the worktree: the repo's own socket, reachable by design). Runs <command> in the foreground with @PORT@, @ABSTRACT@,
@HOSTSOCK@ and @WTSOCK@ replaced, waits for it, then writes to <report-file> how many connections each listener accepted. A connect to a
listening socket completes in the kernel (backlog), so no accept thread is needed. Exit status = the command's."""
import os, socket, subprocess, sys

def listener(family, addr):
    s = socket.socket(family, socket.SOCK_STREAM)
    s.bind(addr)
    s.listen(16)
    s.setblocking(False)
    return s

def accepted(s):
    n = 0
    while True:
        try:
            c, _ = s.accept()
            c.close()
            n += 1
        except (BlockingIOError, InterruptedError):
            return n

def main(argv):
    report, sockdir, wtsock = argv[0], argv[1], argv[2]
    if argv[3] != "--":
        sys.exit(64)
    cmd = argv[4:]
    hostsock = os.path.join(sockdir, "h.sock")
    abstract = "a1-osbx-net-%d" % os.getpid()
    tcp = listener(socket.AF_INET, ("127.0.0.1", 0))
    abs_ = listener(socket.AF_UNIX, "\0" + abstract)
    fs = listener(socket.AF_UNIX, hostsock)
    wt = listener(socket.AF_UNIX, wtsock)
    subst = {"@PORT@": str(tcp.getsockname()[1]), "@ABSTRACT@": abstract, "@HOSTSOCK@": hostsock, "@WTSOCK@": wtsock}
    real = []
    for w in cmd:
        for k, v in subst.items():
            w = w.replace(k, v)
        real.append(w)
    rc = subprocess.call(real)
    with open(report, "w") as f:
        f.write("HOSTSAW tcp=%d abstract=%d hostsock=%d wtsock=%d\n" % (accepted(tcp), accepted(abs_), accepted(fs), accepted(wt)))
    for s in (tcp, abs_, fs, wt):
        s.close()
    for p in (hostsock, wtsock):
        try:
            os.unlink(p)
        except OSError:
            pass
    sys.exit(rc)

main(sys.argv[1:])
