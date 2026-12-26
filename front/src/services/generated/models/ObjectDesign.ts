/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PropRelation } from './PropRelation';
/**
 * 本场的表现用途。群体总数包含已单列的同场制作对象。
 */
export type ObjectDesign = {
    scene_id: string;
    object_id: string;
    purposes: Array<'subject' | 'background' | 'costume' | 'location' | 'prop'>;
    total?: (number | null);
    members: Array<string>;
    relations: Array<PropRelation>;
    look_id?: (string | null);
    reference_file_id?: (string | null);
    reference_note?: string;
    variation?: string;
};
