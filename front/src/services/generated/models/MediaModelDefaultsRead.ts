/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ModelCapabilityProfile_Output } from './ModelCapabilityProfile_Output';
import type { ModelOperationCapabilities } from './ModelOperationCapabilities';
/**
 * 型号的本地预设及独立于声明的适配器能力。
 */
export type MediaModelDefaultsRead = {
    capability_profile: ModelCapabilityProfile_Output;
    adapter_capabilities: ModelOperationCapabilities;
};

