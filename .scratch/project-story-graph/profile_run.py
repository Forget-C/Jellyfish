from measure import *
import resource, tracemalloc


def profile():
    for n, m in [(30, 60), (100, 300), (300, 1000)]:
        for h in (0, 1):
            data = generate(n, m, h)
            t = clock()
            load(*data)
            begin = clock()
            g = graph()
            loaded = clock()
            tracemalloc.start()
            graph()
            peak = tracemalloc.get_traced_memory()[1]
            tracemalloc.stop()
            print(
                n,
                h,
                "combined_setup_ms build_ms peak_build_bytes",
                round((begin - t) * 1000, 2),
                round((loaded - begin) * 1000, 2),
                peak,
            )

            def status():
                return dict(
                    sql(
                        "show session status where Variable_name in ('Bytes_received','Bytes_sent','Questions','Rows_sent','Rows_examined')"
                    )
                )

            for s in "ABC":
                pre = status()
                t = clock()
                hits = 0
                for j in range(20):
                    grid = graph() if s == "B" else None
                    for i in range(20):
                        x = 5 + (j * 3 + i) % (n - 7)
                        p = (1 + i % 7, x, 5 if x != 5 else 7, 2 + (i + j) % 3)
                        v = query(s, *p, grid)
                        hits += len(v)
                elapsed = clock() - t
                post = status()
                print(
                    s,
                    "20-call tasks/sec, rows, mysql counters (incl status)",
                    round(20 / elapsed, 2),
                    hits,
                    {k: int(post[k]) - int(v) for k, v in pre.items()},
                )
            print("client rss peak", resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)


if __name__ == "__main__":
    profile()
