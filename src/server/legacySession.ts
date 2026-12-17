import { Response } from 'express';
import { AuthenticatedRequest } from './firebaseAdmin.js';

/**
 * Stage 3.1 Safety Policy:
 * The 1-hour gaming session start endpoint is permanently retired.
 * It strictly rejects requests with HTTP 410 Gone, ensuring no money
 * is ever deducted and no hourly session documents are ever created.
 */
export async function legacySessionStartHandler(_req: AuthenticatedRequest, res: Response) {
  return res.status(410).json({
    success: false,
    error: 'Paid and timed gaming sessions are retired. Gaming Hub V1 is free-to-play and uses live rooms without entry fees.',
    code: 'LEGACY_SESSION_ENDPOINT_RETIRED',
    stage: 'Stage 3.1 Safety Cleanup',
  });
}
