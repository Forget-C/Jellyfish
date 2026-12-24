/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { AssetViewAngle } from './AssetViewAngle';
import type { ProfileLookSource } from './ProfileLookSource';
/**
 * 档案视角由创作者单独确认。
 */
export type ProfileImageChoice = {
    source: (ProfileLookSource | AssetPromptReference);
    view_angle: AssetViewAngle;
};
