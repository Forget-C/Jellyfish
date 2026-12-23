"""Seed default tenant model settings and system prompt templates after the database schema is migrated."""

import asyncio
from pathlib import Path

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from app.config import settings
from app.core.identity import SingleUserIdentityProvider
from app.models.studio import PromptTemplate


BACKEND_ROOT = Path(__file__).resolve().parents[2]
SYSTEM_SEED = BACKEND_ROOT / "sql" / "001-init-prompt-template.sql"


def _split_sql_statements(sql: str) -> list[str]:
    """Split the seed file on statement terminators outside SQL string literals."""
    statements: list[str] = []
    buffer: list[str] = []
    quote: str | None = None
    escaped = False
    for character in sql:
        buffer.append(character)
        if quote:
            if escaped:
                escaped = False
            elif character == "\\":
                escaped = True
            elif character == quote:
                quote = None
            continue
        if character in {"'", '"', "`"}:
            quote = character
        elif character == ";":
            statement = "".join(buffer).strip().rstrip(";").strip()
            if statement:
                statements.append(statement)
            buffer = []
    trailing = "".join(buffer).strip()
    if trailing:
        statements.append(trailing)
    return statements


def _seed_statements() -> list[str]:
    """Load only executable seed statements and preserve user-owned templates."""
    statements: list[str] = []
    for statement in _split_sql_statements(SYSTEM_SEED.read_text(encoding="utf-8")):
        normalized = statement.lstrip().upper()
        if normalized.startswith("INSERT"):
            statements.append(statement)
    return statements


async def _execute_seed(connection: AsyncConnection, dry_run: bool) -> int:
    """Execute the model settings and template seed in one transaction."""
    statements = _seed_statements()
    if dry_run:
        return len(statements)
    principal = await SingleUserIdentityProvider().current()
    tenant = principal.membership.tenant_id
    reserved = {f"system_{kind}_image" for kind in ("actor", "character", "prop", "costume")}
    existing = await connection.execute(select(
        PromptTemplate.id, PromptTemplate.category, PromptTemplate.tenant_id, PromptTemplate.is_system,
    ).where(PromptTemplate.id.in_(reserved)))
    for key, category, owner, system in existing:
        if not system or owner != tenant or key not in reserved or key != f"system_{category}":
            raise RuntimeError(f"reserved template conflict: {key}")
    for statement in statements:
        await connection.execute(text(statement), {"tenant": tenant})
    return len(statements)


async def seed_system_data(*, dry_run: bool = False) -> int:
    """Apply the idempotent system seed after Alembic has created its tables."""
    engine = create_async_engine(settings.database_url)
    try:
        async with engine.begin() as connection:
            return await _execute_seed(connection, dry_run)
    finally:
        await engine.dispose()


def main() -> None:
    """Run the system seed command and print an operator-friendly summary."""
    statement_count = asyncio.run(seed_system_data())
    print(f"Applied {statement_count} system seed statements.")


if __name__ == "__main__":
    main()
