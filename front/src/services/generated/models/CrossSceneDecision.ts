/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 正式采用时再次核对用户所见的候选与参考图。
 */
export type CrossSceneDecision = {
    appearance_id?: (string | null);
    appearance_name?: (string | null);
    task_id: (string | null);
    review_update?: boolean;
    reference_changed?: boolean;
    name?: (string | null);
    description?: (string | null);
    /**
     * 本草稿同类型的故事身份，允许先采用任意成员。
     */
    story_id: string;
    asset_id?: (string | null);
    image_file_id?: (string | null);
};
