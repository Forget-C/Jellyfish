"""从公开档案读取副本核对参数。"""


async def actor_photos(client, actor):
    response = await client.get(actor + "/images")
    response.raise_for_status()
    return [
        {key: image[key] for key in ("id", "file_id", "view_angle", "is_primary", "is_view_default")}
        for image in response.json()["data"]["items"] if image["file_id"]
    ]
