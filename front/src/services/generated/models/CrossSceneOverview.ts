/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetSummary } from './AssetSummary';
import type { CrossSceneItem } from './CrossSceneItem';
import type { OrganizationReport } from './OrganizationReport';
import type { OrganizationUndo } from './OrganizationUndo';
export type CrossSceneOverview = {
    undo?: (OrganizationUndo | null);
    report?: (OrganizationReport | null);
    revision: number;
    items: Array<CrossSceneItem>;
    assets: Array<AssetSummary>;
};
