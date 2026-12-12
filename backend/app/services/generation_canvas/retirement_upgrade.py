"""在停写升级事务内先排查活动任务，再阻断已退役结构的恢复与写回。"""
from copy import deepcopy
from datetime import UTC, datetime
from functools import partial
from uuid import uuid4

from sqlalchemy import MetaData, Table, select
from sqlalchemy.engine import Connection

RETIRED_TYPES = frozenset('direction.' + name for name in (
    'activity', 'anchor', 'beat', 'blocking', 'camera', 'composition', 'continuity', 'creative_control', 'dialogue',
    'environment', 'event', 'fact', 'focus', 'guidance', 'lighting', 'movement', 'narrative', 'performance',
    'performance_rule', 'situation', 'sound', 'space_rule', 'style',
))
EXPIRED_REASON = '原设计卡已退役，此操作已失效，请重新生成或提出修改。'
RETIRED_STAGE = 'retired_canvas_design'
_STORYBOARD = {'directing_storyboard', 'directing_storyboard_check'}
_WRITERS = _STORYBOARD | {'canvas_media_processing', 'canvas_check', 'canvas_auto_check', 'text_chat',
                          'image_generation', 'video_generation'}


def _affected(value, ids, *, standards=False, manual=False):
    """只检查结构化类型和身份，不搜索用户输入的正文。"""
    if isinstance(value, list):
        return any(_affected(item, ids, standards=standards, manual=manual) for item in value)
    if not isinstance(value, dict):
        return False
    if manual and (
        value.get('type') == 'direction.criterion' or value.get('card_type') == 'direction.criterion'
        or 'automatic_check' in value or 'auto_post_check' in value or value.get('automatic_checks')
        or value.get('target_port') == 'acceptance_basis'
        or value.get('kind') in ('requirement', 'acceptance_requirement') or value.get('requirement_id') and value.get('text_source_id')
        or (value.get('acceptance_requirements') and str(value.get('type', '')).startswith('model.'))
    ):
        return True
    if standards and value.get('type') == 'direction.criterion' and 'standard' in value:
        return True
    for key, item in value.items():
        if isinstance(item, str):
            if key in ('type', 'card_type') and item in RETIRED_TYPES:
                return True
            if key in ('card_id', 'source_card', 'target_card', 'movement_card_id', 'copy_of') and item in ids:
                return True
            if key == 'kind' and item in ('add_movement_card', 'adjust_shot_movement', 'movement_field'):
                return True
        if key == 'path' and isinstance(item, list) and len(item) >= 2 and item[0] == 'cards' and item[1] in ids:
            return True
        if _affected(item, ids, standards=standards, manual=manual):
            return True
    return False


def _upgrade_report_input(compiled: dict, retired: set[str]) -> None:
    """历史输入保留实际提交文字、媒体和位置，移除失效的强类型投影。"""
    for output in compiled.get('used', []):
        payload = output.get('payload') or {}
        kind = payload.get('kind')
        if kind == 'design':
            if payload.get('design_type') in RETIRED_TYPES:
                retired.add(output['source']['card_id'])
                output['payload'] = {'kind': 'text', 'text': payload['text']}
                continue
            for key in ('participant_id', 'references', 'spatial_relations', 'dialogue_id', 'dialogue_basis',
                        'movement_phases', 'frame_states', 'frame_target_state', 'requires_frame_target'):
                payload.pop(key, None)
            if 'narrative_relations' in payload:
                payload['narrative_relations'] = [relation for relation in payload['narrative_relations']
                                                  if relation['input_port'] == 'participant']
        elif kind in ('dialogue_reference', 'spatial_reference') or (
                kind == 'narrative_reference' and payload['category'] != 'shot'):
            retired.add(output['source']['card_id'])
            output.pop('payload')


class _Upgrade:
    def __init__(self, connection, affected=None, *, manual=False):
        self.db = connection
        self.metadata = MetaData()
        self.manual = manual
        self.affected = partial(_affected, standards=affected is not None, manual=manual)
        if affected is not None:
            self.removed = affected
            return
        canvases = self.table('generation_canvases')
        self.removed = {}
        for key, document in self.db.execute(select(canvases.c.id, canvases.c.document).with_for_update()):
            ids = {card['id'] for card in document.get('cards', ()) if card.get('type') in RETIRED_TYPES}
            if ids:
                self.removed[key] = ids

    def table(self, name):
        return Table(name, self.metadata, autoload_with=self.db, resolve_fks=False)

    def tasks(self, *, check_only=False):
        tasks = self.table('tasks')
        nodes = self.table('generation_canvas_run_nodes')
        reports = self.table('generation_canvas_check_reports')
        sessions = self.table('canvas_assistant_sessions')
        active = []
        candidates = set()
        pending = select(nodes.c.canvas_id, nodes.c.id, nodes.c.task_id, nodes.c.execution_snapshot).where(
            nodes.c.status.in_(['queued', 'running']))
        if not self.manual:
            pending = pending.where(nodes.c.canvas_id.in_(self.removed))
        for node in self.db.execute(pending.with_for_update()):
            if node.canvas_id in self.removed or self.affected(node.execution_snapshot, set()):
                active.append(f'{node.canvas_id}/{node.task_id or node.id}')
        check_query = select(reports.c.id, reports.c.canvas_id)
        if not self.manual:
            check_query = check_query.where(reports.c.canvas_id.in_(self.removed))
        checks = dict(self.db.execute(check_query).all())
        for row in self.db.execute(select(tasks.c.id, tasks.c.kind, tasks.c.status, tasks.c.target_id,
                                          tasks.c.input_snapshot, tasks.c.result, tasks.c.stage).where(
                tasks.c.kind.in_(_WRITERS), (tasks.c.status.in_(['queued', 'running']) | tasks.c.kind.in_(_STORYBOARD))
        ).with_for_update()):
            snapshot = row.input_snapshot or {}
            key = snapshot.get('canvas_id') or checks.get(row.target_id)
            ids = self.removed.get(key, set())
            if row.status in ('queued', 'running'):
                legacy_check = self.manual and row.kind in ('canvas_check', 'canvas_auto_check')
                if ids or legacy_check or row.kind in _STORYBOARD or self.affected(snapshot, ids):
                    active.append(f'{key or row.target_id}/{row.id}')
            elif row.stage == RETIRED_STAGE or self.affected(row.result, ids) or self.affected(snapshot, ids):
                candidates.add(row.id)
        now = datetime.now(UTC).replace(tzinfo=None)
        interrupted = {}
        for row in self.db.execute(select(sessions.c.canvas_id, sessions.c.pending_request, sessions.c.pending_token,
                                          sessions.c.pending_until, sessions.c.sequence).with_for_update()):
            pending = row.pending_request or {}
            key = row.canvas_id
            old = self.affected(pending, self.removed.get(key, set()))
            if row.pending_token and (not row.pending_until or row.pending_until > now) and (key in self.removed or old):
                active.append(f"{key}/{pending.get('command', {}).get('request_id', 'assistant')}")
            elif old:
                interrupted[key] = row
        queue = self.table('canvas_assistant_queue')
        for row in self.db.execute(select(queue).where(queue.c.state == 'admitted').with_for_update()):
            if row.canvas_id not in interrupted and (row.canvas_id in self.removed or self.affected(row.command, set())):
                active.append(f'{row.canvas_id}/{row.request_id}')
        if active:
            raise RuntimeError('请先结束以下画布任务，再重试升级：' + '、'.join(sorted(set(active))))
        if check_only:
            return
        for key, row in interrupted.items():
            pending = row.pending_request
            command = pending.get('command') or {}
            source_id = command.get('request_id')
            sequence = row.sequence
            if source_id:
                turns = self.table('canvas_assistant_turns')
                sequence += 1
                self.db.execute(turns.insert().values(canvas_id=key, request_id=source_id, sequence=sequence,
                                text=command.get('text', ''), model_id=pending.get('model_id') or 'retired',
                                reply=EXPIRED_REASON, stopped=True))
                self.db.execute(queue.update().where(queue.c.canvas_id == key, queue.c.turn_id == source_id,
                                queue.c.state == 'admitted').values(state='removed'))
            self.db.execute(sessions.update().where(sessions.c.canvas_id == key).values(
                sequence=sequence, pending_request=None, pending_token=None, pending_until=None, pending_checkpoint=None))
        if candidates:
            self.db.execute(tasks.update().where(tasks.c.id.in_(candidates), tasks.c.stage != RETIRED_STAGE)
                            .values(stage=RETIRED_STAGE, error_message=EXPIRED_REASON))
            drafts = self.table('storyboard_drafts')
            for row in self.db.execute(select(drafts.c.id, drafts.c.task_ids).where(drafts.c.stage != 'delivered')):
                if candidates.intersection((row.task_ids or {}).values()):
                    kept = {key: value for key, value in row.task_ids.items() if value not in candidates}
                    self.db.execute(drafts.update().where(drafts.c.id == row.id)
                                    .values(task_ids=kept, revision=drafts.c.revision + 1))

    def edits(self):
        requests = self.table('approval_requests')
        plans = self.table('canvas_edit_approval_snapshots')
        executions = self.table('canvas_edit_approval_executions')
        expired = {}
        for row in self.db.execute(select(plans.c.request_id, plans.c.canvas_id, plans.c.plan,
                                          requests.c.group_states).join(requests, requests.c.id == plans.c.request_id)
                                   .where(plans.c.next_scan_at.is_not(None)).with_for_update()):
            ids = self.removed.get(row.canvas_id, set())
            stale = set()
            for group in row.plan['groups']:
                if self.affected(group, ids) or stale.intersection(group.get('depends_on', ())):
                    stale.add(group['id'])
            if stale:
                handled = set(self.db.scalars(select(executions.c.group_id).where(executions.c.request_id == row.request_id)))
                if any(row.group_states.get(key) == 'approved' for key in stale - handled):
                    raise RuntimeError(f'请先完成已批准的画布编辑：{row.canvas_id}/{row.request_id}')
                expired[row.request_id] = stale
                states = {key: 'expired' if key in stale and state == 'pending' else state
                          for key, state in row.group_states.items()}
                if states != row.group_states:
                    self.db.execute(requests.update().where(requests.c.id == row.request_id).values(group_states=states))
        turns = self.table('canvas_assistant_turns')
        events = self.table('canvas_assistant_events')
        for row in self.db.execute(select(turns.c.canvas_id, turns.c.request_id, turns.c.proposal,
                                          turns.c.approval_requests, turns.c.expired_approval_kinds, turns.c.proposal_issues,
                                          turns.c.approval_audit)):
            plan = row.proposal
            if not plan:
                continue
            ids = self.removed.get(row.canvas_id, set())
            if self.manual and row.approval_audit:
                # 冲突回执仍可发起新一轮写入，独立于提案本身是否已结束。
                obsolete = {group['id'] for group in plan.get('groups') or () if self.affected(group, ids)}
                audit = [{**item, 'abandoned': True} if item.get('outcome') == 'conflict'
                         and not (item.get('kept_current') or item.get('already_satisfied'))
                         and obsolete.intersection(item.get('group_ids', ())) else item for item in row.approval_audit]
                if audit != row.approval_audit:
                    self.db.execute(turns.update().where(turns.c.canvas_id == row.canvas_id,
                                    turns.c.request_id == row.request_id).values(approval_audit=audit))
            if plan.get('state') != 'pending':
                continue
            stale = expired.get((row.approval_requests or {}).get('edit'), set())
            affected = [group for group in plan.get('groups') or () if group.get('state') == 'pending'
                        and (group['id'] in stale or self.affected(group, ids))]
            if not affected and (plan.get('groups') or not self.affected(plan, ids)):
                continue
            for group in affected:
                group['state'] = 'superseded'
            updates = {'proposal': plan, 'proposal_issues': [*(row.proposal_issues or ()), {'message': EXPIRED_REASON}]}
            if not any(group.get('state') == 'pending' for group in plan.get('groups') or ()):
                plan['state'] = 'superseded'
                updates.update(expired_approval_kinds=sorted(set(row.expired_approval_kinds or ()) | {'edit'}),
                               approval_checkpoint=None)
            self.db.execute(turns.update().where(turns.c.canvas_id == row.canvas_id,
                            turns.c.request_id == row.request_id).values(**updates))
            match = (events.c.canvas_id == row.canvas_id, events.c.source_id == row.request_id)
            for cursor, payload in self.db.execute(select(events.c.cursor, events.c.payload).where(*match)):
                if payload.get('proposal'):
                    self.db.execute(events.update().where(*match, events.c.cursor == cursor).values(
                        payload={**payload, 'proposal': plan, 'proposal_issues': updates['proposal_issues'], 'automatic_approval': False}))


    def pending(self):
        previews = self.table('canvas_assistant_previews')
        for key, canvas_id, snapshot in self.db.execute(select(previews.c.id, previews.c.canvas_id, previews.c.snapshot)
                                                         .where(previews.c.submitted_source.is_(None))):
            if self.affected(snapshot, self.removed.get(canvas_id, set())):
                self.db.execute(previews.delete().where(previews.c.id == key))
        queue = self.table('canvas_assistant_queue')
        for row in self.db.execute(select(queue).where(queue.c.state == 'queued')):
            if self.affected(row.command, self.removed.get(row.canvas_id, set())):
                self.db.execute(queue.update().where(queue.c.canvas_id == row.canvas_id,
                                queue.c.request_id == row.request_id).values(state='removed'))
        approvals = self.table('canvas_generation_approvals')
        requests = self.table('approval_requests')
        stopped = set()
        for row in self.db.execute(select(approvals).where(approvals.c.state == 'pending').with_for_update()):
            if row.admission or row.task_id or not self.affected(row.preview, self.removed.get(row.canvas_id, set())):
                continue
            if self.manual:
                states = self.db.scalar(select(requests.c.group_states).where(requests.c.id == row.request_id)
                                        .with_for_update())
                if states.get(row.group_id) == 'approved':
                    raise RuntimeError(f'请先完成已批准的画布生成：{row.canvas_id}/{row.request_id}')
            stopped.add(row.request_id)
            diagnostic = {'code': 'DESIGN_RETIRED', 'severity': 'error', 'target': {'card_id': row.card_id},
                          'message': EXPIRED_REASON, 'blocks': ['run']}
            self.db.execute(approvals.update().where(approvals.c.request_id == row.request_id)
                            .values(state='failed', diagnostic=diagnostic, next_scan_at=None))
            self.db.execute(requests.update().where(requests.c.id == row.request_id)
                            .values(group_states={row.group_id: 'expired'}))
        generations = self.table('canvas_assistant_generations')
        for row in self.db.execute(select(generations).where(
                generations.c.state.in_(['queued', 'waiting_approval', 'reapproval_required']))):
            approval = row.input_approval or {}
            versions = approval.get('versioned', {})
            if any(item.get('request_id') in stopped for item in versions.values()) or self.affected(
                    approval, self.removed.get(row.canvas_id, set())):
                self.db.execute(generations.update().where(generations.c.canvas_id == row.canvas_id,
                                generations.c.source_id == row.source_id).values(state='stopped', error=EXPIRED_REASON))

    def reports(self):
        # 已冻结到报告的文字和结果保留。失去专用检查依据的项目单独停止复核。
        reports = self.table('generation_canvas_check_reports')
        for key, canvas_id, report in self.db.execute(select(reports.c.id, reports.c.canvas_id, reports.c.report)):
            retired = set(self.removed.get(canvas_id, ()))
            updated = deepcopy(report)
            _upgrade_report_input(updated.get('basis', {}).get('input', {}), retired)
            stale = [item['id'] for item in report.get('items', ()) if _affected(item, retired)
                     and not item.get('standard') and not report.get('product')]
            if stale:
                updated['_retired_items'] = stale
            if updated != report:
                self.db.execute(reports.update().where(reports.c.id == key).values(report=updated))


def require_idle_canvases(connection: Connection, affected: dict[str, set[str]]) -> None:
    """布局迁移只检查活动写入，无需作废卡片或历史任务。"""
    if affected:
        _Upgrade(connection, affected).tasks(check_only=True)


def protect_retired_writes(connection: Connection, *, affected: dict[str, set[str]] | None = None) -> None:
    """由文档清理迁移在同一事务、清理前调用。"""
    upgrade = _Upgrade(connection, affected)
    upgrade.tasks()
    upgrade.edits()
    upgrade.pending()
    if affected is None:
        upgrade.reports()


def protect_manual_acceptance_writes(connection: Connection) -> None:
    """停写后在转换前调用，保护已受理任务，作废仍可写回旧验收配置的操作。"""
    canvases = Table('generation_canvases', MetaData(), autoload_with=connection, resolve_fks=False)
    affected = {}
    for key, doc in connection.execute(select(canvases.c.id, canvases.c.document).with_for_update()):
        ids = {card['id'] for card in doc['cards'] if _affected(card, set(), manual=True)}
        if ids:
            affected[key] = ids
    upgrade = _Upgrade(connection, affected, manual=True)
    upgrade.tasks()
    upgrade.edits()
    upgrade.pending()


def _expand_prompt_requirements(cards: list[dict]) -> bool:
    """按旧编译规则就地展开每一处引用，不依赖当前连线或条目启用状态。"""
    sources = {card['id']: card for card in cards if card['type'] == 'direction.criterion'}
    changed = False
    for card in cards:
        if not card['type'].startswith('model.'):
            continue
        segments = card.get('prompt', {}).get('segments', ())
        for index, part in enumerate(segments):
            if part.get('kind') != 'requirement':
                continue
            owner = card if part['card_id'] == card['id'] else sources.get(part['card_id'], {})
            text = next((item.get('content', '') for item in owner.get('acceptance_requirements', ())
                         if item['id'] == part['requirement_id']), '')
            if text.strip():
                # 正文编译会去除 @ 和 / 前的转义符，保留旧要求中的字面内容。
                escaped = text.replace('@', r'\@').replace('/', r'\/')
                segments[index] = {'kind': 'text', 'id': part['id'], 'text': escaped}
            else:
                part['kind'] = 'missing_requirement'
            changed = True
    return changed


def _convert_criteria(document: dict, card_types: dict) -> bool:
    """复用原卡、条目和边身份，仅把原有直接关联反向为验收候选。"""
    converted = set()
    for card in document['cards']:
        if card['type'] != 'direction.criterion':
            continue
        converted.add(card['id'])
        card_types[card['id']] = card['type'] = 'review.check'
        card['legacy_criterion'] = {key: card.pop(key) for key in ('criterion_id', 'source_locator', 'scope') if key in card}
        card['enabled_categories'] = ['requirements']
    if not converted:
        return False
    order = document.setdefault('input_order', {})
    for edge in document.get('edges', []):
        source, target = edge['source_card'], edge['target_card']
        if source not in converted or edge['target_port'] != 'acceptance_basis':
            continue
        edge.update(source_card=target, source_port='check_basis', target_card=source, target_port='check_basis')
        order.setdefault(source, {}).setdefault('check_basis', []).append(edge['id'])
        if target in order:
            order[target].pop('acceptance_basis', None)
            if not order[target]:
                del order[target]
    return True


def _move_local_requirements(document: dict, card_types: dict) -> bool:
    """每组局部要求只归属原生成目标，已有验收卡和其他关联保持不变。"""
    changed = False
    cards = document['cards']
    for model in list(cards):
        if not model['type'].startswith('model.') or 'acceptance_requirements' not in model:
            continue
        changed = True
        items = model.pop('acceptance_requirements')
        if not items:
            continue
        target = model['id']
        check_id, edge_id = uuid4().hex, uuid4().hex
        title = document.get('display_titles', {}).get(f'card:{target}') or target
        cards.append({'id': check_id, 'type': 'review.check', 'name': f'{title} · 局部要求',
                      'acceptance_requirements': items, 'enabled_categories': ['requirements']})
        card_types[check_id] = 'review.check'
        document.setdefault('edges', []).append({'id': edge_id, 'source_card': target, 'source_port': 'check_basis',
                                                 'target_card': check_id, 'target_port': 'check_basis'})
        document.setdefault('input_order', {})[check_id] = {'check_basis': [edge_id]}
    return changed


def upgrade_manual_acceptance(connection: Connection) -> None:
    """同一停写事务内展开旧要求引用、转换要求卡并清除自动检查配置，保留历史任务、快照和报告。"""
    protect_manual_acceptance_writes(connection)
    canvases = Table('generation_canvases', MetaData(), autoload_with=connection, resolve_fks=False)
    rows = select(canvases.c.id, canvases.c.document, canvases.c.card_types).with_for_update()
    for key, document, card_types in connection.execute(rows):
        changed = _expand_prompt_requirements(document['cards'])
        changed |= _convert_criteria(document, card_types)
        changed |= _move_local_requirements(document, card_types)
        for card in document['cards']:
            field = 'auto_post_check' if card['type'] == 'review.check' else 'automatic_check'
            if field in card:
                del card[field]
                changed = True
        if changed:
            connection.execute(canvases.update().where(canvases.c.id == key).values(
                document=document, card_types=card_types, revision=canvases.c.revision + 1))
