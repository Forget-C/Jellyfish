/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按采用美术的场次共享人工核定的空间关系，未核实部分单列。
 */
export type ShootingSpace = {
    targets: Array<string>;
    layout: string;
    passage?: string;
    visibility?: string;
    audibility?: string;
    unverified?: string;
    conflict?: boolean;
};
