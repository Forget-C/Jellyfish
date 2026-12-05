"""整本小说的章节切分与批量入库。

职责边界：
- 切分是纯函数，不碰数据库，便于单测和预览复用。
- 入库负责序号编排和唯一约束，调用方只需要给出项目 ID 和全文。

为什么需要标题识别而不是简单按行切：
中文网文的章节标题有稳定习惯（第X章/第X回/卷X），按行均分会把一章切碎，
分镜阶段会失去"一章一集"的语义。识别不到标题时才退回均分，保证不阻塞导入。
"""

from __future__ import annotations

import re
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.studio import Chapter
from app.models.types import ChapterStatus
from app.services.common import flush_and_refresh

# 中文数字与全角数字；两用于"第两百章"这类写法。
_CN_NUM = "零一二三四五六七八九十百千两0-9０-９"

# 行首的章节标题。三种常见写法：
#   第X章/回/节/篇（可带"卷X"前缀）
#   Chapter N
#   X、标题（无"第"字的分段）
_HEADING_RE = re.compile(
    rf"^\s*(?:卷\s*[{_CN_NUM}]+\s*)?第\s*[{_CN_NUM}]+\s*[章回节篇]\s*[^\n]{{0,40}}$"
    rf"|^\s*Chapter\s+\d+\b[^\n]{{0,40}}$"
    rf"|^\s*[{_CN_NUM}]{{1,6}}\s*[、.．]\s*\S[^\n]{{0,30}}$",
    re.MULTILINE | re.IGNORECASE,
)

# 章节标题写进 chapter.title（String(255)），超出部分截断。
_TITLE_LIMIT = 255

# 预览只需要开头一小段，避免把全文回传给前端。
_PREVIEW_CHARS = 80

# 预览最多返回的章节数；导入本身不受此限制。
_PREVIEW_LIMIT = 50


class SplitChapter:
    """切分结果的最小单元。"""

    __slots__ = ("title", "raw_text")

    def __init__(self, title: str, raw_text: str) -> None:
        self.title = title
        self.raw_text = raw_text

    @property
    def characters(self) -> int:
        return len(self.raw_text)


def normalize_text(text: str) -> str:
    """统一换行并去掉 BOM 与行尾空白，保证正则和字数统计稳定。"""
    return (
        text.lstrip("\ufeff")
        .replace("\r\n", "\n")
        .replace("\r", "\n")
        .strip()
    )


def split_novel(text: str, *, chunk_lines: int = 200, min_lines: int = 5) -> tuple[list[SplitChapter], str]:
    """把整本小说切成章节。

    返回 (章节列表, 切分方式)。切分方式是 ``heading`` 或 ``uniform``。
    标题识别要求至少两处命中，单处命中通常是正文里恰好提到"第一章"。
    """
    body = normalize_text(text)
    if not body:
        return [], "uniform"

    matches = list(_HEADING_RE.finditer(body))
    chapters: list[SplitChapter] = []

    if len(matches) >= 2:
        head = body[: matches[0].start()].strip()
        if head:
            chapters.append(SplitChapter("前言", head))
        for position, match in enumerate(matches):
            end = matches[position + 1].start() if position + 1 < len(matches) else len(body)
            title = match.group(0).strip()
            content = body[match.end() : end].strip()
            if content:
                chapters.append(SplitChapter(title, content))
        strategy = "heading"
    else:
        lines = body.split("\n")
        for start in range(0, len(lines), chunk_lines):
            content = "\n".join(lines[start : start + chunk_lines]).strip()
            if content:
                chapters.append(SplitChapter(f"第 {len(chapters) + 1} 部分", content))
        strategy = "uniform"

    return _merge_short_chapters(chapters, min_lines), strategy


def _merge_short_chapters(chapters: list[SplitChapter], min_lines: int) -> list[SplitChapter]:
    """把过短的片段并入上一章。

    目录页、分卷页这类内容会单独命中标题但几乎没有正文；留着会变成空章节，
    在分镜阶段产生无意义的场次。
    """
    if min_lines <= 0:
        return chapters

    merged: list[SplitChapter] = []
    for chapter in chapters:
        if merged and len(chapter.raw_text.split("\n")) < min_lines:
            previous = merged[-1]
            merged[-1] = SplitChapter(previous.title, f"{previous.raw_text}\n\n{chapter.title}\n{chapter.raw_text}")
        else:
            merged.append(chapter)
    return merged


def _clip_title(title: str) -> str:
    return title[:_TITLE_LIMIT] if len(title) > _TITLE_LIMIT else title


def build_preview(chapters: list[SplitChapter], strategy: str, total_characters: int) -> dict:
    """组织预览响应，字段与 ``NovelPreviewRead`` 对齐。"""
    return {
        "chapter_count": len(chapters),
        "total_characters": total_characters,
        "strategy": strategy,
        "chapters": [
            {
                "index": position + 1,
                "title": _clip_title(chapter.title),
                "characters": chapter.characters,
                "preview": chapter.raw_text[:_PREVIEW_CHARS].replace("\n", " "),
            }
            for position, chapter in enumerate(chapters[:_PREVIEW_LIMIT])
        ],
    }


async def next_chapter_index(db: AsyncSession, project_id: str) -> int:
    """项目内已有序号的最大值 + 1；空项目从 1 开始。"""
    result = await db.execute(select(func.max(Chapter.index)).where(Chapter.project_id == project_id))
    current = result.scalar()
    return int(current or 0) + 1


async def import_chapters(
    db: AsyncSession,
    *,
    project_id: str,
    chapters: list[SplitChapter],
) -> list[str]:
    """按顺序写入章节，返回生成的章节 ID 列表。

    序号接在项目已有章节之后，因此可以向已有项目追加导入。
    调用方负责事务提交；这里只 flush，保证主键与约束错误尽早暴露。
    """
    start_index = await next_chapter_index(db, project_id)
    created: list[str] = []

    for offset, chapter in enumerate(chapters):
        chapter_id = str(uuid.uuid4())
        obj = Chapter(
            id=chapter_id,
            project_id=project_id,
            index=start_index + offset,
            title=_clip_title(chapter.title) or f"第 {start_index + offset} 章",
            summary="",
            raw_text=chapter.raw_text,
            condensed_text="",
            status=ChapterStatus.draft,
        )
        db.add(obj)
        await flush_and_refresh(db, obj)
        created.append(chapter_id)

    return created