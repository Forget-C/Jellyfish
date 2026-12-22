from measure import *
import resource


def extend(ns, E):
    # Reach a venue through two different organizations
    a = sql(
        "select b.b from edges a join edges b on a.p=b.p and a.b=b.a where a.p=1 and a.a=6 and a.k=2 and b.k=3 group by b.b having count(distinct a.b)>=2"
    )
    g = graph()[1]
    groups = defaultdict(set)
    for v, k, ch in g[6]:
        if k == 2:
            for u, t, c in g[v]:
                if t == 3:
                    groups[u].add(v)
    b = [(x,) for x, y in groups.items() if len(y) >= 2]
    c = cy(
        "MATCH (:N {id:6,p:1})-[:R {k:2}]->(o)-[:R {k:3}]->(v) WITH v,count(distinct o) AS n WHERE n>=2 RETURN v.id"
    )
    assert sorted(a) == sorted(b) == sorted(c) and (9,) in a
    print("two organizations OK", len(a))


def native(s, k, z):
    if k == 1:
        if s == "A":
            return sql("update nodes set asset=%s where p=1 and id=0", z)
        return cy("MATCH (a:N {p:1,id:0}) SET a.asset=$z", z=z)
    a, b = (1, 2) if z else (2, 1)
    if k == 2:
        if s == "A":
            return sql("update edges set b=%s where p=1 and a=4 and k=2", b)
        return cy(
            "MATCH (a:N {p:1,id:4})-[r:R {k:2}]->(),(b:N {p:1,id:$b}) CREATE (a)-[:R {k:2,ch:r.ch}]->(b) DELETE r",
            b=b,
        )
    if s == "A":
        return sql(
            [
                "delete from edges where p=1 and a=0 and k=8",
                "insert into edges values(1,0,8,3,7)",
            ][z]
        )
    return cy(
        [
            "MATCH (:N {p:1,id:0})-[r:R {k:8}]->() DELETE r",
            "MATCH (a:N {p:1,id:0}),(b:N {p:1,id:3}) CREATE (a)-[:R {k:8,ch:7}]->(b)",
        ][z]
    )


def extra():
    from write import checkfull

    with open("extra.csv", "w") as f:
        w = csv.writer(f)
        for h in (0, 1):
            ns, E = generate(100, 300, h)
            keys = [(6, 2, 7), (6, 2, 8), (7, 3, 9), (8, 3, 9)]
            E = [e for e in E if e[:3] not in keys]
            E = E[:296] + [(*k, 0) for k in keys]
            load(ns, E)
            extend(ns, E)
            for r in range(3):
                for s in "AC" if r != 1 else "CA":
                    for k in range(3):
                        for i in range(-10, 50):
                            z = 1 - i % 2
                            t = clock()
                            native(s, k, z)
                            cost = clock() - t
                            if i >= 0:
                                w.writerow([h, r, s, k, z, cost * 1000])
                checkfull()
            for i in range(30):
                g = graph()
                for q in range(1, 8):
                    p = (q, 5 + i, 5 + (i * 7) % 80, 2 + i % 3)
                    expected = sorted(oracle(ns, E, *p))
                    for s in "ABC":
                        assert sorted(query(s, *p, g)) == expected, (p, s)
            print("extra OK", h, resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)


if __name__ == "__main__":
    extra()
