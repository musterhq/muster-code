/** #1324: the chat's words when the provider refuses the chosen model for this key or account (a 403 "model not allowed").
 *  Signing in again does not help, so the chat says so plainly and offers the model picker. One place for the wording. */
export const MODEL_ACCESS_MESSAGE = 'You don’t have access to this model. Pick another one to continue.';
/** The error card's action: opens the composer's model picker. */
export const MODEL_ACCESS_ACTION = 'Pick another model';
