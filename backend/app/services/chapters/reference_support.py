"""同组出处合读，独立组只需一组成立。失效组仍可在原注解回看。"""


def retain_support(row, invalid):
    """返回是否还有完整组。默认按原有单组契约处理，反证与揭示限制不可绕开。"""
    evidence = row.get('evidence', [])
    broken = {item.get('group', 1) for item in evidence if invalid(item)}
    if not broken:
        return True
    if any(item.get('purpose') for item in evidence):
        return False
    active = [item for item in evidence if item.get('group', 1) not in broken]
    if not active:
        return False
    row['withdrawn_evidence'] = row.get('withdrawn_evidence', []) + [
        item for item in evidence if item.get('group', 1) in broken]
    row['evidence'] = active
    return True


def disputed_reference(row, questions) -> str | None:
    """作用于单次候选或读取副本，排除只限于已纠正的目标与位置。"""
    def disputed(cite):
        for item in questions:
            if item['start'] >= cite['end'] or item['end'] <= cite['start']:
                continue
            review = item.get('review', {})
            if item.get('needs_review') or review.get('paused', True):
                return True
            if review.get('excluded') and review['target'] in row['targets']:
                return True
        return False

    # 直接命中身份疑问时禁止改判。只有依据失效时，允许改用独立出处修正该处指代。
    if disputed(row):
        return 'identity_question'
    if not retain_support(row, disputed):
        return 'dependency'
    return None
