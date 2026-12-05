"""整本小说导入的请求与响应契约。

小说导入是"章节"这一对象的批量创建入口：用户手里通常是整本 txt，
而不是已经分好章的文本，逐章粘贴不现实。这里把切分结果和写入结果分开定义，
让前端可以先预览再确认。
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.schemas.studio.projects import ProjectCreate

# 单次导入上限。2000 万字远超市面上任何单本小说，只是防御性上限，
# 避免一次请求把 worker 内存打满。
MAX_NOVEL_CHARACTERS = 20_000_000


class NovelSplitOptions(BaseModel):
    """切分参数。默认值适用于中文网文：一章几百到几千字。"""

    chunk_lines: int = Field(200, ge=20, le=5000, description="识别不到章节标题时，每多少行切一章")
    min_lines: int = Field(5, ge=1, le=100, description="少于该行数的片段并入下一章，避免目录页被当成正文")


class NovelPreviewRequest(NovelSplitOptions):
    text: str = Field(..., min_length=1, max_length=MAX_NOVEL_CHARACTERS, description="小说全文")


class NovelChapterPreview(BaseModel):
    index: int = Field(..., description="章节序号，从 1 开始")
    title: str = Field(..., description="识别到的章节标题")
    characters: int = Field(..., description="该章字数")
    preview: str = Field(..., description="正文开头片段，便于确认切分是否正确")


class NovelPreviewRead(BaseModel):
    chapter_count: int = Field(..., description="识别到的章节数")
    total_characters: int = Field(..., description="全文总字数")
    strategy: Literal["heading", "uniform"] = Field(
        ...,
        description="切分方式：heading=识别到章节标题，uniform=未识别到标题，按行数均分",
    )
    chapters: list[NovelChapterPreview] = Field(..., description="章节预览，最多返回前 50 章")


class NovelImportRequest(NovelPreviewRequest):
    """导入目标：可以指定已有项目，也可以在建项目的同时导入。

    两种方式都走同一个事务。分两步调用会踩到 ``get_db`` 在响应发出后才提交的窗口，
    从而偶发"项目不存在"，因此这里把"新建 + 导入"合成一次调用。
    """

    project_id: str | None = Field(None, min_length=1, description="导入到已有项目")
    project: ProjectCreate | None = Field(None, description="新建项目并导入，与 project_id 二选一")

    @model_validator(mode="after")
    def require_single_target(self):
        if bool(self.project_id) == bool(self.project):
            raise ValueError("project_id 与 project 必须且只能提供一个")
        return self


class NovelImportRead(BaseModel):
    project_id: str = Field(..., description="目标项目 ID")
    imported: int = Field(..., description="实际写入的章节数")
    chapter_ids: list[str] = Field(..., description="写入的章节 ID，按章节顺序")