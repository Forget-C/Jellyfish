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
