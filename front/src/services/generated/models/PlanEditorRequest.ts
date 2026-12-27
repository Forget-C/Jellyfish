/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 窗口每次打开使用新凭据。接管须带上所见归属版本，刷新可凭原凭据移交。
 */
export type PlanEditorRequest = {
    edit_token: string;
    action: 'open' | 'renew' | 'takeover' | 'release';
    previous_token?: (string | null);
    expected?: (string | null);
};
