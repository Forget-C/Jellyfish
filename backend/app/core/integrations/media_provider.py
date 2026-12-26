"""一次提交或一次查询的供应商边界；不持有数据库、不循环等待、不重试创建。"""

from __future__ import annotations

from typing import Any
from urllib.parse import quote

import httpx

from app.core.contracts.provider import ProviderConfig
from app.core.contracts.model_provider import ModelProviderConfigurationError
from app.core.contracts.provider_media import (
    REMOTE_TASK_ACCESS_STATUSES, MediaModelProvider, MediaResult, PollObservation, ProviderImageInput, ProviderVideoInput, RemoteCancellation,
    RemoteTaskReference,
)
from app.core.integrations.image_capabilities import prepare_image_options
from app.core.integrations.kling import omni as kling_omni
from app.core.integrations.kling.task_api import extract_task_id, find_task, normalize_video_state, unwrap_video_task
from app.core.integrations.kling.images import build_create_image_request as kling_image_request
from app.core.integrations.kling.video_payload import build_create_video_request as kling_video_request
from app.core.integrations.openai.video_payload import build_create_video_body as openai_video_body
from app.core.integrations.vidu.images import build_create_image_body as vidu_image_body
from app.core.integrations.vidu.video_payload import build_create_video_request as vidu_video_request
from app.core.integrations.volcengine.video_payload import build_create_task_body as volcengine_video_body
from app.core.integrations.volcengine.images import build_volcengine_image_generations_url

_DEFAULT_URLS = {
    "openai": "https://api.openai.com/v1", "volcengine": "https://ark.cn-beijing.volces.com/api/v3",
    "vidu": "https://api.vidu.cn", "kling": "https://api-beijing.klingai.com",
}
_KLING_OFFICIAL_HOSTS = {"api.klingai.com", "api-beijing.klingai.com", "api-singapore.klingai.com"}


def supports_remote_cancel(provider: str, kind: str) -> bool:
    """只开放已经接入的供应商远端取消操作。"""
    return provider == "vidu" and kind in {"image_generation", "video_generation"}


class SubmissionUnconfirmed(RuntimeError):
    """创建响应未能证明任务已受理或被拒绝。"""


class ProviderDataError(ValueError):
    """供应商成功响应缺少必需数据，应直接失败而不是重新创建。"""


def bind_media_provider(config: ProviderConfig, *, client: httpx.AsyncClient) -> MediaModelProvider:
    """绑定有已注册媒体操作的供应商，连接池仍由调用方管理。"""
    if config.provider not in _DEFAULT_URLS:
        raise ModelProviderConfigurationError(f"Unsupported media provider: {config.provider!r}")
    return MediaProvider(config, client=client)


class MediaProvider:
    """每次调用最多发送一次供应商 API 请求。"""

    def __init__(self, config: ProviderConfig, *, client: httpx.AsyncClient):
        self.config = config
        self.client = client

    async def _send(self, method: str, path: str, *, body=None, params=None) -> httpx.Response:
        cfg = self.config
        scheme = "Token" if cfg.provider == "vidu" else "Bearer"
        base = httpx.URL(cfg.base_url or _DEFAULT_URLS[cfg.provider])
        root = str(base.copy_with(query=None, fragment=None)).rstrip("/")
        if cfg.provider == "kling" and base.host in _KLING_OFFICIAL_HOSTS and base.path.rstrip("/") == "/v1":
            root = root.removesuffix("/v1")
        endpoint = root + path
        if cfg.provider == "volcengine" and path == "/images/generations":
            endpoint = build_volcengine_image_generations_url(root)
        url = httpx.URL(endpoint).copy_with(query=base.query or None)
        return await self.client.request(method, url.copy_merge_params(params or {}), json=body,
                                         headers={"Authorization": f"{scheme} {cfg.api_key}"})

    async def _request(self, method: str, path: str, *, body=None, params=None) -> dict:
        return self._decode(await self._send(method, path, body=body, params=params))

    def _decode(self, response: httpx.Response) -> dict:
        omni = self.config.provider == "kling" and response.request.url.path.endswith(kling_omni.OMNI_PATH)
        if not omni or response.status_code >= 500 or response.status_code == 408:
            response.raise_for_status()
        try:
            data = response.json()
        except ValueError as error:
            raise ProviderDataError("provider response is not JSON") from error
        if not isinstance(data, dict):
            raise ProviderDataError("provider response is not an object")
        if omni and response.is_client_error and data.get("message"):
            raise ProviderDataError(kling_omni.failure_reason(self.config, data.get("code") or response.status_code, data["message"]))
        if self.config.provider == "kling" and data.get("code") not in (None, 0, "0", 200, "200"):
            if omni:
                raise ProviderDataError(kling_omni.failure_reason(self.config, data.get("code"), data.get("message")))
            raise ProviderDataError("provider returned a non-success business code")
        response.raise_for_status()
        return data

    async def invoke(
        self, input_: ProviderImageInput | ProviderVideoInput, *, external_task_id: str | None = None,
    ) -> RemoteTaskReference | tuple[MediaResult, ...]:
        """异步接口返回远端 ID，同步图片返回结果；任何失败都不重试提交。"""
        response = await self.submit_once(input_, external_task_id=external_task_id)
        kling = self.config.provider == "kling"
        omni = isinstance(input_, ProviderVideoInput) and kling_omni.uses_omni(
            self.config.provider, input_.model, input_.subject_references,
            has_reference_images=bool(input_.reference_images),
        )
        kling_image = kling and isinstance(input_, ProviderImageInput)
        modern_kling = kling and "/omni-video/kling-4." in response.request.url.path
        try:
            data = self._decode(response)
        except ProviderDataError as error:
            if (omni or kling_image or modern_kling) and response.is_success and str(error) in {
                "provider response is not JSON", "provider response is not an object",
            }:
                raise SubmissionUnconfirmed("可灵受理回执无效") from error
            raise
        if omni or kling_image:
            receipt = data.get("data")
            task_id = receipt.get("id") if isinstance(receipt, dict) else None
            if not isinstance(task_id, str) or not task_id.strip():
                raise SubmissionUnconfirmed("可灵受理回执缺少任务 ID")
            if omni:
                return kling_omni.receipt(response, task_id.strip(), data.get("request_id"))
            return RemoteTaskReference("image_generation", task_id.strip())
        if modern_kling and not (extract_task_id(data) or "").strip():
            raise SubmissionUnconfirmed("可灵受理回执缺少任务 ID")
        if isinstance(input_, ProviderVideoInput):
            return RemoteTaskReference("video_generation", self._task_id(data), strict_task_id=modern_kling)
        if self.config.provider == "vidu":
            return RemoteTaskReference("image_generation", self._task_id(data))
        return self._outputs(data.get("data"))

    async def submit_once(
        self, input_: ProviderImageInput | ProviderVideoInput, *, connection_test=False,
        external_task_id: str | None = None,
    ) -> httpx.Response:
        """连接测试与生成共享首次提交。连接测试允许输入目录以外的可灵型号。"""
        cfg = self.config
        if isinstance(input_, ProviderImageInput):
            path, body = self._image_request(input_, connection_test)
        elif cfg.provider == "openai":
            path, body = "/videos", openai_video_body(input_)
        elif cfg.provider == "volcengine":
            path, body = "/contents/generations/tasks", volcengine_video_body(input_)
        elif cfg.provider == "vidu":
            path, body = vidu_video_request(input_)
        elif cfg.provider == "kling":
            path, body = kling_video_request(input_, connection_test=connection_test)
            if external_task_id and path.startswith("/omni-video/"):
                body.setdefault("options", {})["external_task_id"] = external_task_id
        else:
            raise ModelProviderConfigurationError(f"Unsupported video provider: {cfg.provider!r}")
        return await self._send("POST", path, body=body)

    def _image_request(self, inp: ProviderImageInput, connection_test: bool) -> tuple[str, dict]:
        cfg = self.config
        if cfg.provider == "vidu":
            return "/ent/v2/reference2image", vidu_image_body(inp)
        if cfg.provider == "kling":
            return kling_image_request(inp, connection_test=connection_test)
        inp = prepare_image_options(cfg.provider, inp)
        body: dict[str, Any] = {"prompt": inp.prompt, "model": inp.model}
        if inp.size:
            body["size"] = inp.size
        if inp.watermark is not None:
            body["watermark"] = inp.watermark
        path = "/images/generations"
        if cfg.provider == "openai":
            body["n"] = inp.n
            if inp.images:
                path = "/images/edits"
                body["images"] = [{"image_url": ref.image_url} for ref in inp.images]
            else:
                body["response_format"] = inp.response_format
        elif cfg.provider == "volcengine":
            body["n"] = inp.n
            body["response_format"] = inp.response_format
            if inp.seed is not None:
                body["seed"] = inp.seed
            if inp.images:
                body["image"] = [ref.image_url for ref in inp.images]
        return path, body

    async def lookup_submission(self, external_task_id: str) -> RemoteTaskReference | None:
        """可灵 4.x 单次查询外部 ID；缺失或不匹配时不登记远端任务。"""
        if self.config.provider != "kling":
            raise ModelProviderConfigurationError("This provider cannot look up external task IDs")
        data = await self._request("GET", "/tasks", params={"external_task_ids": external_task_id})
        results = data.get("data")
        if not isinstance(results, list):
            raise ProviderDataError("可灵提交核对响应无效")
        matches = [task for task in results if isinstance(task, dict) and task.get("external_id") == external_task_id]
        if len(matches) > 1:
            raise ProviderDataError("可灵提交核对返回了重复任务")
        if matches:
            return RemoteTaskReference("video_generation", self._task_id(matches[0]), strict_task_id=True)
        return None

    async def poll(self, reference: RemoteTaskReference) -> PollObservation:
        """仅查询已有 ID；成功但无结果、缺状态或未知状态均作为数据缺失处理。"""
        cfg = self.config
        image = reference.kind == "image_generation"
        task_id = reference.task_id
        if (reference.kind not in {"image_generation", "video_generation"}
                or (image and cfg.provider in {"openai", "volcengine"})):
            raise ModelProviderConfigurationError("This media operation cannot be polled")
        params = None
        if cfg.provider == "openai":
            path = f"/videos/{task_id}"
        elif cfg.provider == "volcengine":
            path = f"/contents/generations/tasks/{task_id}"
        elif cfg.provider == "vidu":
            path = f"/ent/v2/tasks/{task_id}/creations"
        else:
            path, params = "/tasks", {"task_ids": task_id}
        data = await self._request("GET", path, params=params)
        if cfg.provider == "kling" and (reference.omni or image):
            task = find_task(data, task_id)
            state = task.get("status")
            if state == "failed":
                operation = "Image 3.0" if image else "Omni"
                reason = kling_omni.failure_reason(self.config, state, task.get("message"), operation=operation)
                if image:
                    return PollObservation("failed", failure_message=reason)
                raise ProviderDataError(reason)
        elif cfg.provider == "kling":
            rows = data.get("data")
            if isinstance(rows, list):
                match = find_task(data, task_id)
                if match:
                    data = {"data": [match]}
                elif reference.strict_task_id or any(isinstance(entry, dict) and entry.get("id") for entry in rows):
                    raise ProviderDataError("可灵任务查询未返回匹配的任务 ID")
            elif reference.strict_task_id:
                raise ProviderDataError("可灵任务查询未返回有效任务列表")
            state = normalize_video_state(data)
        else:
            state = str(data.get("state") or data.get("status") or "").lower()
        if cfg.provider == "vidu" and state in {"created", "queueing"}:
            return PollObservation("running")
        if state in {"queued", "pending", "submitted", "processing", "running", "in_progress"}:
            return PollObservation("running")
        if state in {"failed", "failure", "cancelled", "canceled", "expired"}:
            message = None
            if cfg.provider == "kling" and not image:
                detail = unwrap_video_task(data).get("message")
                if isinstance(detail, str) and detail.strip():
                    message = kling_omni.failure_reason(cfg, state, detail)
            return PollObservation("cancelled" if state in {"cancelled", "canceled"} else "failed", failure_message=message)
        if state not in {"success", "succeed", "succeeded", "completed"}:
            raise ProviderDataError("provider task status is missing or unsupported")
        if cfg.provider == "openai":
            base = (cfg.base_url or _DEFAULT_URLS["openai"]).rstrip("/")
            outputs = (MediaResult(url=f"{base}/videos/{task_id}/content", headers={"Authorization": f"Bearer {cfg.api_key}"}),)
        elif cfg.provider == "volcengine":
            outputs = self._outputs([{"url": (data.get("content") or {}).get("video_url")}])
        elif cfg.provider == "vidu":
            outputs = self._outputs(data.get("creations"))
        elif reference.omni or image:
            output_type = "image" if image else "video"
            outputs = self._outputs([item for item in task.get("outputs", []) if isinstance(item, dict) and item.get("type") == output_type])
        else:
            outputs = self._outputs([item for item in unwrap_video_task(data).get("outputs", []) if item.get("type") == "video"])
        return PollObservation("succeeded", outputs)

    async def cancel(self, reference: RemoteTaskReference) -> RemoteCancellation:
        """按 Vidu 取消端点回执判定结果，已受理时继续查询原 ID。"""
        cfg = self.config
        if not supports_remote_cancel(cfg.provider, reference.kind):
            return "unsupported"
        base = (cfg.base_url or _DEFAULT_URLS[cfg.provider]).rstrip("/")
        task_id = quote(reference.task_id, safe="")
        response = await self.client.post(
            f"{base}/ent/v2/tasks/{task_id}/cancel", headers={"Authorization": f"Token {cfg.api_key}"},
            json={"id": reference.task_id},
        )
        if response.status_code in REMOTE_TASK_ACCESS_STATUSES:
            response.raise_for_status()
        if 400 <= response.status_code < 500 and response.status_code not in {408, 429}:
            return "rejected"
        response.raise_for_status()
        if response.status_code == 202:
            return "accepted"
        if not response.content:
            return "confirmed"
        body = response.json()
        if not isinstance(body, dict):
            raise ProviderDataError("provider cancellation response is not an object")
        if body.get("code") not in (None, 0, "0", 200, "200"):
            return "rejected"
        confirmed = not body or str(body.get("state") or body.get("status")).lower() in {"cancelled", "canceled"}
        return "confirmed" if confirmed else "accepted"

    @staticmethod
    def _task_id(data: dict) -> str:
        """成功创建必须返回非空 ID，不引入不确定状态或再次提交。"""
        task_id = extract_task_id(data)
        if not task_id or not task_id.strip():
            raise ProviderDataError("provider_task_id_missing")
        return task_id.strip()

    @staticmethod
    def _outputs(data) -> tuple[MediaResult, ...]:
        """要求每个声明输出都具备结果数据，避免悄悄丢弃缺失项。"""
        if not isinstance(data, list) or not data:
            raise ProviderDataError("provider_outputs_missing")
        outputs = []
        for item in data:
            if not isinstance(item, dict) or not (item.get("url") or item.get("image_url") or item.get("b64_json")):
                raise ProviderDataError("provider_output_data_missing")
            url = item.get("url") or item.get("image_url")
            b64 = item.get("b64_json")
            if (url is not None and not isinstance(url, str)) or (b64 is not None and not isinstance(b64, str)):
                raise ProviderDataError("provider_output_data_invalid")
            outputs.append(MediaResult(url=url, b64_json=b64))
        return tuple(outputs)
