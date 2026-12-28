/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 锁定来源修订和采用稿，指定章节版本时改用该版正式剧本另建。
 */
export type PlanCopy = {
    target_id: string;
    name: string;
    revision: number;
    basis_version: string;
    chapter_version?: (string | null);
    requirements: boolean;
    statement: boolean;
    designs: boolean;
    objects: boolean;
    /**
     * 勾选制作对象时仅带入这些对象的安排与适用造型，省略则取全部
     */
    object_ids?: (Array<string> | null);
    /**
     * 按原顺序复用指定正式镜头
     */
    shot_ids?: (Array<string> | null);
    /**
     * 带入这些镜头的图片及外部位置
     */
    still_shot_ids?: (Array<string> | null);
    /**
     * 视频主拍法及所选备选，备选须同时选主拍法
     */
    approach_ids?: (Array<string> | null);
};
