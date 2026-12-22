from write import *
import subprocess


def refs():
    sql("drop table if exists proof,receipt,evt")
    sql("create table proof(ch int primary key, target int, is_manual int)")
    sql("create table receipt(req int primary key)")
    sql(
        "create table evt(ch int primary key, episode int, fact varchar(40), brief varchar(60),pos int)"
    )
    sql(
        "insert into evt values(1,1,'哥哥','确认亲属',31),(8,8,'交接','怀表易手',22),(10,10,'得知','林渡得知真相',14)"
    )

    def apply(req, ch, target, is_manual=0):
        db().begin()
        if sql("select req from receipt where req=%s for update", req):
            db().rollback()
            return
        sql("insert into receipt values(%s)", req)
        sql("insert into proof values(%s,%s,%s)", ch, target, is_manual)
        db().commit()

    apply(1, 1, 1)
    apply(1, 1, 1)
    apply(2, 10, 1)

    def chapters(t):
        return sql(
            "select ch,pos from proof join evt using(ch) where target=%s order by ch", t
        )

    assert chapters(1) == [(1, 31), (10, 14)]
    sql("delete from proof where ch=1")
    assert chapters(1) == [(10, 14)]
    sql("delete from proof where ch=10")
    assert not chapters(1)
    apply(3, 1, 1, 1)
    apply(4, 10, 2)
    sql("update proof set target=1 where target=2")
    assert len(chapters(1)) == 2
    sql("update proof set target=2 where ch=10 and is_manual=0")
    assert chapters(2) == [(10, 14)] and chapters(1) == [(1, 31)]
    sql("update evt set episode=11 where ch=1")
    assert chapters(1) == [(1, 31)]
    sql("update evt set episode=1 where ch=1")
    before = graph()
    sql("update evt set brief='第十章得知' where ch=10")
    sql("update planmeta set reveal=5 where id=1")
    assert sql("select pos,fact from evt where brief=%s", "第十章得知") == [
        (14, "得知")
    ]
    assert sql("select reveal from planmeta where id=2") == [(10,)]
    assert graph() == before
    print("references, receipt, transfer, outline and plan isolation OK")


def race():
    sql("drop table if exists guard")
    sql("create table guard(id int primary key,flag int)")
    sql("insert into guard values(1,0)")

    def op(i):
        db().begin()
        v = sql("select flag from guard where id=1 for update")[0][0]
        if i == 0 or mode == 0:
            if mode:
                sql("update guard set flag=%s where id=1", mode)
            if mode:
                sql("delete from proof where is_manual=0")
        if (i or mode == 0) and not v:
            sql("insert into proof values(%s,1,0)", i + 4)

    def one(i):
        op(i)
        ready.set()
        assert started.wait(5)
        db().commit()

    def two(i):
        assert ready.wait(5)
        db()
        started.set()
        op(i)
        db().commit()

    with ThreadPoolExecutor(2) as pool:
        for mode in range(3):
            for first in (0, 1):
                for _ in range(10):
                    sql("delete from proof where is_manual=0")
                    sql("update guard set flag=0")
                    ready = threading.Event()
                    started = threading.Event()
                    f = pool.submit(one, first)
                    g = pool.submit(two, 1 - first)
                    f.result()
                    g.result()
                    assert sql("select count(*) from proof") == [(1 if mode else 3,)]
    print("60 interleavings OK")


def recovery():
    old = graph()
    db().begin()
    sql(ops[0][0])
    db().close()
    del local.conn
    assert graph() == old
    t = clock()
    subprocess.run(["docker", "stop", "-t", "10", "jfgraph79n"], check=True)
    seq = commit(0, 0)
    assert old != graph()
    subprocess.run(["docker", "start", "jfgraph79n"], check=True)
    while clock() - t < 60:
        try:
            if cy("match (v:Ver) return v.seq") == [(seq - 1,)]:
                break
        except Exception:
            pass
        time.sleep(0.5)
    else:
        raise TimeoutError()
    assert sync(0, seq + 1) == [(0,)] and cy("match (v:Ver) return v.seq") == [
        (seq - 1,)
    ]
    assert sync(0, seq) == [(3,)]
    assert sync(0, seq) == [(0,)]
    checkfull()
    print("recovery seconds", clock() - t)
    t = clock()
    cy("MATCH (n:N) DETACH DELETE n")
    for p in (1, 2):
        ns = sql("select id,name,asset from nodes where p=%s", p)
        es = sql("select a,k,b,ch from edges where p=%s", p)
        cy(
            "UNWIND $rows AS x CREATE (:N {p:$p,id:x[0],name:x[1],asset:x[2]})",
            rows=ns,
            p=p,
        )
        cy(
            "UNWIND $rows AS x MATCH (a:N {p:$p,id:x[0]}),(b:N {p:$p,id:x[2]}) CREATE (a)-[:R {k:x[1],ch:x[3]}]->(b)",
            rows=es,
            p=p,
        )
    checkfull()
    print("rebuild seconds", clock() - t)


if __name__ == "__main__":
    load(*generate(100, 300, 1))
    init()
    refs()
    race()
    recovery()
