/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 可见的资产使用位置。项目为空时属于共享库。
 */
export type FileAssetLocation = {
    kind: string;
    project_id: (string | null);
    project_name: (string | null);
    asset_id: string;
    asset_name: string;
    image_id?: (number | null);
    reference_role?: (string | null);
    source_image_id?: (number | null);
    look_id?: (string | null);
    look_name?: (string | null);
    look_image_id?: (string | null);
    view_angle?: (string | null);
    borrowed?: boolean;
    borrowed_purpose?: (string | null);
};
