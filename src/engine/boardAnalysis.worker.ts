/// <reference lib="webworker" />
import type { BoardAnalysisMessage, BoardAnalysisRequest } from './boardAnalysis';
import { computeCopperPours } from './copperPour';
import { computeAirwires } from './eagleCadOps';

self.onmessage = ({ data }: MessageEvent<BoardAnalysisRequest>) => {
  try {
    const { project, libraries } = data;
    const copper = computeCopperPours(project.board, libraries, project);
    const airwires = computeAirwires(project.board, libraries, copper.pours);
    self.postMessage({ type: 'done', result: { copper, airwires } } satisfies BoardAnalysisMessage);
  } catch (error) {
    self.postMessage({
      type: 'error', error: error instanceof Error ? error.message : String(error),
    } satisfies BoardAnalysisMessage);
  }
};
