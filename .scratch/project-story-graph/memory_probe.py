"""Offline allocations for bench.py. No driver initialization or database."""

import ast, csv, gc, json, random, resource, subprocess, sys, tracemalloc
from collections import defaultdict
from pathlib import Path

tree = ast.parse(Path("bench.py").read_text())
tree.body = [
    f
    for f in tree.body
    if isinstance(f, ast.FunctionDef) and f.name in ("generate", "graph", "mem")
]
exec(compile(tree, "bench.py", "exec"))


def fixture(n, h, mode):
    ns, es = generate(n, {30: 60, 100: 300, 300: 1000}[n], h)
    if mode == "fan":
        layers = [[0], range(1, 21), range(21, 41), range(41, 56), range(56, 71)]
        es = [(x, 1, y, 1) for a, b in zip(layers, layers[1:]) for x in a for y in b]
    if mode == "meta":
        ns = [(f"{i:032x}", "人物" + str(i) + "甲" * 30, f"{i:032x}") for i, _, _ in ns]
        es = [(f"{i:032x}", k, f"{j:032x}", f"{ch:032x}") for i, k, j, ch in es]
    return tuple(json.dumps(v).encode() for v in (ns, es))


def sql(query):
    return list(map(tuple, json.loads(source[int("edges" in query)])))


def probe(n, h, mode, count, trace):
    global source
    source = fixture(n, h, mode)
    gc.collect()
    if trace:
        tracemalloc.start()

    def measure():
        return (
            tracemalloc.get_traced_memory()
            if trace
            else (0, resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
        )

    base = measure()[1]
    graphs = [graph() for i in range(count)]
    gc.collect()
    live, peak = measure()
    if trace:
        tracemalloc.reset_peak()

    def path(g):
        if mode == "meta":
            return mem(g, 5, f"{5:032x}", f"{n - 1:032x}", 4)
        return mem(g, 5, 0 if mode == "fan" else 5, n - 1, 4)

    for g in graphs:
        assert not path(g)
    del g
    high = measure()[1]
    del graphs
    gc.collect()
    print(live, peak - base, high - base, measure()[0])


if __name__ == "__main__":
    if len(sys.argv) > 1:
        n, h, m, c, t = sys.argv[1:]
        probe(int(n), int(h), m, int(c), int(t))
    else:
        with open("memory.csv", "w") as f:
            w = csv.writer(f, lineterminator="\n")
            w.writerow(
                "nodes hub mode copies trial live_B build_peak_B path_peak_B residual_B rss_high_delta_B".split()
            )
            for n, h, m in [
                (n, h, m)
                for n in (30, 100, 300)
                for h in (0, 1)
                for m in ("int", "meta")
            ] + [(300, 0, "fan")]:
                for c in (1, 4):
                    for trial in range(3):

                        def run(t):
                            return list(
                                map(
                                    int,
                                    subprocess.check_output(
                                        [
                                            sys.executable,
                                            __file__,
                                            str(n),
                                            str(h),
                                            m,
                                            str(c),
                                            str(t),
                                        ]
                                    ).split(),
                                )
                            )

                        w.writerow([n, h, m, c, trial, *run(1), run(0)[2]])
