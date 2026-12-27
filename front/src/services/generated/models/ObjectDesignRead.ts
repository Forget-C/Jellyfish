/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ObjectChoice } from './ObjectChoice';
import type { PropRelation } from './PropRelation';
export type ObjectDesignRead = {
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
    choice?: (ObjectChoice | null);
};
