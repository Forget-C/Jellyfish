/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DesignMediaExample } from './DesignMediaExample';
import type { DesignScope } from './DesignScope';
import type { InputBinding } from './InputBinding';
import type { ProcessingAudioExample } from './ProcessingAudioExample';
import type { ReferenceDesignField } from './ReferenceDesignField';
/**
 * 声音要素和层次分别保留创作要求。
 */
export type SoundArrangementCard = {
    id: string;
    type_version?: number;
    scope?: DesignScope;
    source_locator?: string;
    input_bindings?: Array<InputBinding>;
    examples?: Array<(DesignMediaExample | ProcessingAudioExample)>;
    type?: 'direction.sound';
    source_description?: ReferenceDesignField;
    environment?: ReferenceDesignField;
    action_sound?: ReferenceDesignField;
    music?: ReferenceDesignField;
    hierarchy?: ReferenceDesignField;
};

