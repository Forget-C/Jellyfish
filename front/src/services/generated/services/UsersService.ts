/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_CurrentUser_ } from '../models/ApiResponse_CurrentUser_';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class UsersService {
    /**
     * Get Current User
     * 返回当前用户和本租户成员展示信息。
     * @returns ApiResponse_CurrentUser_ Successful Response
     * @throws ApiError
     */
    public static getCurrentUser(): CancelablePromise<ApiResponse_CurrentUser_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/users/me',
        });
    }
}
