from write import *
from verify import refs


def linked():
    load(*generate(100, 300, 1))
    init()
    refs()
    # Relation 0 -> 1/2, type 1. Collapse multiple origins and exclude unsupported assertions.
    sql("alter table proof add active int default 1")

    def publish(want):
        db().begin()
        sql("delete from edges where p=1 and a=0 and k=1")
        sql(
            "insert into edges select 1,0,1,target,min(ch) from proof where active=1 and target<>0 group by target"
        )
        sql("update planmeta set seq=seq+1 where id=1")
        seq = sql("select seq from planmeta where id=1")[0][0]
        db().commit()
        sync(0, seq)
        checkfull()
        for s in "ABC":
            rows = query(s, 2, 0, 0, 2, graph() if s == "B" else None)
            targets = sorted(b for a, k, b in rows if a == 0 and k == 1)
            assert targets == sorted(want)
            for t in targets:
                got = sql(
                    "select ch,pos from proof join evt using(ch) where target=%s and active=1 order by ch",
                    t,
                )
                assert got == want[t]
                assert query(s, 6, 0, t, 2, graph() if s == "B" else None) == [
                    (got[0][0],)
                ]

    first = [(1, 31)]
    last = [(10, 14)]
    publish({1: first, 2: last})
    sql("update proof set target=1 where ch=10")
    publish({1: first + last})
    sql("update proof set active=0 where ch=10")
    publish({1: first})
    sql("update proof set active=1,target=2 where ch=10")
    publish({1: first, 2: last})
    sql("update proof set target=0 where ch=10")
    publish({1: first})
    sql("update proof set active=0 where ch=1")
    publish({})
    assert sql("select ch from proof where is_manual=1") == [(1,)]
    sql("update proof set active=1 where ch=1")
    publish({1: first})
    sql("update evt set episode=90 where ch=1")
    publish({1: first})
    old = graph()
    sql("update planmeta set reveal=12 where id=1")
    sql("update evt set brief='误认后核实' where ch=10")
    assert graph() == old
    checkfull()
    print(
        "three paths: joined evidence, merge, split, self-loop, retraction, restore, plan PASS"
    )
    print(sql("explain select * from edges where p=1 and b=5"))
    with driver.session(database="neo4j") as s:
        print(
            s.run("EXPLAIN MATCH (a:N {p:1,id:5})-[r:R]-() RETURN r.k")
            .consume()
            .plan["args"]
            .get("string-representation")
        )
    # Timed end-to-end tasks immediately following a committed delta, including readiness check.
    qs = [1] * 4 + [2] * 5 + [3] * 3 + [4] * 2 + [5] + [6] * 3 + [7] * 2
    with open("fresh.csv", "w") as f:
        w = csv.writer(f)
        for r in range(3):
            for s in ("ABC", "BCA", "CAB")[r]:
                if s == "C":
                    cy(
                        "MATCH (v:Ver) SET v.seq=$n",
                        n=sql("select seq from planmeta where id=1")[0][0],
                    )
                for i in range(-6, 40):
                    t = clock()
                    seq = commit(0, i % 2)
                    if s == "C":
                        sync(0, seq)
                        assert cy("match (v:Ver) return v.seq") == [(seq,)]
                    run(s, qs, i, 100)
                    if i >= 0:
                        w.writerow([s, r, i, (clock() - t) * 1000])
                checkfull()


if __name__ == "__main__":
    linked()
