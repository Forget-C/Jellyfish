import random, time, os, shutil, hashlib, json, threading, csv, statistics, sys
from concurrent.futures import ThreadPoolExecutor
from collections import defaultdict
import pymysql, neo4j

pw = open("/private/tmp/jfgraph79/pw").read().strip()


def connect():
    return pymysql.connect(
        host="127.0.0.1",
        port=43971,
        user="root",
        password=pw,
        database="g",
        autocommit=True,
        read_timeout=5,
    )


driver = neo4j.GraphDatabase.driver(
    "bolt://127.0.0.1:43972", auth=("neo4j", pw), max_connection_pool_size=5
)
local = threading.local()


def db():
    if not hasattr(local, "conn"):
        local.conn = connect()
    return local.conn


def sql(q, *args):
    with db().cursor() as c:
        c.execute(q, args or None)
        return list(c.fetchall())


def cy(q, **params):
    with driver.session(database="neo4j") as s:
        return [tuple(x) for x in s.run(neo4j.Query(q, timeout=5), **params)]


def space():
    assert shutil.disk_usage(".").free > 6 * 2**30


def generate(n, m, h):
    r = random.Random(4801 + h)
    nodes = [(i, "林先生" if i in (1, 2) else str(i), i % 7) for i in range(n)]
    edges = [
        (0, 1, 1),
        (1, 2, 3),
        (3, 3, 4),
        (0, 1, 2),
        (2, 2, 3),
        (1, 4, 4),
        (2, 4, 4),
        (4, 2, 1),
        (1, 3, 3),
    ]
    seen = set(edges)
    while len(edges) < m:
        a, b = r.sample(range(5, n - 1), 2)
        e = a, r.randint(1, 4), 5 if h and r.random() < 0.45 else b
        if e[0] != e[-1] and e not in seen:
            edges.append(e)
            seen.add(e)
    return nodes, [(*e, i % (n // 3 if n != 300 else 80)) for i, e in enumerate(edges)]


def setup():
    for t in ["edges", "nodes"]:
        sql("drop table if exists " + t)
    sql(
        "create table nodes(p int,id int,name varchar(40),asset int,primary key(p,id),key(p,name))"
    )
    sql(
        "create table edges(p int,a int,k int,b int,ch int,primary key(p,a,k,b),key(p,b,k,a))"
    )
    cy(
        "CREATE CONSTRAINT node_key IF NOT EXISTS FOR (n:N) REQUIRE (n.p,n.id) IS UNIQUE"
    )
    cy("CREATE INDEX names IF NOT EXISTS FOR (n:N) ON (n.p,n.name)")


def load(nodes, edges):
    space()
    sql("delete from edges")
    sql("delete from nodes")
    cy("MATCH (n:N) DETACH DELETE n")
    with db().cursor() as c:
        for p in [1, 2]:
            c.executemany(
                "insert into nodes values (%s,%s,%s,%s)", [(p, *x) for x in nodes]
            )
            c.executemany(
                "insert into edges values (%s,%s,%s,%s,%s)", [(p, *x) for x in edges]
            )
            cy(
                "UNWIND $rows AS x CREATE (:N {p:$p,id:x[0],name:x[1],asset:x[2]})",
                rows=nodes,
                p=p,
            )
            if edges:
                cy(
                    "UNWIND $rows AS x MATCH (a:N {p:$p,id:x[0]}),(b:N {p:$p,id:x[2]}) CREATE (a)-[:R {k:x[1],ch:x[3]}]->(b)",
                    rows=edges,
                    p=p,
                )


def graph():
    adj = defaultdict(list)
    rev = defaultdict(list)
    for a, k, b, ch in sql("select a,k,b,ch from edges where p=1"):
        adj[a].append((b, k, ch))
        rev[b].append((a, k, ch))
    return sql("select id,name,asset from nodes where p=1"), adj, rev


def mem(g, q, x, y, d):
    ns, a, b = g
    if q == 1:
        return [(i, v) for i, n, v in ns if n == "林先生"]
    if q == 2:
        return [(x, k, j) for j, k, c in a[x]] + [(j, k, x) for j, k, c in b[x]]
    if q == 3:
        return [
            (j,)
            for j, k, c in a[x]
            if k == 4 and any(z == j and t == 4 for z, t, _ in a[y])
        ]
    if q == 4:
        return list(
            {
                (l,)
                for i, k, _ in a[x]
                if k == 1
                for j, t, _ in a[i]
                if t == 2
                for l, u, _ in a[j]
                if u == 3
            }
        )
    if q == 5:
        paths = [(x,)]
        for _ in range(d):
            paths = [
                p + (j,) for p in paths for j, k, c in a[p[-1]] if j not in p and k <= 3
            ]
            hit = [p for p in paths if p[-1] == y]
            if hit:
                return hit
        return []
    if q == 6:
        return [(c,) for j, k, c in a[x] if j == y]
    return [(j, c) for j, k, c in a[x] if k == 2]


def query(s, q, x, y, d, g=None):
    if s == "B":
        return mem(g, q, x, y, d)
    if s == "A":
        if q == 1:
            return sql("select id,asset from nodes where p=1 and name='林先生'")
        if q == 2:
            return sql(
                "select a,k,b from edges where p=1 and a=%s union all select a,k,b from edges where p=1 and b=%s",
                x,
                x,
            )
        if q == 3:
            return sql(
                "select a.b from edges a join edges b on a.b=b.b where a.p=1 and b.p=1 and a.a=%s and b.a=%s and a.k=4 and b.k=4",
                x,
                y,
            )
        if q == 4:
            return sql(
                "select distinct c.b from edges a join edges b on a.b=b.a join edges c on b.b=c.a where a.p=1 and b.p=1 and c.p=1 and a.a=%s and a.k=1 and b.k=2 and c.k=3",
                x,
            )
        if q == 5:
            rows = sql(
                "with recursive w(i,path,l) as (select %s,cast(%s as char(100)),0 union all select b,concat(path,',',b),l+1 from w join edges on a=i and p=1 where l<%s and k<=3 and not find_in_set(b,path)) select path,l from w where i=%s and l>0 order by l",
                x,
                str(x),
                d,
                y,
            )
            return [tuple(map(int, p.split(","))) for p, l in rows if l == rows[0][1]]
        if q == 6:
            return sql("select ch from edges where p=1 and a=%s and b=%s", x, y)
        return sql("select b,ch from edges where p=1 and a=%s and k=2", x)
    pre = "MATCH (a:N {p:1,id:$x})"
    if q == 5:
        rows = cy(
            f"MATCH path=(a:N {{p:1,id:$x}})-[:R*1..{d}]->(b:N {{p:1,id:$y}}) WHERE all(t IN relationships(path) WHERE t.k<=3) AND all(n IN nodes(path) WHERE single(m IN nodes(path) WHERE n=m)) RETURN [v IN nodes(path) | v.id] ORDER BY length(path)",
            x=x,
            y=y,
        )
        return [tuple(p) for (p,) in rows if len(p) == len(rows[0][0])]
    return cy(
        {
            1: "MATCH (a:N {p:1,name:'林先生'}) RETURN a.id,a.asset",
            2: pre + "-[r:R]-() RETURN startNode(r).id,r.k,endNode(r).id",
            3: pre
            + "-[:R {k:4}]->(b) WITH b MATCH (b)<-[:R {k:4}]-(:N {p:1,id:$y}) RETURN b.id",
            4: pre
            + "-[:R {k:1}]->()-[:R {k:2}]->()-[:R {k:3}]->(b) RETURN DISTINCT b.id",
            6: pre + "-[r:R]->(:N {p:1,id:$y}) RETURN r.ch",
            7: pre + "-[r:R {k:2}]->(b) RETURN b.id,r.ch",
        }[q],
        x=x,
        y=y,
    )
