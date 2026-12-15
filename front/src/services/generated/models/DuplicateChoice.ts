/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type DuplicateChoice = {
    report_id: string;
    revision: number;
    member: string;
    primary: string;
    action: 'combine' | 'independent' | 'appearance';
    description: string;
    reference?: (string | null);
    appearance?: string;
    expected_impact: Record<string, (string | null)>;
};
