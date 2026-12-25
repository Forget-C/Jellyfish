/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 仅返回本次解除会改变的选择和可披露的阻止原因。
 */
export type ActorPhotoRemoval = {
    review: string;
    file_id: string;
    view_angle: string;
    last: boolean;
    primary: boolean;
    view_default: boolean;
    next_primary: (number | null);
    next_default: (number | null);
    blockers: Array<string>;
};

