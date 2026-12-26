"""工具只操作当前任务的候选，最终结果仍由原文任务采用。"""
from copy import deepcopy
from dataclasses import asdict
from secrets import token_urlsafe
from uuid import uuid4
import json

from langchain_core.tools import tool
from pydantic import ValidationError

from app.core.contracts.source_analysis import CANDIDATE_RELATIONS, EventParticipant, ObjectRelation
from app.services.chapters.candidate_book import CandidateBook, Ownership
from app.services.chapters.event_review import CandidateRejected, EventReview
from app.services.directing.errors import DirectingOutputError


def retry_progress(previous):
    """仅重建已受理的候选变更及补查，引用在新任务内重新分配。"""
    saved = deepcopy(previous)
    try:
        refs = {key: uuid4().hex for key in saved['issued']}
        saved['issued'] = list(refs.values())
        for entry in saved['commands']:
            command = json.loads(entry[1])
            if command[0] == 'edit':
                command[1] = refs[command[1]]
                entry[1] = json.dumps(command, sort_keys=True)
        if saved['call']['name'] == 'edit_event':
            args = saved['call']['args']
            args['ref'] = refs[args['ref']]
        evidence = {}
        for row in saved['evidence']:
            key = token_urlsafe(9)
            evidence[row['reference']] = key
            row['reference'] = key
        for lookup in saved.get('lookups', []):
            lookup['refs'] = [evidence[key] for key in lookup['refs']]
            summary = lookup['summary']
            summary['references'] = [evidence[key] for key in summary.get('references', [])]
            for gain in summary.get('gains', []):
                if 'reference' in gain:
                    gain['reference'] = evidence[gain['reference']]
        saved['feedback'] = None
        return saved
    except (KeyError, TypeError, ValueError, IndexError) as exc:
        raise ValueError('原候选或查证引用无法还原，请重新核对') from exc


def enhanced_variant(variant):
    return variant in ('C', 'D', 'E', 'F')


class EventTools:
    """冻结归属，不允许通过工具参数选择项目、章节或任务。"""

    def __init__(self, llm, inputs, left, right):
        budget = llm.budget
        self.owner = Ownership(budget.project_id, 'draft' if budget.is_draft else 'chapter',
                               budget.plan_id, budget.task_id, inputs)
        saved = budget.event_progress or {}
        self.review_ownership = budget.variant == 'E'
        self.enhanced = enhanced_variant(budget.variant)
        self.book = CandidateBook(self.owner, window=(left, right), issued=saved.get('issued', ()),
                                  check_coverage=self.enhanced)
        self.book.restore(self.owner, saved.get('commands', ()))
        if saved and saved.get('feedback') is None:
            saved['feedback'] = json.dumps(self._feedback(self.book.read(self.owner)), ensure_ascii=False)
        self.charge = llm.tool
        self.window = left, right

    def correction_error(self, call, extras):
        """局部修正不能替换整份提交或借新关系覆盖已成立的判断。"""
        if extras:
            return '工具参数错误：' + '、'.join(sorted(extras))
        receipt = self.book.read(self.owner)
        if not receipt or (not self.enhanced and not receipt.report.issues):
            return None
        args = call['args']
        if call['name'] == 'submit_events':
            check = EventReview(self.owner.basis, args.get('body'), window=self.window)
            if not check.base:
                return check.failure or '原文覆盖或定位错误'
            return '提交冲突，请仅修正未决位置'
        return self._edit_error(receipt, args)

    def _edit_error(self, receipt, args):
        if not isinstance(args.get('ref'), str):
            return '工具参数错误：ref'
        path = receipt.refs.get(args['ref'])
        if not path:
            return '引用不可用'
        i, j, field, *slot = path
        issues = [item for item in receipt.report.issues if item.position[:2] == (i, j)]
        value = args.get('value')
        if self.enhanced and field == 'event' and args.get('add') in ('ownership_review', 'relations'):
            return _review_error(receipt, args, i, j)
        if field == 'event' and args.get('add') == 'participants':
            event = receipt.report.verified.events[receipt.event_indices[i, j]]
            return self._participant_error(issues, value, event)
        if field != 'relations' or args.get('add'):
            return '超出未决关系修正范围'
        return self._relation_error(receipt, issues, value, i, j, slot)

    @staticmethod
    def _participant_error(issues, value, event):
        try:
            participant = EventParticipant.model_validate(value)
        except ValidationError as error:
            return '角色结构错误：' + '、'.join('.'.join(map(str, e['loc'])) for e in error.errors())
        if participant.features:
            return '补交参与者不能新增特征'
        for issue in issues:
            for side in issue.missing_participants:
                if issue.link[side] == (participant.ref or participant.name):
                    kind = issue.link.get('kind')
                    if kind in ('owns', 'keeps') and side == 'subject':
                        return _missing_subject_error(participant, event, kind)
                    if kind == '所属' and side == 'target' and participant.role != '所有者':
                        return '所属变更缺少复核依据'
                    return None
        return '超出未决关系修正范围'

    @staticmethod
    def _relation_error(receipt, issues, value, i, j, slot):
        if value is None:
            return '未决关系不可直接删除'
        try:
            link = ObjectRelation.model_validate(value)
        except ValidationError as error:
            return '关系结构错误：' + '、'.join('.'.join(map(str, e['loc'])) for e in error.errors())
        issue = next((item for item in issues if item.position[2] == slot[0]), None)
        if not issue:
            return f'{link.kind}不在本次修正范围'
        if isinstance(issue.link, dict):
            fixed = {'kind', 'status'}
            if link.kind in CANDIDATE_RELATIONS:
                fixed.update({'subject', 'target'} - issue.reasons.keys())
            if any(field in issue.link and issue.link[field] != getattr(link, field) for field in fixed):
                return f'{link.kind}变更缺少复核依据'
        # 仍有明确结构或端点问题时交由原校验器给出下一轮定位。
        if link.subject != link.target and issue.link != link.model_dump():
            event = receipt.report.verified.events[receipt.event_indices[i, j]]
            names = {p.ref or p.name for p in event.participants}
            if {link.subject, link.target} <= names:
                return f'{link.kind}变更缺少复核依据'
        return None

    def _feedback(self, receipt):
        """实验 E 组提示核对已通过结构检查的归属，不据此裁决真假。"""
        data = _progress(receipt)
        for issue in data.get('issues', []):
            if not issue['source']:
                continue
            start, end = issue['source']
            issue['excerpt'] = self.owner.basis.raw_text[start:end]
            allowed = ['查证原文']
            if issue['missing_participants']:
                allowed.append('仅补本事件缺失参与者')
            elif 'ownership' not in issue['reasons']:
                allowed.append('仅修正本条未决关系')
            issue['next_actions'] = [*allowed, '保留未决']
        if self.review_ownership and any(link['kind'] == 'owns' for event in data.get('events', [])
                                         for link in event.get('relations', [])):
            data['ownership_review'] = '逐条核对拥有关系的适用范围、原文支持与反证，区分动作、陈述、人物相信和客观归属。'
        return data

    def tools(self):
        """每次变更返回当次回执，独立查询始终返回最新状态。"""
        @tool
        def submit_events(request: str, body: dict) -> dict:
            """首次提交完整分段与事件，关系和参与者可后补。request 是本次提交唯一编号。"""
            try:
                return self._feedback(self.book.submit(self.owner, request, body))
            except CandidateRejected as error:
                return {'blocked': str(error)}
            except (PermissionError, ValueError):
                return {'blocked': '提交冲突、结构或原文覆盖错误，无法可靠定位'}

        @tool
        def edit_event(request: str, ref: str, value: dict | None = None, add: str | None = None) -> dict:
            """按引用替换成员，省略值撤回。向事件追加时 add 为 participants 或 relations。新提交用新编号。"""
            try:
                return self._feedback(self.book.edit(self.owner, request, ref, value, add=add))
            except (PermissionError, ValueError):
                return {'blocked': '提交冲突或候选不可用'}

        @tool
        def event_progress() -> dict:
            """查当前事件、引用、问题与待处理范围。引用路径按原始提交从零计数。"""
            self.charge()
            return self._feedback(self.book.read(self.owner))

        if self.enhanced:
            edit_event.description += (  # pylint: disable=no-member
                '按事件引用补交拥有关系认知时 add 为 ownership_review，value 含 source（从零计数的证据事件序号）、'
                'actor（认知者原名）、stance（相信或误认）、subject 和 target（所审事件内拥有者和物的引用）。')
        return [submit_events, edit_event, event_progress]

    def finish(self, response):
        """一次返回和分次提交都必须通过同一候选簿。"""
        receipt = self.book.read(self.owner)
        try:
            body = json.loads(response.text)
            if receipt is None:
                self.book.submit(self.owner, 'final', body)
            elif body != {'done': True} or body['done'] is not True:
                raise ValueError
            return self.book.eligible(self.owner)
        except (ValueError, PermissionError) as error:
            if isinstance(error, CandidateRejected) and str(error).startswith('原文定位拒绝'):
                raise DirectingOutputError(str(error)) from error
            raise DirectingOutputError('候选结构或原文定位未通过') from error


def _missing_subject_error(participant, event, kind):
    if participant.role != '仅被谈论':
        relation = '拥有' if kind == 'owns' else '保管'
        return f'补充{relation}关系不能新增动作职责'
    if participant.name not in event.excerpt:
        return '参与者缺少本事件原文依据'
    # 同一处提及不能换用新引用再补一次。
    if any(p.name == participant.name for p in event.participants):
        return '补交参与者与已有身份重复'
    return None


def _progress(receipt):
    if receipt is None:
        return {'complete': False, 'pending': ['尚未提交事件']}
    report = receipt.report
    # 旧工具回执的 complete 表示候选提交完整。身份依赖仍由 stage 决定是否可交付。
    complete = report.complete and not receipt.stage.get('review_required') and not receipt.stage.get('missing_actions')
    return dict(complete=complete, stage=receipt.stage, refs=receipt.refs, changed=receipt.changed,
                events=[event.model_dump(exclude_defaults=True) for event in report.verified.events],
                issues=[asdict(issue) for issue in report.issues], pending=receipt.stage.get('pending_relations', report.pending + [i.position for i in report.issues]),
                blocked=report.blocked, deviations=report.deviations)


def diagnostic_query(data, basis, spans):
    """只对单一缺端、已知身份和本事件内唯一字面出处追加逐字查询。"""
    issues = data.get('issues', [])
    if len(issues) != 1:
        return None
    issue = issues[0]
    link = issue.get('link')
    if not isinstance(link, dict) or not isinstance(link.get('kind'), str):
        return None
    endpoint = {'所属': 'target', 'owns': 'subject'}.get(link['kind'])
    if (not endpoint or tuple(issue.get('missing_participants', ())) != (endpoint,) or len(issue['reasons']) != 1
            or [*issue['position'][:2], 'event'] not in data['refs'].values()):
        return None
    name = issue['link'][endpoint]
    left, right = issue['source']
    if not name or not any(a <= left < right <= b for a, b in spans):
        return None
    identities = [item for item in basis.identities if item.get('name') == name]
    if len(identities) != 1 or identities[0].get('needs_review'):
        return None
    return name if basis.raw_text[left:right].count(name) == 1 else None


def _review_error(receipt, args, i, j):
    """有反证在先时只允许追加将被隔离的同一判断。"""
    if args['add'] == 'ownership_review':
        return None
    for review in receipt.stage.get('ownership_reviews', ()):
        if (review['event'] == receipt.event_indices[i, j] and review['outcome'] != '无冲突'
                and args.get('value') == dict(subject=review['subject'], target=review['target'],
                                              kind='owns', status='成立')):
            return None
    return '超出未决关系修正范围'
