/** Live human-input handlers only; persisted history does not imply availability. */
export interface AttentionRequest {
  itemId: string;
  kind: 'approval' | 'question';
  createdAt: string;
  /** ISO deadline; the request is closed after this. */
  expiresAt?: string;
  /** 'Background work failed': a command, monitor or pull request watch the chat waited on failed (#1280); it stays until
   *  the chat is opened. */
  sourceLabel: 'Provider approval' | 'Provider question' | 'Secret request' | 'Background work failed';
}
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
