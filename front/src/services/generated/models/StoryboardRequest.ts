/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 显式创建目标画布并提交一次文本分镜。
 */
export type StoryboardRequest = {
    request_id: string;
    name?: string;
    text_model_id?: (string | null);
    production_model_id?: (string | null);
    pending_modality?: ('image' | 'video' | null);
    mode?: 'complete' | 'faithful';
    basis_token?: (string | null);
    use_saved_objects?: boolean;
    interactive?: boolean;
};

