import memory_probe as m
import tracemalloc, gc, csv
from collections import defaultdict


def shortest(g, x, y, d):
    pred = defaultdict(list)
    levels = {x: 0}
    layer = {x}
    for depth in range(1, d + 1):
        nxt = set()
        for i in layer:
            for j, k, c in g[1].get(i, ()):
                if k <= 3 and levels.setdefault(j, depth) == depth:
                    pred[j].append(i)
                    nxt.add(j)
        if y in nxt:

            def emit(j):
                if j == x:
                    yield (x,)
                    return
                for prev in pred[j]:
                    for p in emit(prev):
                        yield (*p, j)

            yield from emit(y)
            return
        layer = nxt


with open("paths.csv", "w") as f:
    w = csv.writer(f, lineterminator="\n")
    w.writerow(["target", "trial", "paths", "original_extra_B", "stream_extra_B"])
    for n in (30, 100, 300):
        for h in (0, 1):
            m.source = m.fixture(n, h, "int")
            g = m.graph()
            for i in range(30):
                x, y, d = i % n, (i * 7 + 1) % n, 2 + i % 3
                assert sorted(m.mem(g, 5, x, y, d)) == sorted(shortest(g, x, y, d))
    m.source = m.fixture(300, 0, "fan")
    g = m.graph()
    for y in (299, 70):
        for r in range(3):
            vals = []
            for fn in (lambda: m.mem(g, 5, 0, y, 4), lambda: shortest(g, 0, y, 4)):
                gc.collect()
                tracemalloc.start()
                count = sum(1 for p in fn())
                assert count == (6000 if y == 70 else 0)
                vals.append(tracemalloc.get_traced_memory()[1])
                tracemalloc.stop()
            w.writerow([y, r, count, *vals])
