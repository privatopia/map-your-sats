// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Trimmed: the analysis result types are reduced to what the no-op heat map needs.

export type Grade = 'A+' | 'B' | 'C' | 'D' | 'F';

/** Heat map entry. The heat map is a no-op in this build, so no entries are ever produced. */
export interface ScoringResult {
  score: number;
  grade: Grade;
}
