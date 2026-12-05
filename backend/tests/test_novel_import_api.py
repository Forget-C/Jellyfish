"""整本小说导入：切分规则与两个接口的行为。

覆盖点：
- 中文章节标题识别、无标题时的均分回退、过短片段合并；
- 预览只解析不落库；
- 导入支持"写入已有项目"和"建项目同时导入"两种目标；
- 两个目标互斥且必须提供一个。
"""

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.dependencies import get_db
from app.main import app
from app.models.studio import Chapter, Project
from app.services.studio.novel_import import normalize_text, split_novel


def _novel(chapters: int, lines_per_chapter: int = 6) -> str:
    blocks = []
    for index in range(1, chapters + 1):
        blocks.append(f"第{index}章 试炼之{index}")
        blocks.append("\n".join("　　夜色如墨，风穿过竹叶。他握紧手中的剑，向前走去。" for _ in range(lines_per_chapter)))
    return "\n\n".join(blocks)


def test_split_detects_chinese_headings():
    chapters, strategy = split_novel(_novel(3))
    assert strategy == "heading"
    assert [c.title for c in chapters] == ["第1章 试炼之1", "第2章 试炼之2", "第3章 试炼之3"]
    assert all(c.characters > 0 for c in chapters)


def test_split_keeps_leading_matter_as_preface():
    text = "《长夜行》\n作者：某某\n\n" + _novel(2)
    chapters, strategy = split_novel(text)
    assert strategy == "heading"
    assert chapters[0].title == "前言"
    assert "长夜行" in chapters[0].raw_text
    assert len(chapters) == 3


def test_split_falls_back_to_uniform_when_no_heading():
    text = "\n".join(["这一行没有章节标题。"] * 210)
    chapters, strategy = split_novel(text, chunk_lines=100)
    assert strategy == "uniform"
    assert len(chapters) == 3
    assert chapters[0].title == "第 1 部分"


def test_single_heading_is_not_enough():
    """正文里恰好提到"第一章"不该把全文切成两半。"""
    text = "第一章\n" + "\n".join(["普通段落内容。"] * 20)
    _chapters, strategy = split_novel(text, chunk_lines=10)
    assert strategy == "uniform"


def test_short_fragment_merges_into_previous():
    body = "\n".join("正文段落" for _ in range(8))
    text = f"第一章 甲\n{body}\n\n第二章 乙\n仅一行\n\n第三章 丙\n{body}"
    chapters, _strategy = split_novel(text, min_lines=5)
    titles = [c.title for c in chapters]
    # 第二章正文只有一行，应并入前一章，不会独立成章
    assert "第二章 乙" not in titles
    assert len(chapters) == 2


def test_normalize_strips_bom_and_crlf():
    assert normalize_text("\ufeff第一行\r\n第二行\r第三行") == "第一行\n第二行\n第三行"


def test_empty_text_yields_no_chapters():
    assert split_novel("   \n\n  ") == ([], "uniform")


@pytest_asyncio.fixture()
async def client_and_sessions():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Project.__table__.create)
        await connection.run_sync(Chapter.__table__.create)
    sessions = async_sessionmaker(engine)

    async def database():
        async with sessions() as session:
            yield session

    app.dependency_overrides[get_db] = database
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            yield client, sessions
    finally:
        app.dependency_overrides.pop(get_db, None)
        await engine.dispose()


@pytest.mark.asyncio
async def test_preview_does_not_persist(client_and_sessions):
    client, sessions = client_and_sessions
    response = await client.post("/api/v1/studio/novels/preview", json={"text": _novel(2)})
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["chapter_count"] == 2
    assert data["strategy"] == "heading"

    async with sessions() as session:
        chapters = (await session.execute(Chapter.__table__.select())).fetchall()
    assert chapters == []


@pytest.mark.asyncio
async def test_import_into_existing_project(client_and_sessions):
    client, sessions = client_and_sessions
    async with sessions.begin() as session:
        session.add(Project(id="p_exist", name="已有项目", style="真人古装", description=""))

    response = await client.post(
        "/api/v1/studio/novels/import",
        json={"project_id": "p_exist", "text": _novel(3)},
    )
    assert response.status_code == 201, response.text
    data = response.json()["data"]
    assert data["project_id"] == "p_exist"
    assert data["imported"] == 3

    async with sessions() as session:
        rows = (await session.execute(Chapter.__table__.select().order_by(Chapter.index))).fetchall()
    assert [row.index for row in rows] == [1, 2, 3]
    assert rows[0].title == "第1章 试炼之1"


@pytest.mark.asyncio
async def test_import_creates_project_and_chapters_atomically(client_and_sessions):
    client, sessions = client_and_sessions
    response = await client.post(
        "/api/v1/studio/novels/import",
        json={
            "text": _novel(2),
            "project": {"id": "p_new", "name": "新项目", "style": "真人古装", "visual_style": "现实"},
        },
    )
    assert response.status_code == 201, response.text
    data = response.json()["data"]
    assert data["project_id"] == "p_new"
    assert data["imported"] == 2

    async with sessions() as session:
        projects = (await session.execute(Project.__table__.select())).fetchall()
        chapters = (await session.execute(Chapter.__table__.select())).fetchall()
    assert [p.id for p in projects] == ["p_new"]
    assert len(chapters) == 2


@pytest.mark.asyncio
async def test_import_rejects_missing_or_duplicate_target(client_and_sessions):
    client, _sessions = client_and_sessions
    body_base = {"text": _novel(1)}

    no_target = await client.post("/api/v1/studio/novels/import", json=body_base)
    assert no_target.status_code == 422

    both = await client.post(
        "/api/v1/studio/novels/import",
        json={
            **body_base,
            "project_id": "p_exist",
            "project": {"id": "p_new", "name": "新项目", "style": "真人古装", "visual_style": "现实"},
        },
    )
    assert both.status_code == 422


@pytest.mark.asyncio
async def test_import_unknown_project_returns_400(client_and_sessions):
    client, _sessions = client_and_sessions
    response = await client.post(
        "/api/v1/studio/novels/import",
        json={"project_id": "p_missing", "text": _novel(1)},
    )
    assert response.status_code == 400


@pytest.mark.asyncio
async def test_import_appends_to_existing_chapters(client_and_sessions):
    client, sessions = client_and_sessions
    async with sessions.begin() as session:
        session.add(Project(id="p_app", name="追加项目", style="真人古装", description=""))
        session.add(Chapter(id="c_seed", project_id="p_app", index=7, title="已有章", raw_text="原文"))

    response = await client.post(
        "/api/v1/studio/novels/import",
        json={"project_id": "p_app", "text": _novel(2)},
    )
    assert response.status_code == 201, response.text

    async with sessions() as session:
        rows = (await session.execute(Chapter.__table__.select().order_by(Chapter.index))).fetchall()
    assert [row.index for row in rows] == [7, 8, 9]