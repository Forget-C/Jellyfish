# 11: 存储范围与旧目录

**What to build:** 隔离原件、衍生、临时及交付目录，按原地址使用默认租户旧文件。（S02d 用户故事 10、60、127、135）

**Blocked by:** 01、03

**Status:** ready-for-agent

**交付范围**　C 文件。

**验收边界**　使用现有存储适配契约，在隔离对象存储的同桶不同范围检验逻辑路径。

- [x] 受限存储根据可信范围处理新原件、生成、衍生、缓存、临时及交付对象。服务无需拼接物理目录，相同名称和内容不能跨租户命中。
- [x] 旧原件、生成、预览和专用交付目录明确映射到默认租户。原逻辑引用与物理位置保持不变，相邻目录、存储根及未知对象不自动归入。
- [x] 合法旧样本可读取，越界路径不能访问。升级不批量下载、搬迁、去重或清理，受限维护入口不扩大范围。

## Comments

基于 `1f706d91e`，以 `app.core.tenant_storage.TenantStorageBackend(storage_backend, principal.membership)` 绑定可信成员。内部使用 files/、generated/、previews/、cache/ 和 temporary/。对专用交付后端指定 `delivery=True`，仅接受 provider-references/v1/sha256/。默认租户沿用原三类内部目录和专用交付目录。其余范围按租户标识的 UTF-8 十六进制分段。适配器构造不枚举、搬迁或清理任何对象。目录映射不代表业务使用权。

- 在临时 MinIO 19111 同桶下，从缺失适配器、旧对象无法命中、越界未拒绝、交付未区分逐项推进至 `tests/services/test_tenant_storage.py` 26 项通过。核对同名同内容各自读写、截取、复制、分页、独立删除、同地址旧对象、未知目录和路径拒绝。专属容器已停止并自动移除。
- 合并运行存储配置、存储联调和本票测试，45 通过、1 失败。既有 `test_signed_provider_get_reads_original_and_expires` 回拨签名时钟时提前在 HeadObject 403，未生成过期地址。未含本票的集成树复现相同失败。14 需限定过期实验时钟的影响并复验。
- 本票只验证存储适配契约。业务访问和签发接入、实际交付副本内容核验、扫描授权及游标绑定由 12、14、17 等票补验。未作端到端隔离结论。
- Pylint 初次对 Pydantic 字段的 encode 调用报 no-member，改用显式 UTF-8 字节编码后，uv run --no-sync pylint app 通过，10.00/10。
