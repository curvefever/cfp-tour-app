import type { Kind } from './cuts';

/**
 * The head-to-head kinds (rooms of 2). `Kind` (`cuts.ts`) stays the rooms of 3 or more of the earlier studies, whose
 * records and loops cover those two only; what calibration and the pooling comparison share takes a `PoolingKind`.
 */
export type HeadKind = '1v1' | '2v2' | '3v3';

export type PoolingKind = Kind | HeadKind;
