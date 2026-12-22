from bench import *

clock = time.perf_counter


def oracle(ns, E, q, x, y, d):
    out = lambda a, k: {v for i, t, v, c in E if i == a and k == t}
    if q == 1:
        return [(i, v) for i, n, v in ns if n == "林先生"]
    if q == 2:
        return [(i, k, j) for i, k, j, c in E if x in (i, j)]
    if q == 3:
        return [(v,) for v in out(x, 4) & out(y, 4)]
    if q == 4:
        return list({(z,) for u in out(x, 1) for v in out(u, 2) for z in out(v, 3)})
    if q == 5:
        paths = []

        def visit(p):
            if len(p) > 1 and p[-1] == y:
                paths.append(p)
            elif len(p) <= d:
                for i, k, j, c in E:
                    if i == p[-1] and k < 4 and j not in p:
                        visit((*p, j))

        visit((x,))
        return [p for p in paths if len(p) == min(map(len, paths))]
    if q == 6:
        return [(c,) for i, k, j, c in E if i == x and j == y]
    return [(j, c) for i, k, j, c in E if i == x and k == 2]


def args(q, i, n):
    a, b = [(1, 2), (0, 4), (6, 5), (5, 6), (n - 1, 0)][i % 5]
    return (q, a, b, 2 + i % 3)


def check(ns, e):
    load(ns, e)
    g = graph()
    for q in range(1, 8):
        for i in range(15 if len(ns) > 1 else 1):
            p = args(q, i, len(ns))
            ref = sorted(oracle(ns, e, *p))
            for s in "ABC":
                v = sorted(query(s, *p, g))
                assert v == ref, (p, s, v[:5], ref[:5])


def run(s, qs, i, n):
    t = clock()
    g = graph() if s == "B" else None
    for j, q in enumerate(qs):
        sorted(query(s, *args(q, i + j, n), g))
    return round((clock() - t) * 1000, 4)


def measure():
    setup()
    check([], [])
    check([(0, "0", 0)], [])
    samples = [
        (n, h, *generate(n, m, h))
        for n, m in [(30, 60), (100, 300), (300, 1000)]
        for h in (0, 1)
    ]
    for n, h, ns, e in samples:
        check(ns, e)
        print("OK", n, h, hashlib.sha256(str((ns, e)).encode()).hexdigest(), flush=True)
    with open("read.csv", "w", buffering=1) as f:
        w = csv.writer(f)
        for n, h, ns, e in samples:
            load(ns, e)
            for r, order in enumerate(["ABC", "BCA", "CAB"]):
                for s in order:
                    space()
                    for q in range(1, 8):
                        for i in range(-10, 50):
                            ms = run(s, [q], i, n)
                            if i >= 0:
                                w.writerow([n, h, r, s, q, 1, ms])
                    if n == 100 or n == 300 and h:
                        for workers in (1, 4):
                            for qs in (
                                [2],
                                [1] * 4
                                + [2] * 5
                                + [3] * 3
                                + [4] * 2
                                + [5]
                                + [6] * 3
                                + [7] * 2,
                            ):
                                with ThreadPoolExecutor(workers) as pool:
                                    for i, ms in enumerate(
                                        pool.map(
                                            lambda i: run(s, qs, i, n), range(-5, 40)
                                        )
                                    ):
                                        if i >= 5:
                                            w.writerow(
                                                [n, h, r, s, 10 + len(qs), workers, ms]
                                            )
                print(n, h, r, flush=True)


if __name__ == "__main__":
    measure()
