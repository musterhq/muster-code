/** Live human-input handlers only; persisted history does not imply availability. */
export interface AttentionRequest {
  itemId: string;
  kind: 'approval' | 'question';
  createdAt: string;
  /** ISO deadline; the request is closed after this. */
  expiresAt?: string;
  /** 'Background work failed': a command, monitor or pull request watch the chat waited on failed (#1280); it stays until
   *  the chat is opened. */
  sourceLabel: 'Provider approval' | 'Provider question' | 'Secret request' | 'Background work failed' | 'Terminal';
  /** #1243: set for `sourceLabel: 'Terminal'`, a CLI agent in this chat's terminal that said it waits for the user. */
  terminalId?: string;
  terminalTitle?: string;
}
/** The words a Needs-you row shows for one request. */
export const attentionLabel = (request: AttentionRequest): string =>
  request.sourceLabel === 'Terminal' ? `Terminal · ${request.terminalTitle || 'agent'} is waiting` : request.sourceLabel;
export interface ChatAttention {
  chatId: string;
  chatTitle: string;
  /** Counts request cards, not individual questions inside a card. */
  approvalCount: number;
  questionCount: number;
  requests: AttentionRequest[];
}
export interface PendingAttentionSummary {
  totalRequests: number;
  chats: ChatAttention[];
}
