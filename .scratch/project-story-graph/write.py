from measure import *

# Paired deltas and inverses. Graph projection consumes only the changed slice.
ops = [
    (
        "insert into edges values(1,0,8,3,7)",
        "delete from edges where p=1 and a=0 and k=8",
    ),
    (
        "update nodes set name='张',asset=12 where p=1 and id=0",
        "update nodes set name='0',asset=0 where p=1 and id=0",
    ),
    (
        "delete from edges where p=1 and a=0 and b=1",
        "insert into edges values(1,0,1,1,0)",
    ),
    (
        "update edges set b=2 where p=1 and a=4 and b=1",
        "update edges set b=1 where p=1 and a=4 and b=2",
    ),
    (
        "update edges set ch=123 where p=1 and a=3 and b=4",
        "update edges set ch=2 where p=1 and a=3 and b=4",
    ),
    (
        "update planmeta set reveal=10 where id=1",
        "update planmeta set reveal=2 where id=1",
    ),
]


def init():
    sql("drop table if exists planmeta")
    sql("create table planmeta(id int primary key,reveal int,seq int)")
    sql("insert into planmeta values (1,2,0),(2,10,0)")
    cy("MATCH (v:Ver) DELETE v")
    cy("CREATE (:Ver {seq:0})")


def checkfull():
    assert sorted(sql("select p,id,name,asset from nodes")) == sorted(
        cy("match (n:N) return n.p,n.id,n.name,n.asset")
    )
    assert sorted(sql("select p,a,k,b,ch from edges")) == sorted(
        cy("match (n:N)-[r:R]->(m) return n.p,n.id,r.k,m.id,r.ch")
    )


def commit(k, z):
    db().begin()
    sql(ops[k][z])
    if k != 5:
        sql("update planmeta set seq=seq+1 where id=1")
    seq = sql("select seq from planmeta where id=1")[0][0]
    db().commit()
    return seq


def sync(k, seq):
    if k == 5:
        return
    a = [0, 0, 0, 4, 3][k]
    ns = sql("select name,asset from nodes where p=1 and id=%s", a)[0]
    es = sql("select k,b,ch from edges where p=1 and a=%s", a)
    return cy(
        """MATCH (v:Ver),(a:N {p:1,id:$id}) WHERE v.seq=$seq-1
 SET v.seq=$seq,a.name=$name,a.asset=$asset
 WITH a OPTIONAL MATCH (a)-[r:R]->() DELETE r
 WITH DISTINCT a UNWIND $rows AS e MATCH (b:N {p:1,id:e[1]})
 CREATE (a)-[:R {k:e[0],ch:e[2]}]->(b) RETURN count(*)""",
        seq=seq,
        id=a,
        name=ns[0],
        asset=ns[1],
        rows=es,
    )


def visible(s, k, seq):
    if s == "C":
        assert cy("match (v:Ver) return v.seq") == [(seq,)]
    if s == "B":
        return graph()
    if k == 1:
        return (
            sql("select name,asset from nodes where p=1 and id=0")
            if s == "A"
            else cy("match (n:N {p:1,id:0}) return n.name,n.asset")
        )
    return query(s, 2, [0, 0, 0, 4, 3, 1][k], 0, 2)


def test():
    with open("write.csv", "w", buffering=1) as f:
        w = csv.writer(f)
        for n, m in [(30, 60), (100, 300), (300, 1000)]:
            for h in (0, 1):
                ns, e = generate(n, m, h)
                load(ns, e)
                init()
                for r, order in enumerate(["ABC", "BCA", "CAB"]):
                    for s in order:
                        space()
                        if s == "C":
                            cy(
                                "match (v:Ver) set v.seq=$s",
                                s=sql("select seq from planmeta where id=1")[0][0],
                            )
                        for k in range(6):
                            for i in range(-10, 50):
                                t = clock()
                                seq = commit(k, i % 2)
                                u = clock()
                                if s == "C":
                                    sync(k, seq)
                                v = clock()
                                res = visible(s, k, seq)
                                end = clock()
                                if i >= 0:
                                    w.writerow(
                                        [
                                            n,
                                            h,
                                            r,
                                            s,
                                            k + 1,
                                            i % 2,
                                            *[
                                                round((j - t) * 1000, 4)
                                                for j in (u, v, end)
                                            ],
                                        ]
                                    )
                                if i in (-10, -9):
                                    if s == "C":
                                        checkfull()
                                    if k == 5:
                                        assert sql(
                                            "select reveal from planmeta order by id"
                                        ) == [(10 if i % 2 == 0 else 2,), (10,)]
                                    if s == "B":
                                        assert res == graph()
                        checkfull()
                    print(n, h, r, flush=True)


if __name__ == "__main__":
    test()
