/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CreateIdentity } from './CreateIdentity';
/**
 * 一组主动勾选的身份、属性及关联资料。
 */
export type IdentityGroup = {
    identities: Array<CreateIdentity>;
    dependent: Array<string>;
};
