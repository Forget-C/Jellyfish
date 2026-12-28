/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AudioContentCard } from './AudioContentCard';
import type { AudioTrackCard } from './AudioTrackCard';
import type { CanvasFixedSource } from './CanvasFixedSource';
import type { CanvasStoryboard } from './CanvasStoryboard';
import type { CharacterDescriptionCard } from './CharacterDescriptionCard';
import type { CheckCard } from './CheckCard';
import type { CostumeDescriptionCard } from './CostumeDescriptionCard';
import type { CreativeBasisCard } from './CreativeBasisCard';
import type { FirstFrameCard } from './FirstFrameCard';
import type { GenerationCanvasEdge } from './GenerationCanvasEdge';
import type { GenerationCanvasGroup } from './GenerationCanvasGroup';
import type { ImageContentCard } from './ImageContentCard';
import type { ImageModelCard } from './ImageModelCard';
import type { LastFrameCard } from './LastFrameCard';
import type { NamedImageReferenceCard } from './NamedImageReferenceCard';
import type { PickFrameCard } from './PickFrameCard';
import type { PlaceDescriptionCard } from './PlaceDescriptionCard';
import type { PropDescriptionCard } from './PropDescriptionCard';
import type { ShotContinuityNote } from './ShotContinuityNote';
import type { ShotDesignCard } from './ShotDesignCard';
import type { TextContentCard } from './TextContentCard';
import type { TextModelCard } from './TextModelCard';
import type { VideoContentCard } from './VideoContentCard';
import type { VideoModelCard } from './VideoModelCard';
/**
 * 完整编辑文档；位置、尺寸和视角由浏览器另存。
 */
export type CanvasDocument = {
    id: string;
    project_id?: (string | null);
    name: string;
    schema_version?: number;
    cover_file_id?: (string | null);
    continuity_notes?: Record<string, Record<string, ShotContinuityNote>>;
    material_notes?: Record<string, string>;
    display_titles?: Record<string, string>;
    cards?: Array<(ShotDesignCard | NamedImageReferenceCard | TextContentCard | CreativeBasisCard | CharacterDescriptionCard | PropDescriptionCard | CostumeDescriptionCard | PlaceDescriptionCard | PickFrameCard | AudioTrackCard | FirstFrameCard | LastFrameCard | ImageContentCard | VideoContentCard | AudioContentCard | TextModelCard | ImageModelCard | VideoModelCard | CheckCard)>;
    edges?: Array<GenerationCanvasEdge>;
    input_order?: Record<string, Record<string, Array<string>>>;
    groups?: Array<GenerationCanvasGroup>;
    fixed_source?: (CanvasFixedSource | null);
    storyboard?: (CanvasStoryboard | null);
    design_requirements?: Record<string, string>;
    /**
     * 按方案镜头编号固定的动态文字局部值，仅用于显式共同要求引用
     */
    dynamic_requirements?: Record<string, Record<string, string>>;
    archived_sources?: Array<CanvasFixedSource>;
};
