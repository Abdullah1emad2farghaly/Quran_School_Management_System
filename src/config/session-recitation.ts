import { SessionRecitationService } from '../modules/42-session-recitation/public';
import { getUnitOfWork } from './database';
import { getMemorizationService } from './memorization';
import { getRevisionService } from './revision';

let service: SessionRecitationService | undefined;

/**
 * Module 42 (0.85.0): one endpoint for the memorization and the revision of a session. The SAME Unit of Work as Modules 27 and 28: their nested transactions join the
 * one opened here, so a request is saved entirely or not at all.
 */
export function getSessionRecitationService(): SessionRecitationService {
  if (!service) service = new SessionRecitationService({ memorization: getMemorizationService(), revision: getRevisionService(), unitOfWork: getUnitOfWork() });
  return service;
}
