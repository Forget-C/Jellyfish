/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { BasisTextOutputPayload } from './BasisTextOutputPayload';
import type { CanvasFrameSelection } from './CanvasFrameSelection';
import type { CriterionReferencePayload } from './CriterionReferencePayload';
import type { DescriptionTextPayload } from './DescriptionTextPayload';
import type { DesignMediaOrigin } from './DesignMediaOrigin';
import type { DesignTextPayload } from './DesignTextPayload';
import type { DialogueReferencePayload } from './DialogueReferencePayload';
import type { MediaOutputPayload } from './MediaOutputPayload';
import type { NamedImagePayload } from './NamedImagePayload';
import type { NarrativeReferencePayload } from './NarrativeReferencePayload';
import type { ObjectReferencePayload } from './ObjectReferencePayload';
import type { OutputIdentity } from './OutputIdentity';
import type { SpatialReferencePayload } from './SpatialReferencePayload';
import type { TextOutputPayload } from './TextOutputPayload';
/**
 * 已发布的实际输出，运行层可注入模型当前输出而无需虚构未来结果。
 */
export type CanvasResolvedOutput = {
    source: OutputIdentity;
    modality: 'text' | 'image' | 'video' | 'audio';
    payload?: ((BasisTextOutputPayload | DialogueReferencePayload | TextOutputPayload | MediaOutputPayload | ObjectReferencePayload | DescriptionTextPayload | NamedImagePayload | DesignTextPayload | SpatialReferencePayload | NarrativeReferencePayload | CriterionReferencePayload) | null);
    text?: (string | null);
    file_id?: (string | null);
    token?: string;
    audio_track_count?: (number | null);
    frame_selection?: (CanvasFrameSelection | null);
    processing_status?: ('awaiting_selection' | 'waiting' | 'processing' | 'ready' | 'failed' | null);
    processing_task_id?: (string | null);
    processing_error?: (string | null);
    available?: boolean;
    basis_current?: boolean;
    result_set_id?: (string | null);
    design_sources?: Array<DesignMediaOrigin>;
};

