"""批次固定的是本题取材范围，不能以任务创建时的权限替代当前资格。"""
from fastapi import HTTPException

from app.schemas.studio.story_evidence import EvidenceQuery
from app.services.chapters.project_impacts import impact_person
from app.services.studio.project_access import allows_chapter, allows_story, require_chapter, require_project
from app.services.studio.story_change_log import fingerprint
from app.services.studio.story_identities import ProjectStoryGraph


async def batch_dependencies(db, chapter, questions):
    """保存所用身份和阶段的指纹，不将其他项目资料传给模型。"""
    graph = ProjectStoryGraph(db, chapter.project_id)
    links = (chapter.understanding or {}).get('project_matches', [])
    result = []
    for row in questions:
        target = row['target']
        link = next((item for item in links if item['owner'] == row['owner'] or any(
            stage['project_role_id'] == target for stage in item.get('role_matches', []))), None)
        person_id = row.get('project_identity_id') or (link or {}).get('project_identity_id', target)
        person = await impact_person(graph, person_id)
        evidence = []
        if person:
            report = await graph.evidence(EvidenceQuery(kind='identity', subject_id=person_id))
            fields = {'identity', 'kind', 'display_name', 'identification'}
            fields.update(key for key, _ in (link or {}).get('match_basis', []))
            evidence = [fact.model_dump(mode='json') for fact in report.items
                        if fact.field in fields or (fact.value and fact.value in row['current'])]
            evidence.extend(role.model_dump(mode='json') for role in person.roles if role.id == target)
        result.append(fingerprint([link, evidence]))
    return result


async def changed_questions(db, chapter, task):
    """仅核对这次分析确实使用的章内输入和选中问题。"""
    from app.services.chapters.analysis import matches_analysis_basis

    batch = task.input_snapshot['chapter_batch']
    questions = batch['questions']
    if not matches_analysis_basis(chapter, task) or chapter.draft_instance_id != questions[0]['scope']['instance']:
        return [row['name'] for row in questions]
    current = await batch_dependencies(db, chapter, questions)
    if len(batch.get('dependencies', [])) != len(current):
        return [row['name'] for row in questions]
    return [row['name'] for row, old, new in zip(questions, batch['dependencies'], current) if old != new]


async def require_batch_basis(db, task, *, lock=False):
    """在取材、外发及交付时按当前资格核对。正式写入沿用项目、章节锁。"""
    await require_project(db, task.project_id, 'execute', lock=lock)
    if not await allows_story(db, task.project_id, 'read'):
        raise HTTPException(403, '无权读取故事资料')
    key = task.input_snapshot['task_public_metadata']['chapter_id']
    chapter = await require_chapter(db, key, 'execute', lock=lock)
    if chapter.project_id != task.project_id or not await allows_chapter(db, chapter, 'read'):
        raise HTTPException(403, '无权读取所选章节')
    if await changed_questions(db, chapter, task):
        raise HTTPException(409, '核对依据已变化，请重新选章')
