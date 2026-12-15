/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AdoptedObject } from './AdoptedObject';
import type { SceneObjectCandidate } from './SceneObjectCandidate';
export type CrossSceneItem = {
    basis_changed?: boolean;
    scene_id: string;
    task_id: (string | null);
    candidate: (SceneObjectCandidate | AdoptedObject);
    extracted_candidate?: (SceneObjectCandidate | null);
    extracted_appearance_id?: (string | null);
    appearance_id?: string;
    adopted: boolean;
    selected?: (boolean | null);
    read_only?: boolean;
    story_id?: (string | null);
    asset_id?: (string | null);
    image_file_id?: (string | null);
    match_ids?: Array<string>;
    reason_code?: ('match_required' | 'image_changed' | 'updated' | 'shared_image' | 'identity_unconfirmed' | null);
    reason?: (string | null);
};
