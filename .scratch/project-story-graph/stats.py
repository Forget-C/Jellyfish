import csv, math, statistics
from collections import defaultdict


def calc(f):
    a = defaultdict(list)
    for row in csv.reader(open(f + ".csv")):
        n, h, r, s, q, c = row[:6]
        a[n, h, q, c if f == "read" else "0", s, r].append(float(row[-1]))
    for n, h, q, c in sorted(set(k[:4] for k in a)):

        def group(s):
            v = [sorted(a[n, h, q, c, s, str(r)]) for r in range(3)]
            return [
                round(statistics.median(x[math.ceil(0.95 * len(x)) - 1] for x in v), 3),
                round(statistics.median(sum(v, [])), 3),
            ]

        yield [f, n, h, q, c, *sum((group(s) for s in "ABC"), [])]


with open("summary.csv", "w") as f:
    w = csv.writer(f, lineterminator="\n")
    w.writerow("group nodes hub query parallel A95 A50 B95 B50 C95 C50".split())
    for name in ["read", "write"]:
        for row in calc(name):
            w.writerow(row)
