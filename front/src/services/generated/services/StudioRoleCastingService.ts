/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_dict_str__PlanCastingSuggestion__ } from '../models/ApiResponse_dict_str__PlanCastingSuggestion__';
import type { ApiResponse_RoleCasting_ } from '../models/ApiResponse_RoleCasting_';
import type { CastingChange } from '../models/CastingChange';
import type { CastingPosition } from '../models/CastingPosition';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioRoleCastingService {
    /**
     * Resolve
     * 核对所选位置的项目关联和现值，不改变方案。
     * @returns ApiResponse_RoleCasting_ Successful Response
     * @throws ApiError
     */
    public static resolveRoleCasting({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: CastingPosition,
    }): CancelablePromise<ApiResponse_RoleCasting_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/role-casting/resolve',
            path: {
                'project_id': projectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Preview
     * 预览新方案可沿用的项目默认选角及待核对项。
     * @returns ApiResponse_dict_str__PlanCastingSuggestion__ Successful Response
     * @throws ApiError
     */
    public static previewPlanCasting({
        projectId,
        chapterId,
    }: {
        projectId: string,
        chapterId: string,
    }): CancelablePromise<ApiResponse_dict_str__PlanCastingSuggestion__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/role-casting/preview',
            path: {
                'project_id': projectId,
            },
            query: {
                'chapter_id': chapterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Read
     * 独立读取某一项目故事角色的候选和默认。
     * @returns ApiResponse_RoleCasting_ Successful Response
     * @throws ApiError
     */
    public static readRoleCasting({
        projectId,
        identityId,
        roleId,
    }: {
        projectId: string,
        identityId: string,
        roleId?: (string | null),
    }): CancelablePromise<ApiResponse_RoleCasting_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/role-casting/{identity_id}',
            path: {
                'project_id': projectId,
                'identity_id': identityId,
            },
            query: {
                'role_id': roleId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Save
     * 追加候选或明确设置默认，不替换其他阶段或方案。
     * @returns ApiResponse_RoleCasting_ Successful Response
     * @throws ApiError
     */
    public static saveRoleCasting({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: CastingChange,
    }): CancelablePromise<ApiResponse_RoleCasting_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/projects/{project_id}/role-casting',
            path: {
                'project_id': projectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
}
