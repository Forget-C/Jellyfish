"""Observe real lock waits in the disposable MySQL fixture. Never write business data."""
import os
import sys
import time

import pymysql
from sqlalchemy.engine import make_url


def wait_for(cursor, query):
    """Stop the journey if the intended overlap did not occur."""
    for _ in range(400):
        cursor.execute(query)
        row = cursor.fetchone()
        if row:
            return row[0]
        time.sleep(0.025)
    raise TimeoutError("Missing concurrent transaction")


def main():
    """Observe two independent operations queuing on the file or on each other."""
    url = make_url(os.environ["CANVAS_BROWSER_DATABASE_URL"])
    if url.host != "127.0.0.1" or url.database != "jellyfish_check_s05a5_t36_replay" or url.port != 25961:
        raise ValueError
    with pymysql.connect(host=url.host, port=url.port, user=url.username, password=url.password,
                         database=url.database) as db, db.cursor() as cur:
        if sys.argv[1] == "use":
            cur.execute("SELECT id FROM files WHERE id=%s FOR UPDATE", (sys.argv[2],))
            assert cur.fetchone()
            print("ready", flush=True)
            owner = int(wait_for(cur, """SELECT r.PROCESSLIST_ID FROM performance_schema.data_lock_waits w
                JOIN performance_schema.threads t ON w.BLOCKING_THREAD_ID=t.THREAD_ID
                JOIN performance_schema.threads r ON w.REQUESTING_THREAD_ID=r.THREAD_ID
                WHERE t.PROCESSLIST_ID=CONNECTION_ID()"""))
            print("files", flush=True)
        else:
            owner = int(wait_for(cur, """SELECT t.PROCESSLIST_ID FROM performance_schema.data_locks l
                JOIN performance_schema.threads t ON l.THREAD_ID=t.THREAD_ID
                WHERE l.OBJECT_SCHEMA=DATABASE() AND l.OBJECT_NAME='character_images'
                AND l.LOCK_TYPE='RECORD' AND l.LOCK_STATUS='GRANTED' AND l.LOCK_MODE LIKE 'S%'"""))
            print("ready", flush=True)
        # Actor adoption can queue on the same file ahead of the inventory read.
        table = wait_for(cur, f"""SELECT l.OBJECT_NAME FROM performance_schema.data_lock_waits w
            JOIN performance_schema.threads t ON w.BLOCKING_THREAD_ID=t.THREAD_ID
            JOIN performance_schema.data_locks l ON w.BLOCKING_ENGINE_LOCK_ID=l.ENGINE_LOCK_ID
            JOIN performance_schema.threads r ON w.REQUESTING_THREAD_ID=r.THREAD_ID
            WHERE t.PROCESSLIST_ID={owner}
               OR (t.PROCESSLIST_ID=CONNECTION_ID() AND r.PROCESSLIST_ID!={owner})""")
        print(table, flush=True)
        sys.stdin.readline()


if __name__ == "__main__":
    main()
