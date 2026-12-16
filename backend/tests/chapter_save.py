"""为不涉及并发的测试准备当前章节基线，显式版本始终优先。"""


async def save_chapter(client, path, *, json):
    if 'expected_basis_version' not in json:
        current = (await client.get(path)).raise_for_status().json()['data']
        json = dict(json, expected_basis_version=current['basis_version'])
    return await client.patch(path, json=json)


def save_chapter_sync(client, path, *, json):
    current = client.get(path).raise_for_status().json()['data']
    return client.patch(path, json=dict(json, expected_basis_version=current['basis_version']))
