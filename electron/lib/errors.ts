import { CANCELLED } from '../shared/constants';
import { formatErrorMessage } from '../shared/format';

export { CANCELLED };

export function cancelledError(): Error {
  return new Error(CANCELLED);
}

export const errorMessage = formatErrorMessage;

export function isCancelledMessage(message: string): boolean {
  return message === CANCELLED;
}
