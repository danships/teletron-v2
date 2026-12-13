import { decodeJsonMessage, decodeSessionMessage, supportsSceneCompletion } from '@teletron/protocol';
import type { ErrorCode, DecodedSessionMessage, DisplaySceneDoneBody, SessionMessage } from '@teletron/protocol';
import type { Session } from './session-registry.js';
import { envelope } from './envelope.js';
export const errorFrame = (code: ErrorCode, reference?: string) =>
  envelope('error', { code, message: code, retryable: false }, reference);
export function inputError(code: ErrorCode, input: string) {
  const decoded = decodeJsonMessage(input, 65_536);
  return errorFrame(code, decoded.ok ? decoded.value.id : undefined);
}
const version = (value: DecodedSessionMessage) => (value.known ? value.message : value.envelope).v;
type DisplayHandlers = {
  resync: (address: string, id: string) => void;
  sceneDone: (body: DisplaySceneDoneBody) => boolean;
};
export function route(input: string, session: Session, send: (message: unknown) => void, handlers: DisplayHandlers) {
  const decoded = decodeSessionMessage(input, 65_536);
  if (!decoded.ok) {
    send(inputError(decoded.error.code, input));
    return;
  }
  const value = decoded.value;
  if (version(value) !== 1) {
    session.close(4001);
    return;
  }
  if (!value.known) {
    if (value.handling === 'error') send(errorFrame('UNKNOWN_TYPE', value.envelope.id));
    return;
  }
  routeMessage(value.message, session, send, handlers);
}
function routeMessage(
  message: SessionMessage,
  session: Session,
  send: (message: unknown) => void,
  handlers: DisplayHandlers
) {
  switch (message.type) {
    case 'ping': {
      send(envelope('pong', {}, message.id));
      break;
    }
    case 'display.scene.done': {
      if (!supportsSceneCompletion(session.protocol)) send(errorFrame('UNKNOWN_TYPE', message.id));
      else if (!handlers.sceneDone(message.body)) send(errorFrame('FORBIDDEN', message.id));
      break;
    }
    case 'display.state':
    case 'display.resync': {
      displayMessage(message, session, send, handlers.resync);
      break;
    }
    case 'pong': {
      break;
    }
    default: {
      send(errorFrame('BAD_REQUEST', message.id));
    }
  }
}
function displayMessage(
  message: Extract<SessionMessage, { type: 'display.state' | 'display.resync' }>,
  session: Session,
  send: (message: unknown) => void,
  resync: (address: string, id: string) => void
) {
  if (!session.displayAddresses.includes(message.body.address)) send(errorFrame('FORBIDDEN', message.id));
  else if (message.type === 'display.resync') resync(message.body.address, message.id);
}
