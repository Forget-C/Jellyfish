"""独立对象关系沿用项目关系含义，引用本章身份。"""
from app.core.contracts.chapter_relations import RelationClaim
from app.core.story_relations import Endpoint
from app.services.chapters.analysis_scope import covered
from app.services.story_facts.relations import chapter_relation


def _endpoints(inputs, span):
    """两端须在原句有实际身份锚点、别名或已确定指代，不按名称推断。"""
    def valid(row):
        return (not row.get('needs_review') and covered(row, inputs.authorized)
                and inputs.raw_text[row['start']:row['end']] == row['excerpt'])

    references = {key for row in inputs.prior.get('references', [])
                  if row['certainty'] == '已确定' and valid(row) and covered(row, [span])
                  and all(map(valid, row.get('evidence', []))) for key in row['targets']}
    endpoints = {}
    for item in inputs.identities:
        if not valid(item) or not all(map(valid, item.get('evidence', []))):
            continue
        key = item['id']
        if key in references or any(valid(row) and covered(row, [span])
                                    for row in [item, *item.get('aliases', [])]):
            endpoints[key] = Endpoint(key, item.get('attributes', {}).get('kind'))
    return endpoints


def read_relations(body, inputs):
    """按共用定义统一方向，保留不同出处与适用范围。"""
    rows = []
    if not isinstance(body.get('relations', []), list):
        raise ValueError('对象关系须逐条提交')
    for raw in body.get('relations', []):
        claim = RelationClaim.model_validate(raw)
        end = claim.start + len(claim.excerpt)
        quote = dict(start=claim.start, end=end)
        if (not covered(quote, inputs.authorized) or inputs.raw_text[claim.start:end] != claim.excerpt
                or not any(row['start'] <= claim.start and row['end'] >= end and not row.get('needs_review')
                           and row['category'] in ('剧情正文', '背景设定')
                           and inputs.raw_text[row['start']:row['end']] == row['excerpt']
                           for row in inputs.classifications)):
            raise ValueError('请核对关系的原文及分类')
        endpoints = _endpoints(inputs, (claim.start, end))
        if not {claim.source, claim.target} <= endpoints.keys():
            raise ValueError('请核对关系两端的故事身份与逐处所指')
        link = chapter_relation(claim.code, endpoints[claim.source], endpoints[claim.target],
                                reverse=claim.reverse, qualifiers=claim.qualifiers)
        if link.status != 'confirmed':
            raise ValueError('请核对关系含义、方向及身份类型')
        row = dict(claim.model_dump(exclude={'reverse'}), source=link.source, target=link.target,
                   end=end, forward=link.read(link.source)[0], backward=link.read(link.target)[0],
                   forward_en=link.read(link.source, 'en')[0], backward_en=link.read(link.target, 'en')[0])
        if row not in rows:
            rows.append(row)
    return rows
