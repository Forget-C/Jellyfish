"""Replay two old actor requests on a migrated disposable MySQL database."""
import os
import socket
import subprocess
import sys
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx

ROOT = Path(__file__).resolve().parents[3]
BASE = "c6c03dfda98eb5a2594cc6912771f5c2681490a0"
PNG = subprocess.check_output(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=red:s=96x64",
                               "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "pipe:1"])
ACTORS = "/api/v1/studio/entities/actor"
FILES = "/api/v1/studio/files/"
PROJECTS = "/api/v1/studio/projects"


@contextmanager
def server(backend, temp, database, seed):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(os.environ, PYTHONPATH=str(backend), CANVAS_BROWSER_PROJECT_ID=seed,
               CANVAS_BROWSER_DATABASE_URL=database, CANVAS_BROWSER_PORT=str(port),
               CANVAS_BROWSER_MEDIA_STORAGE=str(temp / "media"), CANVAS_BROWSER_SCENE_OBJECTS="0",
               CHAPTER_IDENTITY_TEST="1", PORTRAIT_BROWSER_FIXTURE="1")
    with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False) as client:
        proc = subprocess.Popen([sys.executable, "-m", "tests.generation_canvas_runtime_browser_server"],
                                cwd=backend, env=env)
        try:
            for _ in range(480):
                assert proc.poll() is None
                try:
                    if client.get("/test/runtime-controls").is_success:
                        break
                except httpx.ConnectError:
                    pass
                time.sleep(0.25)
            else:
                raise TimeoutError(seed)
            print(seed, proc.pid)
            yield client
            controls = client.get("/test/runtime-controls").json()
            assert controls["calls"] == controls["media_calls"] == []
        finally:
            proc.terminate()
            proc.wait(timeout=30)


def data(response):
    assert response.is_success, (response.status_code, response.text[:500])
    return response.json()["data"]


def snapshot(client, ids):
    rows = []
    for actor in ids:
        path = ACTORS + "/" + actor
        record = data(client.get(path))
        photo, = [x for x in data(client.get(path + "/images"))["items"] if x.get("file_id")]
        assert photo["is_primary"] and photo["is_view_default"] and photo["view_angle"] == "FRONT"
        original = FILES + photo["file_id"]
        assert client.get(original + "/download").content == PNG
        assert data(client.get(original))["usage_count"] == 1
        rows.append((record["name"], record.get("source_id"), photo["id"], photo["file_id"]))
    assert len({row[3] for row in rows}) == 3
    assert rows[-1][1] == ids[1]
    return rows


def exercise(temp, database):
    old = temp / "old"
    old.mkdir()
    archive = temp / "baseline.tar"
    subprocess.run(["git", "archive", BASE, "backend", "-o", archive], check=True, cwd=ROOT)
    subprocess.run(["tar", "-xf", archive, "-C", old], check=True)
    with server(old / "backend", temp, database, "before") as client:
        def project(name):
            return data(client.post(PROJECTS, json=dict(id=str(uuid.uuid4()), name=name, style="真人都市")))["id"]

        a, b = project("甲"), project("乙")
        source = data(client.post(ACTORS, json=dict(id=str(uuid.uuid4()), project_id=a, name="江涛")))["id"]
        path = ACTORS + "/" + source
        image = data(client.post(FILES + "upload", files={"file": ("red.png", PNG, "image/png")}))
        data(client.post(path + "/images", json=dict(file_id=image["id"], view_angle="FRONT")))
        publish = path + "/publish-to-library"
        name = {"name": "库演员"}
        library = data(client.post(publish, json=name))["id"]
        copy = dict(id=str(uuid.uuid4()), project_id=b, name="项目演员", source_id=library)
        import_path = ACTORS + "/image-source"
        target = data(client.post(import_path, json=copy))["id"]
        ids = [source, library, target]
        before = snapshot(client, ids)
        print(ids, before)
    backend = ROOT / "backend"
    for args in [("stamp", "f14156a3b76e"), ("upgrade", "71a512c62f05")]:
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, check=True,
                       env=dict(os.environ, DATABASE_URL=database, PYTHONPATH=str(backend)))
    with server(backend, temp, database, "after") as client:
        assert snapshot(client, ids) == before
        for _ in range(2):
            assert data(client.post(publish, json=name))["id"] == library
            assert data(client.post(import_path, json=copy))["id"] == target
        assert client.post(import_path, json=dict(copy, id=str(uuid.uuid4()))).status_code == 422
        assert snapshot(client, ids) == before
        for project_id, actor in zip([a, None, b], ids, strict=True):
            params = {"project_id": project_id} if project_id else {}
            assert [x["id"] for x in data(client.get(ACTORS, params=params))["items"]] == [actor]
        assert not data(client.get("/api/v1/film/tasks"))["items"]
    print("Old publish and import replay passed, zero controlled calls in both processes")


if __name__ == "__main__":
    container = subprocess.check_output(["docker", "run", "--rm", "-d", "-e", "MYSQL_ROOT_PASSWORD=t46",
                                         "-p", "127.0.0.1::3306", "mysql:8.0.39"], text=True).strip()
    try:
        db_port = subprocess.check_output(["docker", "port", container, "3306/tcp"], text=True).strip().split(":")[-1]
        for _ in range(120):
            if subprocess.run(["docker", "exec", container, "mysql", "-h127.0.0.1", "-uroot", "-pt46",
                               "-e", "CREATE DATABASE jellyfish_check_restart"], stderr=subprocess.DEVNULL).returncode == 0:
                break
            time.sleep(1)
        else:
            raise TimeoutError("MySQL")
        with TemporaryDirectory() as directory:
            exercise(Path(directory), f"mysql+aiomysql://root:t46@127.0.0.1:{db_port}/jellyfish_check_restart")
    finally:
        subprocess.run(["docker", "stop", container], check=True)
