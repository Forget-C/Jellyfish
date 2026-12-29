/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { FileAssetLocation } from './FileAssetLocation';
import type { FileCanvasLocation } from './FileCanvasLocation';
import type { FileFixedLocation } from './FileFixedLocation';
import type { FilePlanLocation } from './FilePlanLocation';
import type { FileReportImpact } from './FileReportImpact';
import type { FileTaskLocation } from './FileTaskLocation';
import type { FileTypeEnum } from './FileTypeEnum';
import type { FileUsageRead } from './FileUsageRead';
/**
 * 含 file_usages 列表（详情接口）。
 */
export type FileDetailRead = {
    /**
     * 文件 ID
     */
    id: string;
    /**
     * 文件类型
     */
    type: FileTypeEnum;
    /**
     * 文件名/标题
     */
    name: string;
    /**
     * 缩略图 URL/路径
     */
    thumbnail?: string;
    /**
     * 标签
     */
    tags?: Array<string>;
    deleted?: boolean;
    /**
     * 原件字节数，缺失表示未知
     */
    size_bytes?: (number | null);
    /**
     * 可核实的完整生成输出登记时间，缺失表示未知
     */
    generated_at?: (string | null);
    /**
     * 目录使用状态，未核清时为 unknown
     */
    usage_status?: ('unused' | 'history' | 'in_use' | 'unknown' | null);
    /**
     * 当前主体的一项有效读取依据，不表示可删除或可查看全部用途
     */
    read_basis?: ('tenant_admin' | 'owner' | 'project' | 'task' | 'asset' | null);
    /**
     * 未完成的删除遇到存储故障，将自动重试
     */
    delete_storage_failed?: boolean;
    /**
     * deleted 布尔值表示不可用。pending 为已受理，deleted 为后台已清理原件
     */
    deletion_status?: ('pending' | 'deleted' | null);
    canvas_locations?: (Array<FileCanvasLocation> | null);
    /**
     * 历史原件资格预览，不授予删除权限。普通无历史文件仍按原入口核对
     */
    history_eligibility?: 'retain' | 'extra_confirmation' | 'eligible';
    report_impacts?: Array<FileReportImpact>;
    /**
     * 按可见画布 ID 列出本原件的人工素材备注
     */
    material_notes?: Record<string, string>;
    task_locations?: Array<FileTaskLocation>;
    /**
     * 可回看的项目生成任务 ID
     */
    generation_task_id?: (string | null);
    /**
     * 可见项目归属，按项目 ID 映射名称
     */
    projects?: Record<string, string>;
    /**
     * 可直接核对删除的唯一归属项目，申请时重新校验
     */
    deletion_project_id?: (string | null);
    /**
     * 本人批量清单中该原件的核对版本，批量确认时逐件提交
     */
    batch_revision?: (string | null);
    /**
     * 归属或历史影响的核对版本，非空时须随删除申请提交
     */
    deletion_revision?: (string | null);
    /**
     * 可在全局核对删除。单项目历史原件提交所属项目，多项目须确认全部归属
     */
    can_request_deletion?: boolean;
    /**
     * 可申请移除归属的项目，提交时另核使用与保护
     */
    removal_project_ids?: Array<string>;
    plan_locations?: Array<FilePlanLocation>;
    fixed_locations?: Array<FileFixedLocation>;
    /**
     * 未核实的制作登记 ID，保留既有保护
     */
    unverified_directing_usages?: Array<number>;
    asset_locations?: Array<FileAssetLocation>;
    /**
     * 仅计有权查看的实际位置和用途，不含归属及历史
     */
    visible_usage_count?: number;
    /**
     * 已核清的实际使用处数，未知或受限时为空
     */
    usage_count?: (number | null);
    usages?: Array<FileUsageRead>;
    width?: (number | null);
    height?: (number | null);
};
