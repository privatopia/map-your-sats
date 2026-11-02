// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// The in-memory annotation and layout types from upstream's saved-graph-types.ts. Saving,
// serializing and share links are not vendored.

/** An annotation placed on the graph canvas. */
export interface GraphAnnotation {
  id: string;
  type: 'note' | 'rect' | 'circle';
  x: number;
  y: number;
  /** Short title (max 20 chars). */
  title: string;
  /** Full body text (max 5000 chars). */
  body: string;
  width?: number;
  height?: number;
  radius?: number;
  color?: string;
  connectedNodeTxid?: string;
}

/**
 * "hops" = one column per expansion depth; "time" = one column per (block height, intra-block
 * level); "lanes" = the timeline: time columns with one horizontal lane per host lane (wallet).
 */
export type GraphLayoutMode = 'hops' | 'time' | 'lanes';
